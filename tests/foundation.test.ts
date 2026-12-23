import "reflect-metadata"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {afterEach, describe, expect, it} from "bun:test"
import {
  CAPABILITIES,
  CAPABILITY_DEFINITIONS,
  CONFIG_FILE,
  DEFAULT_LOGISTICS_CONFIG,
  IMPLEMENTED_CAPABILITIES,
  LOGISTICS_ERRORS,
  LogisticsError,
  MemoryKitLogisticsAdapter,
  capabilitySummary,
  loadProjectConfig,
  normalizeCapability,
  resolveCapabilities,
  resolveLogisticsConfig,
  validateCapabilityComposition,
  validateKitLogisticsAdapter,
  validateLogisticsSecrets,
  writeProjectConfig,
  createKitLogisticsKernel,
  kitLogisticsHealth,
  type LogisticsConfig,
} from "../source/index.ts"
import {address, clean, context, parcel, setupKernel} from "./helpers.ts"

afterEach(() => clean())

function expectCode(fn: () => unknown, code: string): void {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(LogisticsError)
    expect((error as LogisticsError).code).toBe(code)
    return
  }
  throw new Error(`Expected ${code}`)
}

async function expectRejectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(LogisticsError)
    expect((error as LogisticsError).code).toBe(code)
    return
  }
  throw new Error(`Expected rejection ${code}`)
}

