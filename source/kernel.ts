import crypto from "node:crypto"
import {
  CONTRACT_VERSION,
  normalizeCapability,
  pendingMigrationList,
  resolveLogisticsConfig,
  validateCapabilityComposition,
  validateLogisticsSecrets,
} from "./config.ts"
import {MemoryKitLogisticsAdapter, validateKitLogisticsAdapter} from "./adapters/memory.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "./errors.ts"
import type {
  AuditDecision,
  AuditRecord,
  CapabilityId,
  KitLogisticsAdapter,
  LogisticsConfig,
  LogisticsConfigInput,
  LogisticsEventContext,
  LogisticsHealthCheck,
  LogisticsHealthReport,
  LogisticsHooks,
  LogisticsNotification,
  OperationContext,
} from "./types.ts"
import {sanitizeSecrets} from "./services/support.ts"
import {ShipmentService} from "./services/shipments.ts"
import {CarrierService} from "./services/carriers.ts"
import {TrackingService} from "./services/tracking.ts"
import {RouteService} from "./services/routes.ts"
import {WarehouseService} from "./services/warehouse.ts"
import {PodService} from "./services/pod.ts"
import {EtaService} from "./services/eta.ts"

export type LogisticsListener = (
  name: string,
  payload: Record<string, unknown>,
  context?: LogisticsEventContext,
) => void | Promise<void>

export type LogisticsEventSink = (
  name: string,
  payload: Record<string, unknown>,
  context?: LogisticsEventContext,
) => Promise<void>

let providedAdapter: KitLogisticsAdapter | (() => KitLogisticsAdapter) | null = null
let lastKernel: KitLogisticsKernel | null = null

export function setKitLogisticsAdapter(adapter: KitLogisticsAdapter | (() => KitLogisticsAdapter) | null): void {
  providedAdapter = adapter
}

export function getKitLogisticsAdapter(): KitLogisticsAdapter {
  if (!providedAdapter) return new MemoryKitLogisticsAdapter()
  return typeof providedAdapter === "function" ? providedAdapter() : providedAdapter
}

export function hasProvidedKitLogisticsAdapter(): boolean {
  return providedAdapter !== null
}

export function getKitLogisticsKernel(): KitLogisticsKernel | null {
  return lastKernel
}

/** Process-wide runtime used by CQRS handlers, surfaces, plugin and CLI. */
export class KitLogisticsRuntime {
  private static currentKernel: KitLogisticsKernel | null = null

  static use(kernel: KitLogisticsKernel | null): void {
    KitLogisticsRuntime.currentKernel = kernel
  }

  static get current(): KitLogisticsKernel | null {
    return KitLogisticsRuntime.currentKernel
  }

  static require(): KitLogisticsKernel {
    if (!KitLogisticsRuntime.currentKernel) {
      throw new LogisticsError(LOGISTICS_ERRORS.ADAPTER_MISSING, {
        hint: "Configurez KitLogisticsPlugin ou appelez KitLogisticsRuntime.use(kernel).",
      })
    }
    return KitLogisticsRuntime.currentKernel
  }

  static reset(): void {
    KitLogisticsRuntime.currentKernel = null
    lastKernel = null
  }
}

export interface KitLogisticsKernelOptions {
  adapter: KitLogisticsAdapter
  now?: () => number
  emit?: LogisticsEventSink
  hooks?: LogisticsHooks
  signingKey?: string
  env?: Record<string, string | undefined>
  validateSecrets?: boolean
  workdir?: string
}

export class KitLogisticsKernel {
  readonly config: LogisticsConfig
  readonly adapter: KitLogisticsAdapter
  readonly hooks: LogisticsHooks
  readonly shipments: ShipmentService
  readonly carriers: CarrierService
  readonly tracking: TrackingService
  readonly routes: RouteService
  readonly warehouse: WarehouseService
  readonly pods: PodService
  readonly eta: EtaService

  private readonly clock: () => number
  private readonly sink?: LogisticsEventSink
  private readonly signingKeyOption?: string
  private readonly env?: Record<string, string | undefined>
  private readonly workdir: string
  private readonly listeners = new Map<string, Set<LogisticsListener>>()

