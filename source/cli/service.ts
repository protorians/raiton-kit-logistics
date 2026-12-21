import fs from "node:fs"
import path from "node:path"
import {MemoryKitLogisticsAdapter} from "../adapters/memory.ts"
import {KitLogisticsKernel, KitLogisticsRuntime, createKitLogisticsKernel} from "../kernel.ts"
import {
  CAPABILITY_DEFINITIONS,
  IMPLEMENTED_CAPABILITIES,
  type CapabilityId,
  type LogisticsConfigInput,
  type OperationContext,
  type ShipmentInput,
} from "../types.ts"
import {
  CONFIG_FILE,
  configPath,
  loadProjectConfig,
  resolveLogisticsConfig,
  writeProjectConfig,
} from "../config.ts"
import {planPersistence, writePersistence, type Dialect, type Orm} from "../persistence/generator.ts"
import {LOGISTICS_ERRORS, LogisticsError, toLogisticsError} from "../errors.ts"

export interface CliResult {
  code: number
  message?: string
  data?: unknown
}

function splitList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== "string" || !value.trim()) return undefined
  return value.split(",").map(item => item.trim()).filter(Boolean)
}

function failure(error: unknown): CliResult {
  const normalized = toLogisticsError(error)
  return {
    code: normalized.status >= 500 ? 2 : 1,
    message: `${normalized.code}: ${normalized.message}`,
    data: normalized.toJSON(),
  }
}

function readJsonOption(workdir: string, value: unknown, label: string): any {
  const text = String(value ?? "").trim()
  if (!text) {
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: label, hint: `Fournissez --${label} <json|fichier>.`})
  }
  const candidate = path.resolve(workdir, text)
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return JSON.parse(fs.readFileSync(candidate, "utf-8"))
  }
  return JSON.parse(text)
}

export class KitLogisticsCliService {
  private cachedKernel: KitLogisticsKernel | null = null
  private readonly adapter = new MemoryKitLogisticsAdapter()
  private readonly signingKey?: string

  constructor(
    private readonly workdir: string = process.cwd(),
    options: {signingKey?: string} = {},
  ) {
    this.signingKey = options.signingKey
  }

  private async input(): Promise<LogisticsConfigInput> {
    return loadProjectConfig(this.workdir)
  }

  reset(): void {
    this.cachedKernel = null
    KitLogisticsRuntime.reset()
  }

  private resolveSigningKey(config: ReturnType<typeof resolveLogisticsConfig>): string | undefined {
    return this.signingKey ?? process.env[config.secrets.signingKeyEnv]
  }

  async kernel(input?: LogisticsConfigInput): Promise<KitLogisticsKernel> {
    if (!input && this.cachedKernel) {
      KitLogisticsRuntime.use(this.cachedKernel)
      return this.cachedKernel
    }
    const raw = input ?? await this.input()
    const resolved = resolveLogisticsConfig(raw)
    const kernel = await createKitLogisticsKernel(raw, {
      adapter: this.adapter,
      signingKey: this.resolveSigningKey(resolved),
      workdir: this.workdir,
    })
    this.cachedKernel = kernel
    KitLogisticsRuntime.use(kernel)
    return kernel
  }

