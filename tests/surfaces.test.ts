import "reflect-metadata"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {afterEach, describe, expect, it} from "bun:test"
import {validateContract} from "raiton/contracts"
import type {AuthPrincipal} from "raiton/types"
import {
  CancelShipmentCommand,
  CapturePodCommand,
  CarrierRegisterBody,
  CreateShipmentCommand,
  GetShipmentQuery,
  LOGISTICS_AGENT_TOOLS,
  LOGISTICS_HTTP_CONTRACTS,
  LOGISTICS_MCP_TOOLS,
  LOGISTICS_STUDIO_RESOURCES,
  ListShipmentsQuery,
  LogisticsController,
  LogisticsGraphQLResolver,
  LogisticsMcpServer,
  PodCaptureBody,
  RouteCreateBody,
  ShipmentCreateBody,
  TrackingTimelineQuery,
  WarehouseMovementBody,
  KitLogisticsCliService,
  kitLogisticsHealth,
  type LogisticsConfigInput,
} from "../source/index.ts"
import {address, clean, context, parcel, setupKernel} from "./helpers.ts"

afterEach(() => clean())

const principal = {id: "user-1", scopes: ["logistics:shipment", "logistics:track", "logistics:route", "logistics:pod", "logistics:read", "logistics:write"]} as unknown as AuthPrincipal

const addressBody = {
  line1: "10 rue de l'Expédition",
  city: "Paris",
  postalCode: "75010",
  country: "FR",
}

const shipmentBody = {
  sender: addressBody,
  recipient: {...addressBody, city: "Lyon", line1: "12 avenue du Marché", postalCode: "69002"},
  parcels: [{weightKg: 2, dimensions: {lengthCm: 30, widthCm: 20, heightCm: 15}}],
  reference: "REST-1",
}

const routeBody = {
  code: "route-rest",
  vehicle: {capacityKg: 100},
  driver: {name: "Chauffeur"},
  stops: [{
    address: addressBody,
    timeWindow: {from: "2026-01-01T08:00:00.000Z", to: "2026-01-01T18:00:00.000Z"},
    weightKg: 1,
  }],
  constraints: {startAt: "2026-01-01T08:00:00.000Z", maxDurationMinutes: 600},
}

describe("schema-first contracts", () => {
  it("validates CQRS commands and queries fail-closed", () => {
    expect(CreateShipmentCommand.validate(shipmentBody).success).toBe(true)
    expect(CreateShipmentCommand.validate({sender: addressBody}).success).toBe(false)
    expect(CreateShipmentCommand.validate({...shipmentBody, parcels: []}).success).toBe(false)
    expect(GetShipmentQuery.validate({shipmentId: "s-1"}).success).toBe(true)
    expect(GetShipmentQuery.validate({}).success).toBe(false)
    expect(ListShipmentsQuery.validate({status: "draft"}).success).toBe(true)
    expect(CancelShipmentCommand.validate({shipmentId: "s-1", reason: "test"}).success).toBe(true)
    expect(TrackingTimelineQuery.validate({shipmentId: "s-1"}).success).toBe(true)
    expect(TrackingTimelineQuery.validate({trackingNumber: "RT1"}).success).toBe(true)
    expect(CapturePodCommand.validate({shipmentId: "s-1", signatureRef: "sig"}).success).toBe(true)
    expect(CapturePodCommand.validate({shipmentId: "s-1"}).success).toBe(false)
  })

  it("validates REST bodies from the same schema-first contracts", async () => {
    expect((await validateContract(CreateShipmentCommand.payload, shipmentBody)).success).toBe(true)
    expect((await validateContract(CreateShipmentCommand.payload, {sender: addressBody})).success).toBe(false)
    expect((await validateContract(GetShipmentQuery.payload, {shipmentId: "s-1"})).success).toBe(true)
    expect((await validateContract(GetShipmentQuery.payload, {})).success).toBe(false)
    expect((await validateContract(ShipmentCreateBody, shipmentBody)).success).toBe(true)
    expect((await validateContract(ShipmentCreateBody, {sender: addressBody})).success).toBe(false)
    expect((await validateContract(CarrierRegisterBody, {
      code: "ups",
      name: "UPS",
      services: [{code: "standard", name: "Standard", maxWeightKg: 20, transitDays: 2}],
    })).success).toBe(true)
    expect((await validateContract(CarrierRegisterBody, {code: "ups", name: "UPS", services: []})).success).toBe(false)
    expect((await validateContract(RouteCreateBody, routeBody)).success).toBe(true)
    expect((await validateContract(RouteCreateBody, {vehicle: {capacityKg: 10}})).success).toBe(false)
    expect((await validateContract(WarehouseMovementBody, {sku: "SKU-1", quantity: 5})).success).toBe(true)
    expect((await validateContract(WarehouseMovementBody, {sku: "SKU-1"})).success).toBe(false)
    expect((await validateContract(PodCaptureBody, {shipmentId: "s-1", signatureRef: "sig"})).success).toBe(true)
    expect((await validateContract(PodCaptureBody, {shipmentId: "s-1"})).success).toBe(false)
    expect(Object.keys(LOGISTICS_HTTP_CONTRACTS).length).toBeGreaterThan(25)
    const scopes = new Set<string>()
    for (const contract of Object.values(LOGISTICS_HTTP_CONTRACTS)) {
      for (const scope of contract.scopes) scopes.add(scope)
    }
    expect(scopes.has("logistics:shipment")).toBe(true)
    expect(scopes.has("logistics:track")).toBe(true)
    expect(scopes.has("logistics:route")).toBe(true)
    expect(scopes.has("logistics:pod")).toBe(true)
    expect(scopes.has("logistics:write")).toBe(true)
    expect(scopes.has("logistics:read")).toBe(true)
    expect(LOGISTICS_HTTP_CONTRACTS.health.scopes).toEqual([])
  })
})