  constructor(config: LogisticsConfig, options: KitLogisticsKernelOptions) {
    validateCapabilityComposition(config)
    validateKitLogisticsAdapter(options.adapter)
    const supported = new Set<string>()
    for (const capability of options.adapter.capabilities) {
      try {
        supported.add(normalizeCapability(String(capability)))
      } catch {
        supported.add(String(capability))
      }
    }
    const missingCapabilities = config.capabilities.filter(capability => !supported.has(capability))
    if (missingCapabilities.length > 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.ADAPTER_INCOMPLETE, {
        adapter: options.adapter.name,
        missingCapabilities,
        supported: [...supported],
        hint: "Activez uniquement les capacités prises en charge ou régénérez l'adaptateur.",
      })
    }
    if (options.validateSecrets) {
      validateLogisticsSecrets(config, options.env ?? process.env)
    }
    this.config = config
    this.adapter = options.adapter
    this.hooks = {...(options.hooks ?? {})}
    this.clock = options.now ?? (() => Date.now())
    this.sink = options.emit
    this.signingKeyOption = options.signingKey
    this.env = options.env
    this.workdir = options.workdir ?? process.cwd()
    this.shipments = new ShipmentService(this)
    this.carriers = new CarrierService(this)
    this.tracking = new TrackingService(this)
    this.routes = new RouteService(this)
    this.warehouse = new WarehouseService(this)
    this.pods = new PodService(this)
    this.eta = new EtaService(this)
  }

  async initialize(): Promise<this> {
    await this.carriers.ensureDefaultCarrier()
    return this
  }

  now(): number {
    return this.clock()
  }

  iso(at?: number): string {
    return new Date(at ?? this.now()).toISOString()
  }

  envValue(name: string): string | undefined {
    const source = this.env ?? process.env
    const value = source[name]
    return value === undefined ? undefined : String(value)
  }

  requireSigningKey(): string {
    const value = this.signingKeyOption ?? this.envValue(this.config.secrets.signingKeyEnv)
    if (!value || !value.trim()) {
      throw new LogisticsError(LOGISTICS_ERRORS.SECRET_MISSING, {
        env: this.config.secrets.signingKeyEnv,
        hint: `Définissez ${this.config.secrets.signingKeyEnv} dans l'environnement.`,
      })
    }
    return value
  }

  /** Effective tenant boundary. Mono-tenant installations store tenantId = null. */
  tenantOf(ctx: OperationContext = {}): string | null {
    const raw = ctx.tenantId === undefined || ctx.tenantId === null ? "" : String(ctx.tenantId).trim()
    if (this.config.mode === "multi") {
      if (!raw) {
        throw new LogisticsError(LOGISTICS_ERRORS.TENANT_REQUIRED, {
          hint: "Le mode multi-tenant exige un tenant résolu côté serveur.",
        })
      }
      return raw
    }
    return raw || null
  }

  assertCapability(capability: CapabilityId): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_DISABLED, {
        capability,
        active: this.config.capabilities,
        hint: "Activez la capacité dans la configuration ou via `raiton kit-logistics init`.",
      })
    }
  }

  on(name: string, listener: LogisticsListener): () => void {
    const listeners = this.listeners.get(name) ?? new Set<LogisticsListener>()
    listeners.add(listener)
    this.listeners.set(name, listeners)
    return () => listeners.delete(listener)
  }

  registerHooks(hooks: LogisticsHooks): () => void {
    const previous: LogisticsHooks = {}
    for (const key of Object.keys(hooks) as Array<keyof LogisticsHooks>) {
      previous[key] = (this.hooks as any)[key]
      ;(this.hooks as any)[key] = (hooks as any)[key]
    }
    return () => {
      for (const key of Object.keys(previous) as Array<keyof LogisticsHooks>) {
        if (previous[key] === undefined) delete (this.hooks as any)[key]
        else (this.hooks as any)[key] = previous[key]
      }
    }
  }

  async emit(name: string, payload: Record<string, unknown>, context?: LogisticsEventContext): Promise<void> {
    const safePayload = sanitizeSecrets(payload) as Record<string, unknown>
    const envelope: Record<string, unknown> = {
      eventId: crypto.randomUUID(),
      occurredAt: this.iso(),
      ...(context?.tenantId ? {tenantId: context.tenantId} : {}),
      ...(context?.actorId ? {actorId: context.actorId} : {}),
      ...(context?.correlationId ? {correlationId: context.correlationId} : {}),
      ...safePayload,
    }
    for (const listener of this.listeners.get(name) ?? []) {
      await listener(name, envelope, context)
    }
    if (this.sink) await this.sink(name, envelope, context)
  }

  async audit(
    resource: string,
    resourceId: string | null,
    action: string,
    decision: AuditDecision,
    ctx: OperationContext = {},
    detail?: Record<string, unknown>,
  ): Promise<AuditRecord> {
    const now = this.iso()
    const tenant = ctx.tenantId !== undefined && ctx.tenantId !== null && String(ctx.tenantId).trim()
      ? String(ctx.tenantId).trim()
      : null
    const safeDetail = detail ? sanitizeSecrets(detail) : null
    const record = await this.adapter.audits.create({
      id: crypto.randomUUID(),
      tenantId: tenant,
      action,
      resource,
      resourceId: resourceId ?? null,
      decision,
      actorId: ctx.actorId ?? null,
      correlationId: ctx.correlationId ?? ctx.requestId ?? null,
      detail: safeDetail,
      at: now,
      createdAt: now,
      updatedAt: now,
    })
    await this.emit("AuditRecorded", {
      auditId: record.id,
      action: record.action,
      resource: record.resource,
      resourceId: record.resourceId,
      decision: record.decision,
    }, {tenantId: tenant, actorId: ctx.actorId ?? null, correlationId: ctx.correlationId ?? ctx.requestId ?? null})
    if (this.hooks.compliance?.record) {
      await this.hooks.compliance.record({
        type: "audit",
        tenantId: tenant,
        resource,
        resourceId: resourceId ?? null,
        payload: {action, decision},
      })
    }
    return record
  }

  async notify(notification: LogisticsNotification): Promise<void> {
    if (!this.hooks.notify) return
    await this.hooks.notify({
      ...notification,
      ...(notification.payload ? {payload: sanitizeSecrets(notification.payload)} : {}),
    })
  }

  async indexSearch(
    collection: string,
    id: string,
    document: Record<string, unknown>,
    tenantId: string | null = null,
  ): Promise<void> {
    if (!this.hooks.search) return
    await this.hooks.search.index(collection, id, sanitizeSecrets(document), tenantId)
  }

  async realtime(channel: string, payload: Record<string, unknown>): Promise<void> {
    if (!this.hooks.realtime) return
    await this.hooks.realtime.broadcast(channel, sanitizeSecrets(payload))
  }

  async triggerWorkflow(name: string, input: Record<string, unknown>, ctx: OperationContext = {}): Promise<void> {
    if (!this.hooks.workflow) return
    await this.hooks.workflow.trigger(name, sanitizeSecrets(input), {
      tenantId: ctx.tenantId ?? null,
      actorId: ctx.actorId ?? null,
      correlationId: ctx.correlationId ?? null,
    })
  }

  async complianceRecord(event: {
    type: string
    tenantId?: string | null
    resource: string
    resourceId?: string | null
    retentionDays?: number
    payload?: Record<string, unknown>
  }): Promise<void> {
    if (!this.hooks.compliance?.record) return
    await this.hooks.compliance.record({
      ...event,
      ...(event.payload ? {payload: sanitizeSecrets(event.payload)} : {}),
    })
  }

  metric(name: string, value = 1, tags?: Record<string, string>): void {
    if (!this.config.metrics.enabled) return
    this.hooks.metrics?.increment(name, value, tags)
  }

  observe(name: string, value: number, tags?: Record<string, string>): void {
    if (!this.config.metrics.enabled) return
    this.hooks.metrics?.observe?.(name, value, tags)
  }

  async health(): Promise<LogisticsHealthReport> {
    const [shipments, carriers, trackingEvents, routes, warehouses, inventory, pods, etas] = await Promise.all([
      this.adapter.shipments.findMany(),
      this.adapter.carriers.findMany(),
      this.adapter.tracking.findMany(),
      this.adapter.routes.findMany(),
      this.adapter.warehouses.findMany(),
      this.adapter.inventory.findMany(),
      this.adapter.pods.findMany(),
      this.adapter.etas.findMany(),
    ])
    const checks: LogisticsHealthCheck[] = []
    const activeCapabilities = this.config.capabilities

    checks.push({
      name: "adapter",
      status: this.adapter.name && this.adapter.version ? "pass" : "fail",
      message: `Adaptateur ${this.adapter.name} ${this.adapter.version}`,
      remediation: this.adapter.name ? undefined : "Configurez un adaptateur de persistance.",
    })

    const supported = new Set<string>()
    for (const capability of this.adapter.capabilities) {
      try {
        supported.add(normalizeCapability(String(capability)))
      } catch {
        supported.add(String(capability))
      }
    }
    const unsupported = activeCapabilities.filter(capability => !supported.has(capability))
    checks.push({
      name: "capabilities",
      status: unsupported.length === 0 ? "pass" : "fail",
      message: unsupported.length === 0
        ? `${activeCapabilities.length} capacité(s) prise(s) en charge`
        : `Capacités non prises en charge: ${unsupported.join(", ")}`,
      remediation: unsupported.length > 0 ? "Régénérez l'adaptateur ou désactivez les capacités concernées." : undefined,
    })

    try {
      const key = this.requireSigningKey()
      checks.push({
        name: `secret:${this.config.secrets.signingKeyEnv}`,
        status: key ? "pass" : "fail",
        message: `Secret ${this.config.secrets.signingKeyEnv} configuré`,
        remediation: key ? undefined : `Définissez ${this.config.secrets.signingKeyEnv} dans l'environnement.`,
      })
    } catch {
      checks.push({
        name: `secret:${this.config.secrets.signingKeyEnv}`,
        status: "fail",
        message: `Secret ${this.config.secrets.signingKeyEnv} absent`,
        remediation: `Définissez ${this.config.secrets.signingKeyEnv} dans l'environnement.`,
      })
    }

    if (activeCapabilities.includes("carriers")) {
      const active = carriers.filter(carrier => carrier.status === "active")
      checks.push({
        name: "carriers",
        status: active.length > 0 ? "pass" : shipments.length > 0 ? "fail" : "warn",
        message: active.length > 0
          ? `${active.length} transporteur(s) actif(s)`
          : "Aucun transporteur actif",
        remediation: active.length > 0
          ? undefined
          : "Enregistrez un transporteur via logistic.carrier.register ou `raiton kit-logistics init`.",
      })
    }

    const staleMs = this.config.tracking.staleAfterHours * 60 * 60_000
    const nowMs = this.now()
    const activeStatuses = new Set(["label_created", "in_transit", "out_for_delivery"])
    const stuck = shipments.filter(shipment =>
      activeStatuses.has(shipment.status)
      && nowMs - Date.parse(shipment.updatedAt) > staleMs * 2,
    )
    checks.push({
      name: "shipments:stuck",
      status: stuck.length > 0 ? "warn" : "pass",
      message: stuck.length > 0 ? `${stuck.length} expédition(s) bloquée(s)` : "Aucune expédition bloquée",
      remediation: stuck.length > 0
        ? "Vérifiez le suivi transporteur et relancez `raiton kit-logistics doctor`."
        : undefined,
    })

    const activeShipments = shipments.filter(shipment => activeStatuses.has(shipment.status))
    const staleTracking = activeShipments.filter(shipment => {
      const last = shipment.lastTrackingAt
        ? Date.parse(shipment.lastTrackingAt)
        : Math.max(
            0,
            ...trackingEvents
              .filter(event => event.shipmentId === shipment.id)
              .map(event => Date.parse(event.occurredAt)),
          )
      return Number.isFinite(last) && last > 0 && nowMs - last > staleMs
    })
    if (activeCapabilities.includes("tracking")) {
      checks.push({
        name: "tracking:stale",
        status: staleTracking.length > 0 ? "warn" : "pass",
        message: staleTracking.length > 0
          ? `${staleTracking.length} suivi(s) sans événement récent`
          : "Suivi à jour",
        remediation: staleTracking.length > 0
          ? "Planifiez `logistics.tracking.poll` ou vérifiez les webhooks transporteur."
          : undefined,
      })
    }

    if (activeCapabilities.includes("pod")) {
      const delivered = shipments.filter(shipment => shipment.status === "delivered")
      const missingPod = delivered.filter(shipment => !pods.some(pod => pod.shipmentId === shipment.id))
      checks.push({
        name: "pod:missing",
        status: missingPod.length > 0 ? "warn" : "pass",
        message: missingPod.length > 0
          ? `${missingPod.length} livraison(s) sans preuve de livraison`
          : "Preuves de livraison complètes",
        remediation: missingPod.length > 0
          ? "Capturez la preuve via `logistics.pod.capture` pour les expéditions livrées."
          : undefined,
      })
    }

    if (activeCapabilities.includes("warehouse")) {
      const negative = inventory.filter(record => record.quantity < 0)
      checks.push({
        name: "warehouse:negative",
        status: negative.length > 0 ? "fail" : "pass",
        message: negative.length > 0
          ? `${negative.length} niveau(x) de stock négatif(s)`
          : "Stock cohérent",
        remediation: negative.length > 0
          ? "Corrigez l'inventaire avec warehouse.count ou warehouse.adjust."
          : undefined,
      })
    }

    const pending = pendingMigrationList(this.config, this.workdir)
    checks.push({
      name: "migrations",
      status: pending.length === 0 ? "pass" : "warn",
      message: pending.length === 0 ? "Aucune migration en attente" : `${pending.length} migration(s) en attente`,
      remediation: pending.length === 0
        ? undefined
        : `Exécutez \`raiton kit-logistics generate --orm ${this.config.persistence.orm ?? "generic"}\` (aucune application automatique en production).`,
    })

    const status = checks.some(check => check.status === "fail")
      ? "unhealthy"
      : checks.some(check => check.status === "warn")
        ? "degraded"
        : "healthy"
    return {
      status,
      mode: this.config.mode,
      adapter: this.adapter.name,
      adapterVersion: this.adapter.version,
      capabilities: [...activeCapabilities],
      contractVersion: CONTRACT_VERSION,
      migrations: {applied: 0, pending},
      counts: {
        shipments: shipments.length,
        carriers: carriers.length,
        trackingEvents: trackingEvents.length,
        routes: routes.length,
        warehouses: warehouses.length,
        inventory: inventory.length,
        pods: pods.length,
        etas: etas.length,
      },
      checks,
    }
  }
}

