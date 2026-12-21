import "reflect-metadata"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {PluginScope, RaitonConfig} from "raiton/core"
import {
  IMPLEMENTED_CAPABILITIES,
  KitLogisticsPlugin,
  LOGISTICS_ERRORS,
  MemoryKitLogisticsAdapter,
  getKitLogisticsAdapter,
  kitLogisticsHealth,
  setKitLogisticsAdapter,
} from "../source/index.ts"
import {KitLogisticsRuntime} from "../source/kernel.ts"
import {address, clean, context, createLabeledShipment, parcel, setupKernel} from "./helpers.ts"

beforeEach(() => {
  KitLogisticsRuntime.reset()
  setKitLogisticsAdapter(null)
  RaitonConfig.reset()
})

afterEach(() => {
  clean()
  RaitonConfig.reset()
})

describe("multi-tenant isolation", () => {
  it("refuses absent tenants and hides foreign shipments, tracking, routes, warehouses, POD and ETA", async () => {
    const {kernel, adapter} = await setupKernel({config: {mode: "multi"}})
    const alpha = context({tenantId: "alpha"})
    const beta = context({tenantId: "beta"})
    await expect(kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
    }, {})).rejects.toMatchObject({code: LOGISTICS_ERRORS.TENANT_REQUIRED.code})
    await expect(kernel.shipments.list({}, {})).rejects.toMatchObject({code: LOGISTICS_ERRORS.TENANT_REQUIRED.code})

    const events: Array<Record<string, unknown>> = []
    kernel.on("ShipmentCreated", (_name, payload) => { events.push(payload) })
    const shipment = await kernel.shipments.create({
      sender: address(),
      recipient: address({line1: "12 avenue secrète", city: "Lyon", postalCode: "69002", contactName: "Alice"}),
      parcels: [parcel()],
      carrierCode: "fake",
    }, alpha)
    expect(shipment.tenantId).toBe("alpha")
    const labeled = await kernel.shipments.generateLabel(shipment.id, alpha)
    expect(labeled.trackingNumber).toBeTruthy()
    expect(events[0].tenantId).toBe("alpha")
    expect(JSON.stringify(events[0])).not.toContain("avenue secrète")

    await expect(kernel.shipments.get(shipment.id, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND.code})
    expect(await kernel.shipments.list({}, beta)).toEqual([])
    expect((await kernel.shipments.list({}, alpha)).length).toBe(1)
    await expect(kernel.tracking.ingest({
      shipmentId: shipment.id,
      status: "in_transit",
      sequence: 1,
    }, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_UNKNOWN_SHIPMENT.code})
    await expect(kernel.tracking.timeline(shipment.id, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND.code})
    await expect(kernel.tracking.timeline(labeled.trackingNumber!, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_UNKNOWN_SHIPMENT.code})

    await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "alpha-delivered",
      sequence: 1,
      status: "delivered",
      occurredAt: "2026-01-02T10:00:00.000Z",
    }, alpha)
    const pod = await kernel.pods.capture({
      shipmentId: shipment.id,
      recipientName: "Alice",
      signatureRef: "alpha-signature",
    }, alpha)
    expect(pod.tenantId).toBe("alpha")
    expect(await kernel.pods.list({}, beta)).toEqual([])
    await expect(kernel.pods.get(pod.id, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.POD_NOT_FOUND.code})
    await expect(kernel.pods.verify(pod.id, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.POD_NOT_FOUND.code})
    await expect(kernel.pods.dispute({podId: pod.id, reason: "vol"}, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.POD_NOT_FOUND.code})

    const route = await kernel.routes.create({
      vehicle: {capacityKg: 10},
      driver: {name: "Driver Alpha"},
      stops: [{address: address(), timeWindow: {from: "2026-01-01T08:00:00.000Z", to: "2026-01-01T18:00:00.000Z"}, weightKg: 1}],
    }, alpha)
    await expect(kernel.routes.get(route.id, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_NOT_FOUND.code})
    expect(await kernel.routes.list({}, beta)).toEqual([])

    const warehouse = await kernel.warehouse.create({name: "W Alpha", address: address()}, alpha)
    const received = await kernel.warehouse.receive(warehouse.id, {sku: "SKU-A", quantity: 5}, alpha)
    expect(received.tenantId).toBe("alpha")
    await expect(kernel.warehouse.get(warehouse.id, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.WAREHOUSE_NOT_FOUND.code})
    await expect(kernel.warehouse.movements(warehouse.id, {}, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.WAREHOUSE_NOT_FOUND.code})
    expect(await kernel.warehouse.list(beta)).toEqual([])

    await expect(kernel.eta.get(shipment.id, beta)).rejects.toMatchObject({code: LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND.code})
    expect(await kernel.eta.list({}, beta)).toEqual([])

    expect(await adapter.shipments.findMany({tenantId: "beta"})).toEqual([])
    expect(await adapter.pods.findMany({tenantId: "beta"})).toEqual([])
    expect((await adapter.audits.findMany({tenantId: "alpha"})).length).toBeGreaterThan(0)
    expect(await adapter.audits.findMany({tenantId: "beta"})).toEqual([])
  })

  it("sanitizes secrets and addresses in audit details and events", async () => {
    const {kernel, adapter} = await setupKernel({config: {mode: "multi"}})
    const alpha = context({tenantId: "alpha"})
    const events: any[] = []
    kernel.on("AuditRecorded", (_name, payload) => { events.push(payload) })
    await kernel.audit("shipment", "s-1", "shipment.secret-test", "success", alpha, {
      apiKey: "sk-live-super-secret",
      nested: {password: "hunter2", recipientEmail: "client@example.test"},
      safe: "visible",
    })
    const audit = (await adapter.audits.findMany({action: "shipment.secret-test"}))[0]
    expect(audit.detail?.apiKey).toBe("[redacted]")
    expect((audit.detail?.nested as any).password).toBe("[redacted]")
    expect(audit.detail?.safe).toBe("visible")
    expect(JSON.stringify(audit)).not.toContain("sk-live-super-secret")
    expect(JSON.stringify(audit)).not.toContain("hunter2")
    expect(events.length).toBeGreaterThan(0)
    expect(JSON.stringify(events)).not.toContain("sk-live-super-secret")
    expect(audit.actorId).toBe("actor-1")
    expect(audit.correlationId).toBe("corr-1")
    expect(audit.tenantId).toBe("alpha")
  })
})