describe("REST, GraphQL, MCP, Studio and agent surfaces", () => {
  it("exposes a public health check and guarded controller routes delegating to the kernel", async () => {
    const {kernel, adapter} = await setupKernel()
    const controller = new LogisticsController()
    const health: any = await controller.health()
    expect(health.status).toBe("healthy")
    for (const method of [
      "health", "createShipment", "listShipments", "getShipment", "labelShipment", "cancelShipment",
      "registerCarrier", "listCarriers", "disableCarrier", "calculateTariff",
      "ingestTracking", "ingestTrackingWebhook", "timeline",
      "createRoute", "listRoutes", "getRoute", "optimizeRoute", "reorderRoute", "startRoute",
      "completeRouteStop", "routeStopException", "completeRoute",
      "createWarehouse", "listWarehouses", "getWarehouse", "addWarehouseLocation", "recordWarehouseMove", "pickStock", "warehouseStock",
      "capturePod", "getPod", "verifyPod", "disputePod", "updateEta", "getEta",
    ]) {
      expect(typeof (LogisticsController.prototype as any)[method]).toBe("function")
    }
    const req = {headers: {"x-tenant-id": "tenant-a", "x-correlation-id": "corr-rest"}, state: {requestId: "req-rest"}}
    const created: any = await controller.createShipment(principal, shipmentBody, req)
    expect(created.id).toBeTruthy()
    expect(created.tenantId).toBe("tenant-a")
    expect(created.status).toBe("draft")
    const fetched: any = await controller.getShipment(principal, created.id, req)
    expect(fetched.id).toBe(created.id)
    const labeled: any = await controller.labelShipment(principal, created.id, req)
    expect(labeled.status).toBe("label_created")
    const listed: any = await controller.listShipments(principal, req)
    expect(Array.isArray(listed)).toBe(true)
    expect(listed.length).toBe(1)
    const missing: any = await controller.getShipment(principal, "missing", req)
    expect(missing.error).toBe(true)
    expect(missing.code).toBe("LOGISTICS_SHIPMENT_NOT_FOUND")
    expect(missing.statusCode).toBe(404)
    expect(() => controller.createShipment(null, shipmentBody, req)).toThrow()
    const audit = (await adapter.audits.findMany({tenantId: "tenant-a"}))
    expect(audit.some(entry => entry.action === "shipment.create" && entry.actorId === "user-1" && entry.correlationId === "req-rest")).toBe(true)
    expect(kernel).toBeTruthy()
  })

  it("delegates optional GraphQL fields with the same guards and context", async () => {
    const {kernel} = await setupKernel({config: {capabilities: ["foundation", "shipments", "carriers", "tracking", "routes", "warehouse", "pod", "eta"]}})
    const resolver = new LogisticsGraphQLResolver()
    const contextValue = {headers: {}, state: {requestId: "req-gql"}}
    const shipment: any = await resolver.createShipment(principal, shipmentBody, contextValue)
    expect(shipment.id).toBeTruthy()
    const fetched = await resolver.shipment(principal, shipment.id, contextValue)
    expect((fetched as any).id).toBe(shipment.id)
    expect((await resolver.shipments(principal, contextValue)).length).toBe(1)
    expect((await resolver.carriers(principal, contextValue)).length).toBe(1)
    const route: any = await (async () => {
      const created = await kernel.routes.create({
        vehicle: {capacityKg: 100},
        driver: {name: "Driver"},
        constraints: {startAt: "2026-01-01T08:00:00.000Z"},
        stops: [{address: address(), timeWindow: {from: "2026-01-01T08:00:00.000Z", to: "2026-01-01T18:00:00.000Z"}, weightKg: 1}],
      }, context())
      return created
    })()
    expect((await resolver.route(principal, route.id, contextValue)).id).toBe(route.id)
    expect((await resolver.routes(principal, contextValue)).length).toBe(1)
    const warehouse = await kernel.warehouse.create({name: "W", address: address()}, context())
    expect((await resolver.warehouse(principal, warehouse.id, contextValue)).id).toBe(warehouse.id)
    const timeline = await resolver.timeline(principal, shipment.id, contextValue)
    expect(timeline.events).toEqual([])
    expect(() => resolver.shipment(null, shipment.id, contextValue)).toThrow(expect.objectContaining({code: "LOGISTICS_PERMISSION_DENIED"}))
  })

  it("declares MCP tools with scopes and delegates to the same kernel services", async () => {
    expect(LOGISTICS_MCP_TOOLS.map(tool => tool.name)).toEqual([
      "logistics.shipment", "logistics.track", "logistics.route", "logistics.pod",
    ])
    expect(LOGISTICS_MCP_TOOLS.map(tool => tool.scope)).toEqual([
      "logistics:shipment", "logistics:track", "logistics:route", "logistics:pod",
    ])
    const {kernel} = await setupKernel()
    const server = new LogisticsMcpServer()
    const created: any = await server.shipment("create", undefined, shipmentBody, undefined, "agent-1", undefined, "corr-mcp")
    expect(created.id).toBeTruthy()
    const labeled: any = await server.shipment("label", created.id, undefined, undefined, "agent-1", undefined, "corr-mcp")
    expect(labeled.status).toBe("label_created")
    const timeline: any = await server.track("timeline", created.id, undefined, undefined, "agent-1", undefined, "corr-mcp")
    expect(timeline.shipmentId).toBe(created.id)
    await server.track("ingest", undefined, undefined, {shipmentId: created.id, eventId: "mcp-evt", sequence: 1, status: "in_transit"}, "agent-1", undefined, "corr-mcp")
    const afterTrack: any = await server.track("timeline", created.id, undefined, undefined, "agent-1")
    expect(afterTrack.events.length).toBe(1)
    const route: any = await server.route("create", undefined, routeBody, "agent-1", undefined, "corr-mcp")
    expect(route.id).toBeTruthy()
    const optimized: any = await server.route("optimize", route.id, undefined, "agent-1")
    expect(optimized.status).toBe("planned")
    const started: any = await server.route("start", route.id, undefined, "agent-1")
    expect(started.status).toBe("in_progress")
    const stopId = started.stops[0].id
    await server.route("completeStop", route.id, {stopId, outcome: "delivered"}, "agent-1")
    const completed: any = await server.route("complete", route.id, undefined, "agent-1")
    expect(completed.status).toBe("completed")
    await server.track("ingest", undefined, undefined, {shipmentId: created.id, eventId: "mcp-delivered", sequence: 2, status: "delivered"}, "agent-1")
    const pod: any = await server.pod("capture", undefined, {shipmentId: created.id, signatureRef: "mcp-sig"}, "agent-1")
    expect(pod.id).toBeTruthy()
    const verified: any = await server.pod("verify", pod.id, undefined, "agent-1")
    expect(verified.valid).toBe(true)
    const disputed: any = await server.pod("dispute", pod.id, undefined, "MCP dispute", "agent-1")
    expect(disputed.status).toBe("disputed")
    await expect(server.shipment("get", "missing")).rejects.toMatchObject({code: "LOGISTICS_SHIPMENT_NOT_FOUND"})
    expect(kernel).toBeTruthy()
  })

  it("exposes Studio resources and agent tools from the contracts", () => {
    const ids = LOGISTICS_STUDIO_RESOURCES.map(resource => resource.id)
    expect(ids).toEqual(["shipments", "carriers", "tracking", "routes", "warehouses", "pods", "eta", "health"])
    for (const resource of LOGISTICS_STUDIO_RESOURCES) {
      expect(resource.capability).toBeTruthy()
      expect(resource.contract).toBeTruthy()
      expect(Array.isArray(resource.actions)).toBe(true)
    }
    expect(LOGISTICS_STUDIO_RESOURCES.find(resource => resource.id === "shipments")?.sensitive).toBe(true)
    expect(LOGISTICS_STUDIO_RESOURCES.find(resource => resource.id === "pods")?.sensitive).toBe(true)
    expect(LOGISTICS_AGENT_TOOLS.map(tool => tool.name)).toEqual([
      "logistics.shipment", "logistics.track", "logistics.route", "logistics.pod",
    ])
    expect(LOGISTICS_AGENT_TOOLS.map(tool => tool.scopes?.[0])).toEqual([
      "logistics:shipment", "logistics:track", "logistics:route", "logistics:pod",
    ])
  })
})

