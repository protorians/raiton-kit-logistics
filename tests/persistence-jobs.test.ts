import "reflect-metadata"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {afterEach, describe, expect, it} from "bun:test"
import {
  CANONICAL_ENTITIES,
  LOGISTICS_ERRORS,
  LOGISTICS_JOBS,
  generateSql,
  planKitLogisticsJobs,
  planPersistence,
  resolveLogisticsConfig,
  writePersistence,
  type Orm,
} from "../source/index.ts"
import {clean} from "./helpers.ts"

afterEach(() => clean())

describe("jobs planning", () => {
  it("declares deduplicated, retried and DLQ-enabled job descriptors", () => {
    expect(LOGISTICS_JOBS.map(job => job.name)).toEqual([
      "logistics.tracking.poll",
      "logistics.eta.refresh",
      "logistics.route.optimize",
      "logistics.warehouse.sync",
      "logistics.pod.retention",
      "logistics.notification.deliver",
    ])
    for (const job of LOGISTICS_JOBS) {
      expect(job.deduplicationKey).toContain("{")
      expect(job.retry.attempts).toBeGreaterThan(0)
      expect(job.retry.backoffMs).toBeGreaterThan(0)
      expect(job.dlq).toBe(true)
      expect(job.timeoutMs).toBeGreaterThan(0)
    }
  })

  it("filters jobs by active capability and reports queues, outbox and DLQ", () => {
    const trackingOnly = planKitLogisticsJobs({capabilities: ["foundation", "shipments", "tracking"]})
    expect(trackingOnly.jobs.map(job => job.name)).toEqual(["logistics.tracking.poll", "logistics.notification.deliver"])
    expect(trackingOnly.queues).toEqual(["logistics-tracking", "logistics-notify"])
    expect(trackingOnly.outbox).toBe(true)
    expect(trackingOnly.dlq).toBe(true)
    expect(trackingOnly.deduplication).toBe(true)

    const routesAndPod = planKitLogisticsJobs({capabilities: ["foundation", "shipments", "routes", "pod", "tracking"]})
    expect(routesAndPod.jobs.map(job => job.name)).toEqual([
      "logistics.tracking.poll", "logistics.route.optimize", "logistics.pod.retention", "logistics.notification.deliver",
    ])
    const etaOnly = planKitLogisticsJobs({capabilities: ["foundation", "shipments", "tracking", "eta"]})
    expect(etaOnly.jobs.some(job => job.name === "logistics.eta.refresh")).toBe(true)
    expect(etaOnly.jobs.some(job => job.name === "logistics.warehouse.sync")).toBe(false)
    const all = planKitLogisticsJobs(resolveLogisticsConfig({}))
    expect(all.jobs.length).toBe(6)
    expect(new Set(all.queues).size).toBe(6)
  })
})

describe("persistence model and generator", () => {
  it("declares the canonical entities and columns from the specification", () => {
    const entities = CANONICAL_ENTITIES.map(entity => entity.entity)
    expect(entities).toEqual([
      "Shipment", "Parcel", "Carrier", "TrackingEvent", "Route", "Stop", "Warehouse",
      "InventoryRecord", "WarehouseMovement", "ProofOfDelivery", "Eta", "AuditRecord",
    ])
    for (const entity of CANONICAL_ENTITIES) {
      expect(entity.table.startsWith("logistics_")).toBe(true)
      expect(entity.columns.some(column => column.name === "id" && column.primary)).toBe(true)
      const names = entity.columns.map(column => column.name)
      expect(new Set(names).size).toBe(names.length)
    }
    const shipment = CANONICAL_ENTITIES.find(entity => entity.entity === "Shipment")!
    expect(shipment.columns.some(column => column.name === "sender")).toBe(true)
    expect(shipment.columns.some(column => column.name === "recipient")).toBe(true)
    expect(shipment.columns.some(column => column.name === "tracking_number")).toBe(true)
    const pod = CANONICAL_ENTITIES.find(entity => entity.entity === "ProofOfDelivery")!
    expect(pod.columns.some(column => column.name === "signature")).toBe(true)
    expect(pod.columns.some(column => column.name === "hash")).toBe(true)
  })

  it("generates multi-dialect SQL and applies the table prefix", () => {
    const postgres = generateSql("postgres", "kit_")
    expect(postgres).toContain('CREATE TABLE IF NOT EXISTS "kit_logistics_shipments"')
    expect(postgres).toContain("jsonb")
    expect(postgres).toContain("timestamptz")
    expect(postgres).toContain("DEFAULT now()")
    const mysql = generateSql("mysql")
    expect(mysql).toContain("CREATE TABLE IF NOT EXISTS `logistics_shipments`")
    expect(mysql).toContain("char(36)")
    expect(mysql).toContain("datetime(3)")
    const sqlite = generateSql("sqlite", "s_")
    expect(sqlite).toContain('CREATE TABLE IF NOT EXISTS "s_logistics_carriers"')
    expect(sqlite).toContain('"quantity" real')
    expect(() => generateSql("oracle" as any)).toThrow()
    try {
      planPersistence({dialect: "oracle" as any})
      throw new Error("expected invalid dialect")
    } catch (error: any) {
      expect(error.code).toBe(LOGISTICS_ERRORS.CONFIG_INVALID.code)
    }
  })

  it("plans SQL, tables, ORM skeletons and adapter skeletons for every ORM", () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-kit-logistics-gen-"))
    try {
      for (const orm of ["prisma", "drizzle", "typeorm", "kysely", "sequelize", "generic"] as Orm[]) {
        const plan = planPersistence({orm, dialect: "postgres", directory: "out", tablePrefix: "x_"})
        expect(plan.orm).toBe(orm)
        expect(Object.keys(plan.files)).toContain("schema.sql")
        expect(Object.keys(plan.files)).toContain("tables.ts")
        expect(Object.keys(plan.files)).toContain("adapter.ts")
        expect(plan.files["schema.sql"]).toContain("x_logistics_shipments")
        expect(plan.files["tables.ts"]).toContain('"Shipment": "x_logistics_shipments"')
        expect(plan.files["adapter.ts"]).toContain("createLogisticsAdapter")
        expect(plan.files["adapter.ts"]).toContain('capabilities: ["foundation", "shipments", "carriers", "tracking", "routes", "warehouse", "pod", "eta"]')
        expect(plan.files["adapter.ts"]).toContain(orm)
        for (const content of Object.values(plan.files)) {
          expect(content).not.toMatch(/password\s*[:=]\s*["'][^"']+["']/)
        }
        if (orm === "prisma") {
          expect(plan.files["schema.prisma"]).toContain("model Shipment")
        } else {
          expect(plan.files[`orm.${orm}.ts`]).toContain(`ORM = "${orm}"`)
        }
        const written = writePersistence(plan, temp)
        expect(written.length).toBe(Object.keys(plan.files).length)
        for (const file of written) expect(fs.existsSync(file)).toBe(true)
      }
      const dry = planPersistence({orm: "drizzle", dialect: "sqlite"})
      expect(dry.entities.length).toBe(CANONICAL_ENTITIES.length)
      expect(dry.files["adapter.ts"]).toContain("transaction<T>")
    } finally {
      fs.rmSync(temp, {recursive: true, force: true})
    }
  })
})