export interface CreateKitLogisticsKernelOptions {
  adapter?: KitLogisticsAdapter
  now?: () => number
  emit?: LogisticsEventSink
  hooks?: LogisticsHooks
  signingKey?: string
  env?: Record<string, string | undefined>
  validateSecrets?: boolean
  workdir?: string
}

export async function createKitLogisticsKernel(
  input: LogisticsConfigInput = {},
  options: CreateKitLogisticsKernelOptions = {},
): Promise<KitLogisticsKernel> {
  const config = resolveLogisticsConfig(input)
  if (!options.adapter) {
    throw new LogisticsError(LOGISTICS_ERRORS.ADAPTER_MISSING, {
      hint: "Passez MemoryKitLogisticsAdapter ou un adaptateur ORM généré.",
    })
  }
  const kernel = new KitLogisticsKernel(config, {
    adapter: options.adapter,
    now: options.now,
    emit: options.emit,
    hooks: options.hooks,
    signingKey: options.signingKey,
    env: options.env,
    validateSecrets: options.validateSecrets,
    workdir: options.workdir,
  })
  await kernel.initialize()
  lastKernel = kernel
  KitLogisticsRuntime.use(kernel)
  return kernel
}

export function capabilityEnabled(kernel: KitLogisticsKernel, capability: CapabilityId): boolean {
  return kernel.config.capabilities.includes(capability)
}