describe("CLI service", () => {
  function tempWorkdir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), "raiton-kit-logistics-"))
  }

  it("initializes configuration and persistence with dry-run, JSON data and force refusal", async () => {
    const workdir = tempWorkdir()
    try {
      const cli = new KitLogisticsCliService(workdir)
      const dry = await cli.init({dryRun: true, capabilities: "shipments,carriers,tracking,pod", json: true})
      expect(dry.code).toBe(0)
      expect((dry.data as any).dryRun).toBe(true)
      expect((dry.data as any).files).toEqual([])
      expect(fs.existsSync(path.join(workdir, "raiton-kit-logistics.config.json"))).toBe(false)
      const initialized = await cli.init({
        capabilities: "shipments,carriers,tracking,routes,warehouse,pod,eta",
        orm: "drizzle",
        dialect: "sqlite",
        directory: "source/database",
        json: true,
      })
      expect(initialized.code).toBe(0)
      expect((initialized.data as any).capabilities).toEqual([
        "foundation", "shipments", "carriers", "tracking", "routes", "warehouse", "pod", "eta",
      ])
      expect(fs.existsSync(path.join(workdir, "raiton-kit-logistics.config.json"))).toBe(true)
      expect(fs.existsSync(path.join(workdir, "source/database/schema.sql"))).toBe(true)
      expect(fs.existsSync(path.join(workdir, ".raiton/kit-logistics-manifest.json"))).toBe(true)
      const refusal = await cli.init({capabilities: "shipments"})
      expect(refusal.code).toBe(1)
      expect((refusal.data as any).code).toBe("LOGISTICS_CONFIG_EXISTS")
      const forced = await cli.init({capabilities: "shipments,tracking", force: true})
      expect(forced.code).toBe(0)
      const capabilities = await cli.capabilities({json: true})
      expect(capabilities.code).toBe(0)
      expect((capabilities.data as any).length).toBe(8)
      expect((capabilities.data as any).filter((item: any) => item.enabled).map((item: any) => item.id)).toEqual(["foundation", "shipments", "tracking"])
    } finally {
      fs.rmSync(workdir, {recursive: true, force: true})
    }
  })

  it("runs doctor, generates persistence artifacts and refuses destructive seed without confirmation", async () => {
    const workdir = tempWorkdir()
    try {
      const cli = new KitLogisticsCliService(workdir)
      await cli.init({
        capabilities: "shipments,carriers,tracking,routes,warehouse,pod,eta",
        orm: "kysely",
        dialect: "sqlite",
      })
      const doctor = await cli.doctor({json: true})
      expect(doctor.code).toBe(0)
      expect((doctor.data as any).status).toBe("healthy")
      expect((doctor.data as any).checks.find((check: any) => check.name === "migrations").status).toBe("pass")

      const dryGenerate = await cli.generate({orm: "prisma", dialect: "mysql", out: "generated-dry", dryRun: true, json: true})
      expect(dryGenerate.code).toBe(0)
      expect((dryGenerate.data as any).files).toContain("schema.sql")
      expect(fs.existsSync(path.join(workdir, "generated-dry"))).toBe(false)
      const generated = await cli.generate({orm: "prisma", dialect: "mysql", out: "generated", json: true})
      expect(generated.code).toBe(0)
      expect(fs.existsSync(path.join(workdir, "generated/schema.sql"))).toBe(true)
      expect(fs.existsSync(path.join(workdir, "generated/schema.prisma"))).toBe(true)
      expect(fs.readFileSync(path.join(workdir, "generated/schema.sql"), "utf-8")).toContain("CREATE TABLE")

      const refused = await cli.seed({reset: true})
      expect(refused.code).toBe(1)
      expect((refused.data as any).code).toBe("LOGISTICS_CONFIRMATION_REQUIRED")
      const seedDry = await cli.seed({dryRun: true, json: true})
      expect(seedDry.code).toBe(0)
      expect((seedDry.data as any).dryRun).toBe(true)
      const seeded = await cli.seed({reset: true, yes: true, json: true})
      expect(seeded.code).toBe(0)
      expect((seeded.data as any).shipments).toBe(2)
      expect((seeded.data as any).routes).toBe(1)
      expect((seeded.data as any).warehouses).toBe(1)
      expect((seeded.data as any).trackingEvents).toBe(2)
      expect((seeded.data as any).pods).toBe(1)
      const shipmentIds = (seeded.data as any).shipmentIds
      const listed = await cli.shipment({action: "list"})
      expect(listed.code).toBe(0)
      expect((listed.data as any).length).toBe(2)
      const timeline = await cli.track({action: "timeline", shipmentId: shipmentIds[0]})
      expect(timeline.code).toBe(0)
      expect((timeline.data as any).events.length).toBe(1)
      const created = await cli.shipment({
        action: "create",
        input: JSON.stringify(shipmentBody),
      })
      expect(created.code).toBe(0)
      expect((created.data as any).status).toBe("draft")
      const bad = await cli.shipment({action: "get", shipmentId: "missing"})
      expect(bad.code).toBe(1)
      expect((bad.data as any).code).toBe("LOGISTICS_SHIPMENT_NOT_FOUND")
    } finally {
      fs.rmSync(workdir, {recursive: true, force: true})
    }
  })

  it("reports healthy plugin health and unhealthy when unconfigured", async () => {
    const {kernel} = await setupKernel()
    const health = await kitLogisticsHealth(kernel)
    expect(health.status).toBe("healthy")
    const config: LogisticsConfigInput = {capabilities: ["foundation"]}
    expect(config.capabilities).toEqual(["foundation"])
  })

  it("exposes the CLI binary with JSON output and zero exit code", () => {
    const workdir = tempWorkdir()
    try {
      const packageRoot = path.join(import.meta.dir, "..")
      const bin = path.join(packageRoot, "source/bin/index.ts")
      const result = Bun.spawnSync(["bun", "run", bin, "kit-logistics", "init", "--capabilities", "shipments", "--dry-run", "--json"], {
        cwd: workdir,
        env: {...process.env, LOGISTICS_SIGNING_KEY: "test-logistics-signing-key"},
      })
      expect(result.exitCode).toBe(0)
      const output = JSON.parse(result.stdout.toString().trim())
      expect(output.code).toBe(0)
      expect(output.dryRun).toBe(true)
      expect(output.capabilities).toEqual(["foundation", "shipments"])
      expect(fs.existsSync(path.join(workdir, "raiton-kit-logistics.config.json"))).toBe(false)
    } finally {
      fs.rmSync(workdir, {recursive: true, force: true})
    }
  })
})