  private writeManifest(plan: ReturnType<typeof planPersistence>, capabilities: string[], manifestFile: string): string {
    const target = path.resolve(this.workdir, manifestFile)
    fs.mkdirSync(path.dirname(target), {recursive: true})
    const manifest = {
      configVersion: 1,
      orm: plan.orm,
      dialect: plan.dialect,
      directory: plan.directory,
      tablePrefix: plan.tablePrefix,
      capabilities,
      entities: plan.entities.map(entity => entity.entity),
      generatedAt: new Date().toISOString(),
    }
    fs.writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`, "utf-8")
    return target
  }

  async init(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const capabilities = splitList(options.capabilities)
      const input: LogisticsConfigInput = {
        ...(capabilities ? {capabilities} : {}),
        ...(options.defaultCarrier ? {defaultCarrier: String(options.defaultCarrier)} : {}),
        ...(options.mode ? {mode: options.mode as LogisticsConfigInput["mode"]} : {}),
        ...(options.orm || options.dialect || options.directory
          ? {
              persistence: {
                ...(options.orm ? {orm: String(options.orm)} : {}),
                ...(options.dialect ? {dialect: String(options.dialect)} : {}),
                ...(options.directory ? {directory: String(options.directory)} : {}),
              },
            }
          : {}),
      }
      const config = resolveLogisticsConfig(input)
      if (configPath(this.workdir) && !options.force) {
        throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_EXISTS, {
          file: CONFIG_FILE,
          hint: "Utilisez --force pour remplacer la configuration existante.",
        })
      }
      const plan = planPersistence({
        orm: (options.orm as Orm | undefined) ?? (config.persistence.orm as Orm | null) ?? "generic",
        dialect: (options.dialect as Dialect | undefined) ?? (config.persistence.dialect as Dialect),
        directory: config.persistence.directory,
        tablePrefix: options.prefix ? String(options.prefix) : undefined,
      })
      const files: string[] = []
      if (!options.dryRun) {
        files.push(writeProjectConfig(this.workdir, {
          ...config,
          persistence: {...config.persistence, orm: options.orm ? String(options.orm) : config.persistence.orm},
        }))
        files.push(...writePersistence(plan, this.workdir))
        files.push(this.writeManifest(plan, config.capabilities, config.persistence.manifest))
      }
      this.reset()
      return {
        code: 0,
        message: options.dryRun
          ? `Configuration logistique prête (${config.capabilities.join(", ")}), aucune écriture.`
          : `@raiton/kit-logistics initialisé : ${config.capabilities.join(", ")}.`,
        data: {
          config: CONFIG_FILE,
          capabilities: config.capabilities,
          mode: config.mode,
          defaultCarrier: config.defaultCarrier,
          adapter: options.adapter ?? "memory",
          persistence: {orm: plan.orm, dialect: plan.dialect, directory: plan.directory, files: Object.keys(plan.files)},
          files: options.dryRun ? [] : files,
          dryRun: Boolean(options.dryRun),
        },
      }
    } catch (error) {
      return failure(error)
    }
  }

  async capabilities(_options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const config = resolveLogisticsConfig(await this.input(), {allowUnimplemented: true})
      const enabled = new Set<CapabilityId>(config.capabilities)
      const data = CAPABILITY_DEFINITIONS.map(definition => ({
        id: definition.id,
        code: definition.code,
        label: definition.label,
        requires: definition.requires,
        implemented: IMPLEMENTED_CAPABILITIES.includes(definition.id),
        enabled: enabled.has(definition.id),
        routes: definition.routes,
        commands: definition.commands,
        mcpTools: definition.mcpTools,
        events: definition.events,
      }))
      return {code: 0, message: `${data.filter(item => item.enabled).length} capacité(s) active(s).`, data}
    } catch (error) {
      return failure(error)
    }
  }

  async doctor(_options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const kernel = await this.kernel()
      const health = await kernel.health()
      if (health.status === "unhealthy") {
        const failed = health.checks.filter(check => check.status === "fail").map(check => check.name)
        return {
          code: 2,
          message: `Diagnostic en échec : ${failed.join(", ")}.`,
          data: health,
        }
      }
      return {
        code: 0,
        message: health.status === "healthy"
          ? `Logistique saine (${health.adapter}, ${health.capabilities.length} capacités).`
          : `Logistique dégradée : ${health.checks.filter(check => check.status === "warn").map(check => check.name).join(", ")}.`,
        data: health,
      }
    } catch (error) {
      return failure(error)
    }
  }

  async generate(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const plan = planPersistence({
        orm: (options.orm as Orm | undefined) ?? "generic",
        dialect: (options.dialect as Dialect | undefined) ?? "postgres",
        directory: options.out ? String(options.out) : "source/database",
        tablePrefix: options.prefix ? String(options.prefix) : undefined,
      })
      if (options.dryRun) {
        return {
          code: 0,
          message: `Plan ${plan.orm}/${plan.dialect} prêt (${Object.keys(plan.files).length} fichiers).`,
          data: {
            orm: plan.orm,
            dialect: plan.dialect,
            directory: plan.directory,
            entities: plan.entities.map(entity => entity.entity),
            files: Object.keys(plan.files),
            dryRun: true,
          },
        }
      }
      const files = writePersistence(plan, this.workdir)
      let manifest: string | undefined
      try {
        const config = resolveLogisticsConfig(await this.input())
        manifest = this.writeManifest(plan, config.capabilities, options.manifest ? String(options.manifest) : config.persistence.manifest)
      } catch {
        manifest = this.writeManifest(plan, [...IMPLEMENTED_CAPABILITIES], ".raiton/kit-logistics-manifest.json")
      }
      return {
        code: 0,
        message: `${files.length} fichier(s) généré(s).`,
        data: {
          orm: plan.orm,
          dialect: plan.dialect,
          directory: plan.directory,
          entities: plan.entities.map(entity => entity.entity),
          files,
          manifest,
          dryRun: false,
        },
      }
    } catch (error) {
      return failure(error)
    }
  }

  async seed(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const dryRun = Boolean(options.dryRun)
      if (options.reset && !options.yes && !dryRun) {
        throw new LogisticsError(LOGISTICS_ERRORS.CONFIRMATION_REQUIRED, {
          action: "seed --reset",
          hint: "Ajoutez --yes pour confirmer la réinitialisation des données de démonstration.",
        })
      }
      if (dryRun) {
        return {
          code: 0,
          message: "Plan de démonstration prêt (2 expéditions, 1 tournée, 1 entrepôt), aucune écriture.",
          data: {dryRun: true, planned: {shipments: 2, routes: 1, warehouses: 1}},
        }
      }
      const kernel = await this.kernel()
      if (options.reset) {
        const repositories = [
          kernel.adapter.shipments, kernel.adapter.carriers, kernel.adapter.tracking, kernel.adapter.routes,
          kernel.adapter.warehouses, kernel.adapter.inventory, kernel.adapter.movements, kernel.adapter.pods,
          kernel.adapter.etas, kernel.adapter.audits,
        ]
        for (const repository of repositories) await repository.clear?.()
        if (kernel.config.capabilities.includes("carriers")) await kernel.carriers.ensureDefaultCarrier()
      }
      const ctx: OperationContext = {
        actorId: "cli",
        correlationId: "cli-seed",
        ...(options.tenant ? {tenantId: String(options.tenant)} : {}),
      }
      const sender = {
        line1: "10 rue de l'Expédition",
        city: "Paris",
        postalCode: "75010",
        country: "FR",
        contactName: "Dépôt Démo",
        email: "depot@example.test",
      }
      const recipientA = {
        line1: "12 avenue du Marché",
        city: "Lyon",
        postalCode: "69002",
        country: "FR",
        contactName: "Client Démo A",
        lat: 45.764,
        lng: 4.8357,
      }
      const recipientB = {
        line1: "4 quai des Docks",
        city: "Marseille",
        postalCode: "13002",
        country: "FR",
        contactName: "Client Démo B",
        lat: 43.2965,
        lng: 5.3698,
      }
      const parcel = (weightKg: number) => ({
        weightKg,
        dimensions: {lengthCm: 30, widthCm: 20, heightCm: 15},
        description: "Colis de démonstration",
      })
      const first = await kernel.shipments.create({
        reference: "DEMO-001",
        sender,
        recipient: recipientA,
        parcels: [parcel(2.5)],
        options: {signatureRequired: true},
        createLabel: true,
      } as ShipmentInput, ctx)
      const second = await kernel.shipments.create({
        reference: "DEMO-002",
        sender,
        recipient: recipientB,
        parcels: [parcel(1.2), parcel(0.8)],
        options: {fragile: true},
        createLabel: true,
      } as ShipmentInput, ctx)
      let trackingEvents = 0
      if (kernel.config.capabilities.includes("tracking")) {
        const base = kernel.now()
        if (first.trackingNumber) {
          await kernel.tracking.ingest({
            shipmentId: first.id,
            eventId: "demo-event-1",
            sequence: 1,
            status: "in_transit",
            occurredAt: new Date(base).toISOString(),
            source: "import",
          }, ctx)
          trackingEvents += 1
        }
        if (second.trackingNumber) {
          await kernel.tracking.ingest({
            shipmentId: second.id,
            eventId: "demo-event-2",
            sequence: 1,
            status: "out_for_delivery",
            occurredAt: new Date(base + 3600_000).toISOString(),
            source: "import",
          }, ctx)
          trackingEvents += 1
        }
      }
      let warehouses = 0
      if (kernel.config.capabilities.includes("warehouse")) {
        const warehouse = await kernel.warehouse.create({
          code: "demo",
          name: "Entrepôt de démonstration",
          address: sender,
        }, ctx)
        warehouses = 1
        const receiving = warehouse.locations.find(location => location.type === "receiving") ?? warehouse.locations[0]
        if (receiving) {
          await kernel.warehouse.receive(warehouse.id, {sku: "SKU-DEMO-1", quantity: 25, toLocationId: receiving.id, reference: "DEMO-RECEPTION"}, ctx)
        }
      }
      let routes = 0
      let pods = 0
      if (kernel.config.capabilities.includes("routes")) {
        const day = new Date(kernel.now())
        const windowFrom = new Date(day.getTime() + 3600_000).toISOString()
        const windowTo = new Date(day.getTime() + 8 * 3600_000).toISOString()
        let route = await kernel.routes.create({
          code: "demo-route",
          vehicle: {plate: "DEMO-001", capacityKg: 500},
          driver: {name: "Chauffeur Démo"},
          constraints: {maxStops: 10, maxWeightKg: 500, maxDurationMinutes: 2400, startAt: day.toISOString()},
          depotAddress: {...sender, lat: 48.8566, lng: 2.3522},
          stops: [
            {shipmentId: first.id, address: recipientA, timeWindow: {from: windowFrom, to: windowTo}, parcels: first.parcels.map(item => item.id), weightKg: 2.5},
            {shipmentId: second.id, address: recipientB, timeWindow: {from: windowFrom, to: windowTo}, parcels: second.parcels.map(item => item.id), weightKg: 2},
          ],
        }, ctx)
        routes = 1
        route = await kernel.routes.optimize(route.id, ctx)
        route = await kernel.routes.start(route.id, ctx)
        const firstStop = route.stops.find(stop => stop.shipmentId === first.id) ?? route.stops[0]
        const secondStop = route.stops.find(stop => stop.shipmentId === second.id) ?? route.stops[route.stops.length - 1]
        route = await kernel.routes.completeStop(route.id, firstStop.id, {outcome: "delivered", note: "Remis au destinataire"}, ctx)
        if (secondStop && secondStop.id !== firstStop.id) {
          route = await kernel.routes.exception(route.id, secondStop.id, {code: "RECIPIENT_ABSENT", reason: "Destinataire absent lors du passage"}, ctx)
        }
        await kernel.routes.complete(route.id, ctx)
        if (kernel.config.capabilities.includes("pod")) {
          try {
            kernel.requireSigningKey()
            await kernel.pods.capture({
              shipmentId: first.id,
              stopId: firstStop.id,
              recipientName: "Client Démo A",
              signatureRef: "demo-signature-ref",
              photoRef: "demo-photo-ref",
              timestamp: new Date(kernel.now() + 7200_000).toISOString(),
              capturedBy: "cli",
            }, ctx)
            pods = 1
          } catch (error) {
            if (!(error instanceof LogisticsError) || error.code !== LOGISTICS_ERRORS.SECRET_MISSING.code) throw error
          }
        }
      }
      const carriers = kernel.config.capabilities.includes("carriers")
        ? (await kernel.carriers.list(ctx)).length
        : 0
      return {
        code: 0,
        message: `Données de démonstration chargées : 2 expéditions, ${routes} tournée(s), ${trackingEvents} événement(s).`,
        data: {
          shipments: 2,
          shipmentIds: [first.id, second.id],
          routes,
          warehouses,
          carriers,
          trackingEvents,
          pods,
          dryRun: false,
        },
      }
    } catch (error) {
      return failure(error)
    }
  }

  async shipment(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const kernel = await this.kernel()
      const action = String(options.action ?? "list")
      const ctx: OperationContext = {
        actorId: options.actorId ? String(options.actorId) : "cli",
        tenantId: options.tenant ? String(options.tenant) : undefined,
        correlationId: "cli-shipment",
      }
      if (action === "create") {
        const input = readJsonOption(this.workdir, options.file ?? options.input, "input")
        const shipment = await kernel.shipments.create(input, ctx)
        return {code: 0, message: `Expédition ${shipment.id} créée (${shipment.status}).`, data: shipment}
      }
      if (action === "list") {
        const shipments = await kernel.shipments.list({}, ctx)
        return {code: 0, message: `${shipments.length} expédition(s).`, data: shipments}
      }
      const id = String(options.shipmentId ?? options.id ?? "")
      if (!id) throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "shipmentId"})
      if (action === "get") {
        const shipment = await kernel.shipments.get(id, ctx)
        return {code: 0, message: `Expédition ${shipment.id} (${shipment.status}).`, data: shipment}
      }
      if (action === "label") {
        const shipment = await kernel.shipments.generateLabel(id, ctx)
        return {code: 0, message: `Étiquette ${shipment.label?.id} générée.`, data: shipment}
      }
      if (action === "cancel") {
        const shipment = await kernel.shipments.cancel(id, options.reason ? String(options.reason) : undefined, ctx)
        return {code: 0, message: `Expédition ${shipment.id} annulée.`, data: shipment}
      }
      throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: action})
    } catch (error) {
      return failure(error)
    }
  }

  async track(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const kernel = await this.kernel()
      const action = String(options.action ?? "timeline")
      const ctx: OperationContext = {
        actorId: options.actorId ? String(options.actorId) : "cli",
        tenantId: options.tenant ? String(options.tenant) : undefined,
        correlationId: "cli-track",
      }
      if (action === "ingest") {
        const event = readJsonOption(this.workdir, options.event ?? options.file, "event")
        const result = await kernel.tracking.ingest(event, ctx)
        return {
          code: 0,
          message: result.duplicate ? "Événement déjà présent (idempotent)." : `Événement ${result.event.status} ingéré.`,
          data: result,
        }
      }
      if (action === "timeline") {
        const identifier = String(options.shipmentId ?? options.trackingNumber ?? "")
        if (!identifier) throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "shipmentId"})
        const timeline = await kernel.tracking.timeline(identifier, ctx)
        return {code: 0, message: `${timeline.events.length} événement(s) de suivi.`, data: timeline}
      }
      throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: action})
    } catch (error) {
      return failure(error)
    }
  }
}