describe("configuration, capabilities and foundation", () => {
  it("resolves safe defaults for every domain knob", () => {
    const config = resolveLogisticsConfig({})
    expect(config.mode).toBe("single")
    expect(config.capabilities).toEqual([...IMPLEMENTED_CAPABILITIES])
    expect(config.defaultCarrier).toBe("fake")
    expect(config.defaultService).toBe("standard")
    expect(config.parcels.maxWeightKg).toBe(30)
    expect(config.parcels.maxDimensionsCm).toEqual({lengthCm: 120, widthCm: 80, heightCm: 80})
    expect(config.parcels.maxParcelsPerShipment).toBe(50)
    expect(config.tracking.retentionDays).toBe(90)
    expect(config.tracking.staleAfterHours).toBe(24)
    expect(config.eta.defaultConfidence).toBe(0.7)
    expect(config.eta.windows.optimisticFactor).toBe(0.9)
    expect(config.eta.windows.pessimisticFactor).toBe(1.25)
    expect(config.eta.delayThresholdMinutes).toBe(30)
    expect(config.routes.maxStops).toBe(50)
    expect(config.routes.maxWeightKg).toBe(1000)
    expect(config.routes.maxDurationMinutes).toBe(480)
    expect(config.routes.optimization).toBe("nearest")
    expect(config.warehouse.defaultLocations.length).toBe(4)
    expect(config.warehouse.lowStockThreshold).toBe(5)
    expect(config.quotas.maxShipmentsPerTenant).toBe(5000)
    expect(config.persistence.dialect).toBe("postgres")
    expect(config.persistence.manifest).toContain("kit-logistics")
    expect(DEFAULT_LOGISTICS_CONFIG.secrets.signingKeyEnv).toBe("LOGISTICS_SIGNING_KEY")
    expect(CAPABILITIES.length).toBe(8)
    expect(capabilitySummary(config).filter(item => item.enabled).length).toBe(8)
  })

  it("normalizes canonical names, aliases and 3-digit capability codes", () => {
    expect(normalizeCapability("002")).toBe("shipments")
    expect(normalizeCapability("003")).toBe("carriers")
    expect(normalizeCapability("expeditions")).toBe("shipments")
    expect(normalizeCapability("transporteurs")).toBe("carriers")
    expect(normalizeCapability("wms")).toBe("warehouse")
    expect(normalizeCapability("proof")).toBe("pod")
    expect(resolveCapabilities("002,003,004")).toEqual(["foundation", "shipments", "carriers", "tracking"])
    expect(resolveCapabilities(["shipments", "tracking", "pod", "eta"])).toEqual([
      "foundation", "shipments", "tracking", "pod", "eta",
    ])
    expect(resolveCapabilities(["foundation"])).toEqual(["foundation"])
    expect(resolveCapabilities([])).toEqual(["foundation"])
  })

  it("fails closed on unknown capabilities and missing dependencies", () => {
    expectCode(() => normalizeCapability("teleportation"), LOGISTICS_ERRORS.CAPABILITY_UNKNOWN.code)
    expectCode(() => resolveCapabilities(["carriers"]), LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY.code)
    expectCode(() => resolveCapabilities(["003"]), LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY.code)
    expectCode(() => resolveCapabilities(["pod"]), LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY.code)
    expectCode(() => resolveCapabilities(["eta"]), LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY.code)
    expectCode(
      () => validateCapabilityComposition({capabilities: ["foundation", "tracking"]}),
      LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY.code,
    )
    expectCode(
      () => validateCapabilityComposition({capabilities: ["shipments"]}),
      LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY.code,
    )
    expect(() => validateCapabilityComposition({capabilities: ["foundation", "shipments", "pod", "tracking"]})).not.toThrow()
    for (const definition of CAPABILITY_DEFINITIONS) {
      expect(definition.routes.length).toBeGreaterThan(0)
      expect(definition.commands.length).toBeGreaterThan(0)
      expect(Array.isArray(definition.mcpTools)).toBe(true)
      expect(definition.events.length).toBeGreaterThan(0)
    }
  })

  it("rejects out-of-bounds and invalid configuration values", () => {
    expectCode(() => resolveLogisticsConfig({mode: "cluster" as any}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({capabilities: ["unknown"]}), LOGISTICS_ERRORS.CAPABILITY_UNKNOWN.code)
    expectCode(() => resolveLogisticsConfig({capabilities: ["foundation", "pod"]}), LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY.code)
    expectCode(() => resolveLogisticsConfig({parcels: {maxWeightKg: 0}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({parcels: {maxDimensionsCm: {lengthCm: 0}}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({tracking: {retentionDays: 0}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({tracking: {staleAfterHours: 0}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({eta: {defaultConfidence: 2}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({eta: {windows: {optimisticFactor: 2, pessimisticFactor: 1}}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({routes: {maxStops: 0}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({routes: {optimization: "random" as any}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({warehouse: {defaultLocations: []}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({quotas: {maxShipmentsPerTenant: 0}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({persistence: {dialect: "oracle"}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({persistence: {orm: ""}}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
    expectCode(() => resolveLogisticsConfig({defaultCarrier: ""}), LOGISTICS_ERRORS.CONFIG_INVALID.code)
  })

  it("loads and writes the versioned project config file", async () => {
    const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-kit-logistics-config-"))
    try {
      expect(await loadProjectConfig(workdir)).toEqual({})
      writeProjectConfig(workdir, {capabilities: ["shipments"], mode: "multi", defaultCarrier: "colissimo"})
      expect(fs.existsSync(path.join(workdir, CONFIG_FILE))).toBe(true)
      const loaded = await loadProjectConfig(workdir)
      expect(loaded.capabilities).toEqual(["shipments"])
      expect(loaded.mode).toBe("multi")
      expect(loaded.defaultCarrier).toBe("colissimo")
      fs.writeFileSync(path.join(workdir, CONFIG_FILE), "{invalid json")
      await expect(loadProjectConfig(workdir)).rejects.toMatchObject({code: LOGISTICS_ERRORS.CONFIG_INVALID.code})
      fs.writeFileSync(path.join(workdir, CONFIG_FILE), JSON.stringify({configVersion: 99}))
      await expect(loadProjectConfig(workdir)).rejects.toMatchObject({code: LOGISTICS_ERRORS.CONTRACT_INCOMPATIBLE.code})
    } finally {
      fs.rmSync(workdir, {recursive: true, force: true})
    }
  })

  it("keeps metrics opt-in and costs nothing when disabled", async () => {
    const recorded: string[] = []
    const hooks = {metrics: {increment(name: string) { recorded.push(name) }}}
    const {kernel: disabled} = await setupKernel({hooks})
    await disabled.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
    }, context())
    expect(recorded).toEqual([])
    const {kernel: enabled} = await setupKernel({hooks, config: {metrics: {enabled: true}}})
    await enabled.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
    }, context())
    expect(recorded).toContain("logistics.shipments.created")
  })

  it("validates required secrets fail-closed with explicit options", () => {
    const config = resolveLogisticsConfig({})
    expectCode(() => validateLogisticsSecrets(config, {}), LOGISTICS_ERRORS.SECRET_MISSING.code)
    expect(() => validateLogisticsSecrets(config, {LOGISTICS_SIGNING_KEY: "test-key"})).not.toThrow()
    expect(() => validateLogisticsSecrets(config, {}, {requireSigningKey: false})).not.toThrow()
    expectCode(
      () => validateLogisticsSecrets(config, {LOGISTICS_SIGNING_KEY: "test-key"}, {requireWebhookSecret: true}),
      LOGISTICS_ERRORS.SECRET_MISSING.code,
    )
    expect(() => validateLogisticsSecrets(config, {
      LOGISTICS_SIGNING_KEY: "test-key",
      LOGISTICS_WEBHOOK_SECRET: "test-webhook",
    }, {requireWebhookSecret: true})).not.toThrow()
  })

  it("refuses missing or incomplete adapters before the first request", async () => {
    expect(() => validateKitLogisticsAdapter(new MemoryKitLogisticsAdapter())).not.toThrow()
    try {
      validateKitLogisticsAdapter({name: "broken", version: "1", capabilities: [], transaction: async () => undefined})
      throw new Error("expected failure")
    } catch (error) {
      expect((error as LogisticsError).code).toBe(LOGISTICS_ERRORS.ADAPTER_INCOMPLETE.code)
      expect((error as LogisticsError).details?.missing).toContain("shipments.findById")
      expect((error as LogisticsError).details?.missing).toContain("audits.delete")
    }
    await expectRejectCode(createKitLogisticsKernel({}, {}), LOGISTICS_ERRORS.ADAPTER_MISSING.code)
    const narrow = new MemoryKitLogisticsAdapter()
    ;(narrow as any).capabilities = ["foundation", "shipments"]
    await expectRejectCode(
      createKitLogisticsKernel({capabilities: ["foundation", "shipments", "carriers"]}, {adapter: narrow}),
      LOGISTICS_ERRORS.ADAPTER_INCOMPLETE.code,
    )
  })

  it("serializes transactions and rolls back snapshots on failure", async () => {
    const adapter = new MemoryKitLogisticsAdapter()
    await adapter.transaction(async current => {
      await current.audits.create({
        action: "tx.rollback",
        resource: "test",
        resourceId: null,
        decision: "success",
        tenantId: null,
        at: new Date(0).toISOString(),
      })
      expect(await current.audits.count()).toBe(1)
      throw new Error("rollback")
    }).catch(() => undefined)
    expect(await adapter.audits.count()).toBe(0)
    const result = await adapter.transaction(async current => {
      await current.audits.create({
        action: "tx.commit",
        resource: "test",
        resourceId: null,
        decision: "success",
        tenantId: null,
        at: new Date(0).toISOString(),
      })
      return current.audits.count()
    })
    expect(result).toBe(1)
    expect(await adapter.audits.count()).toBe(1)
  })

  it("reports a healthy diagnostic and emits events without listeners", async () => {
    const events: Array<{name: string; payload: Record<string, unknown>}> = []
    const {kernel} = await setupKernel({
      hooks: {},
    })
    kernel.on("ShipmentCreated", (name, payload) => {
      events.push({name, payload})
    })
    const shipment = await kernel.shipments.create({
      sender: address(),
      recipient: address({city: "Lyon", line1: "12 avenue du Marché", postalCode: "69002"}),
      parcels: [parcel()],
    }, context())
    expect(events.length).toBe(1)
    expect(events[0].payload.shipmentId).toBe(shipment.id)
    expect((events[0].payload.sender as any).line1).not.toContain("rue")
    expect((events[0].payload.sender as any).contactName).toBe("***")
    await expect(kernel.emit("NoListenerEvent", {ok: true}, context())).resolves.toBeUndefined()
    const health = await kernel.health()
    expect(health.status).toBe("healthy")
    expect(health.adapter).toBe("memory")
    expect(health.adapterVersion).toBe("0.1.0-beta.2")
    expect(health.capabilities).toEqual([...IMPLEMENTED_CAPABILITIES])
    expect(health.counts.shipments).toBe(1)
    expect(health.counts.carriers).toBe(1)
    expect(health.checks.find(check => check.name === "adapter")?.status).toBe("pass")
    expect(health.checks.find(check => check.name === "migrations")?.status).toBe("pass")
    const none = await kitLogisticsHealth(null)
    expect(none.status).toBe("unhealthy")
    expect(none.checks[0].remediation).toContain("KitLogisticsPlugin")
  })

  it("does not mount disabled capabilities", async () => {
    const {kernel, adapter} = await setupKernel({
      config: {capabilities: ["foundation", "shipments"]},
    })
    await expect(kernel.carriers.register({
      code: "ups",
      name: "UPS",
      services: [{code: "standard", name: "Standard", maxWeightKg: 20, transitDays: 2}],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.tracking.timeline("x", context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.routes.list({}, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.warehouse.list(context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.pods.list({}, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.eta.list({}, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CAPABILITY_DISABLED.code})
    const shipment = await kernel.shipments.create({
      sender: address(),
      recipient: address({city: "Lyon", line1: "12 avenue du Marché", postalCode: "69002"}),
      parcels: [parcel()],
      createLabel: true,
    }, context())
    expect(shipment.status).toBe("label_created")
    expect(await adapter.carriers.count()).toBe(0)
    const health = await kernel.health()
    expect(health.checks.some(check => check.name === "tracking:stale")).toBe(false)
    expect(health.checks.some(check => check.name === "pod:missing")).toBe(false)
  })

  it("exposes the runtime and adapter injection hooks", async () => {
    const adapter = new MemoryKitLogisticsAdapter()
    const {setKitLogisticsAdapter, getKitLogisticsAdapter, KitLogisticsRuntime} = await import("../source/index.ts")
    setKitLogisticsAdapter(adapter)
    expect(getKitLogisticsAdapter()).toBe(adapter)
    const kernel = await createKitLogisticsKernel({capabilities: ["foundation"]}, {adapter})
    expect(KitLogisticsRuntime.current).toBe(kernel)
    expect(kernel.config.capabilities).toEqual(["foundation"])
    KitLogisticsRuntime.reset()
    expect(KitLogisticsRuntime.current).toBeNull()
    expect(() => KitLogisticsRuntime.require()).toThrow(LogisticsError)
  })
})

export {resolveLogisticsConfig as resolveConfig, type LogisticsConfig}