describe("KitLogisticsPlugin and health diagnostics", () => {
  it("configures the runtime idempotently from raiton config and adapter", async () => {
    const adapter = new MemoryKitLogisticsAdapter()
    ;(RaitonConfig.current as any).set("kitLogistics", {
      enabled: true,
      adapter,
      module: {capabilities: ["foundation", "shipments", "carriers", "tracking", "pod"]},
    })
    const scope = new PluginScope()
    await new KitLogisticsPlugin().setup(scope)
    const kernel = KitLogisticsRuntime.current!
    expect(kernel).toBeTruthy()
    expect(kernel.adapter.name).toBe("memory")
    expect(kernel.config.capabilities).toEqual(["foundation", "shipments", "carriers", "tracking", "pod"])
    expect(await adapter.carriers.count()).toBe(1)
    await expect(new KitLogisticsPlugin().setup(scope)).resolves.toBeUndefined()
    const health = await kitLogisticsHealth()
    expect(health.adapter).toBe("memory")
    expect(health.status).toBe("healthy")
    expect(health.checks.some(check => check.name.startsWith("secret:"))).toBe(true)
    expect(getKitLogisticsAdapter()).toBeTruthy()
  })

  it("refuses missing secrets when the module is enabled (fail-closed)", async () => {
    const previous = process.env.LOGISTICS_SIGNING_KEY
    delete process.env.LOGISTICS_SIGNING_KEY
    try {
      ;(RaitonConfig.current as any).set("kitLogistics", {
        enabled: true,
        module: {capabilities: ["foundation", "shipments"]},
      })
      await expect(new KitLogisticsPlugin().setup(new PluginScope())).rejects.toMatchObject({
        code: LOGISTICS_ERRORS.SECRET_MISSING.code,
      })
    } finally {
      if (previous !== undefined) process.env.LOGISTICS_SIGNING_KEY = previous
    }
  })

  it("reports carriers, stuck shipments, stale tracking, missing POD, negative stock and pending migrations with remediations", async () => {
    const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-kit-logistics-health-"))
    try {
      const {kernel, adapter, clock} = await setupKernel({
        workdir,
        config: {persistence: {orm: "drizzle", manifest: ".raiton/kit-logistics-manifest.json"}},
      })
      const initial = await kernel.health()
      expect(initial.checks.find(check => check.name === "migrations")?.status).toBe("warn")
      expect(initial.checks.find(check => check.name === "migrations")?.remediation).toContain("raiton kit-logistics generate --orm drizzle")

      const shipment = await createLabeledShipment({kernel, adapter, clock})
      await kernel.tracking.ingest({
        shipmentId: shipment.id,
        eventId: "health-delivered",
        sequence: 1,
        status: "delivered",
        occurredAt: "2026-01-01T00:00:00.000Z",
      }, context())
      const missingPod = await kernel.health()
      expect(missingPod.checks.find(check => check.name === "pod:missing")?.status).toBe("warn")
      expect(missingPod.checks.find(check => check.name === "pod:missing")?.remediation).toContain("logistics.pod.capture")
      expect(missingPod.status).toBe("degraded")
      const pod = await kernel.pods.capture({shipmentId: shipment.id, signatureRef: "health-sig"}, context())
      expect((await kernel.health()).checks.find(check => check.name === "pod:missing")?.status).toBe("pass")

      const active = await createLabeledShipment({kernel, adapter, clock})
      await kernel.tracking.ingest({
        shipmentId: active.id,
        eventId: "health-intransit",
        sequence: 1,
        status: "in_transit",
        occurredAt: "2026-01-01T00:00:00.000Z",
      }, context())
      clock.advance(72 * 3600)
      const stale = await kernel.health()
      expect(stale.checks.find(check => check.name === "shipments:stuck")?.status).toBe("warn")
      expect(stale.checks.find(check => check.name === "tracking:stale")?.status).toBe("warn")
      expect(stale.checks.find(check => check.name === "tracking:stale")?.remediation).toContain("logistics.tracking.poll")

      const warehouse = await kernel.warehouse.create({name: "W", address: address()}, context())
      await adapter.inventory.create({
        tenantId: null,
        warehouseId: warehouse.id,
        locationId: warehouse.locations[0].id,
        sku: "NEG",
        quantity: -1,
        reserved: 0,
      })
      const negative = await kernel.health()
      expect(negative.checks.find(check => check.name === "warehouse:negative")?.status).toBe("fail")
      expect(negative.checks.find(check => check.name === "warehouse:negative")?.remediation).toContain("warehouse.count")
      expect(negative.status).toBe("unhealthy")

      await kernel.carriers.disable("fake", "maintenance", context())
      const carriers = await kernel.health()
      expect(carriers.checks.find(check => check.name === "carriers")?.status).toBe("fail")
      expect(carriers.checks.find(check => check.name === "carriers")?.remediation).toContain("carrier.register")

      fs.mkdirSync(path.join(workdir, ".raiton"), {recursive: true})
      fs.writeFileSync(path.join(workdir, ".raiton/kit-logistics-manifest.json"), JSON.stringify({
        capabilities: [...IMPLEMENTED_CAPABILITIES],
      }))
      const migrations = await kernel.health()
      expect(migrations.checks.find(check => check.name === "migrations")?.status).toBe("pass")
      expect(await adapter.pods.findById(pod.id)).toBeTruthy()
    } finally {
      fs.rmSync(workdir, {recursive: true, force: true})
    }
  })

  it("returns an unhealthy report when no kernel is configured", async () => {
    const health = await kitLogisticsHealth(null)
    expect(health.status).toBe("unhealthy")
    expect(health.checks[0].name).toBe("kernel")
  })
})
