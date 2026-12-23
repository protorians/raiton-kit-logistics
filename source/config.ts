import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {
  CAPABILITIES,
  CAPABILITY_BY_CODE,
  CAPABILITY_BY_ID,
  CAPABILITY_DEFINITIONS,
  IMPLEMENTED_CAPABILITIES,
  type CapabilityId,
  type CapabilityInput,
  type LogisticsConfig,
  type LogisticsConfigInput,
  type LogisticsMode,
} from "./types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "./errors.ts"

export const CONTRACT_VERSION = "1.0.0"
export const RAITON_SUPPORTED_RANGE = ">=6.23.2-beta.51 <7.0.0"
export const CONFIG_VERSION = 1
export const CONFIG_FILE = "raiton-kit-logistics.config.json"
export const CONFIG_FILES = [CONFIG_FILE, "raiton-logistics.config.json"] as const

const MODES: LogisticsMode[] = ["single", "multi"]
const DIALECTS = ["postgres", "mysql", "sqlite"]
const OPTIMIZATIONS = ["nearest", "stable"] as const

export const DEFAULT_LOGISTICS_CONFIG: LogisticsConfig = {
  mode: "single",
  capabilities: [...IMPLEMENTED_CAPABILITIES],
  defaultCarrier: "fake",
  defaultService: "standard",
  parcels: {
    maxWeightKg: 30,
    maxDimensionsCm: {lengthCm: 120, widthCm: 80, heightCm: 80},
    maxParcelsPerShipment: 50,
  },
  tracking: {
    retentionDays: 90,
    staleAfterHours: 24,
    dedupe: true,
  },
  eta: {
    averageSpeedKmh: 50,
    defaultDistanceKm: 50,
    handlingMinutes: 15,
    defaultConfidence: 0.7,
    delayThresholdMinutes: 30,
    windows: {
      optimisticFactor: 0.9,
      pessimisticFactor: 1.25,
      onTimeMinutes: 15,
    },
  },
  routes: {
    maxStops: 50,
    maxWeightKg: 1000,
    maxDurationMinutes: 480,
    optimization: "nearest",
    averageSpeedKmh: 40,
  },
  warehouse: {
    defaultLocations: [
      {code: "RECEIVING", zone: "A", type: "receiving"},
      {code: "STORAGE", zone: "B", type: "storage"},
      {code: "PICKING", zone: "C", type: "picking"},
      {code: "SHIPPING", zone: "D", type: "shipping"},
    ],
    lowStockThreshold: 5,
  },
  pod: {
    requirePhoto: false,
    retentionDays: 365,
  },
  quotas: {
    maxShipmentsPerTenant: 5000,
    maxRoutesPerTenant: 1000,
    maxTrackingEventsPerShipment: 500,
    maxParcelsPerShipment: 50,
  },
  persistence: {
    orm: null,
    dialect: "postgres",
    directory: "source/database",
    manifest: ".raiton/kit-logistics-manifest.json",
  },
  secrets: {
    signingKeyEnv: "LOGISTICS_SIGNING_KEY",
    webhookSecretEnv: "LOGISTICS_WEBHOOK_SECRET",
    requireWebhookSecret: false,
  },
  metrics: {
    enabled: false,
  },
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function mergeDefined<T extends Record<string, any>>(base: T, patch?: Record<string, any>): T {
  const result: Record<string, any> = {...base}
  if (!patch) return result as T
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (isPlainObject(value) && isPlainObject(base[key])) {
      result[key] = mergeDefined(base[key], value)
    } else if (isPlainObject(value)) {
      result[key] = mergeDefined({} as Record<string, any>, value)
    } else {
      result[key] = value
    }
  }
  return result as T
}

export function normalizeCapability(input: CapabilityInput): CapabilityId {
  const raw = String(input ?? "").trim().toLowerCase()
  if (!raw) {
    throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_UNKNOWN, {capability: input, available: CAPABILITIES})
  }
  if ((CAPABILITIES as readonly string[]).includes(raw)) return raw as CapabilityId
  const byCode = CAPABILITY_BY_CODE[raw]
  if (byCode) return byCode.id
  const byAlias = CAPABILITY_DEFINITIONS.find(definition =>
    definition.aliases.some(alias => alias.toLowerCase() === raw),
  )
  if (byAlias) return byAlias.id
  throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_UNKNOWN, {capability: input, available: CAPABILITIES})
}

function splitInput(input: CapabilityInput[] | string | undefined): CapabilityInput[] | undefined {
  if (input === undefined) return undefined
  if (typeof input === "string") {
    return input.split(",").map(item => item.trim()).filter(Boolean)
  }
  return input
}

/**
 * Resolve capability ids, normalize aliases and 3-digit codes, add the implicit
 * `foundation` capability and fail closed on missing dependencies.
 */
export function resolveCapabilities(input?: CapabilityInput[] | string): CapabilityId[] {
  const raw = splitInput(input) ?? [...DEFAULT_LOGISTICS_CONFIG.capabilities]
  const selected = new Set<CapabilityId>(["foundation"])
  for (const value of raw) selected.add(normalizeCapability(value))
  const ordered = CAPABILITIES.filter(capability => selected.has(capability))
  for (const capability of ordered) {
    const definition = CAPABILITY_BY_ID[capability]
    for (const dependency of definition.requires) {
      if (!selected.has(dependency)) {
        throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY, {
          capability,
          missing: dependency,
          hint: `Activez « ${dependency} » avec « ${capability} ».`,
        })
      }
    }
  }
  return ordered
}

export interface CapabilityValidationOptions {
  allowUnimplemented?: boolean
}

export function validateCapabilityComposition(
  config: Pick<LogisticsConfig, "capabilities">,
  options: CapabilityValidationOptions = {},
): void {
  const selected = new Set<CapabilityId>(config.capabilities)
  if (!selected.has("foundation")) {
    throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY, {capability: "foundation", missing: "foundation"})
  }
  for (const capability of config.capabilities) {
    const definition = CAPABILITY_BY_ID[capability]
    if (!definition) throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_UNKNOWN, {capability})
    for (const dependency of definition.requires) {
      if (!selected.has(dependency)) {
        throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_DEPENDENCY, {capability, missing: dependency})
      }
    }
    if (!options.allowUnimplemented && !IMPLEMENTED_CAPABILITIES.includes(capability)) {
      throw new LogisticsError(LOGISTICS_ERRORS.CAPABILITY_NOT_IMPLEMENTED, {
        capability,
        implemented: IMPLEMENTED_CAPABILITIES,
      })
    }
  }
}

function assertRange(value: number, field: string, min: number, max: number): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field, value, min, max})
  }
}

function assertInteger(value: number, field: string, min: number, max: number): void {
  assertRange(value, field, min, max)
  if (!Number.isInteger(value)) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field, value, hint: "Un entier est attendu."})
  }
}

function requireNonEmpty(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field, value})
  }
  return value.trim()
}

export function resolveLogisticsConfig(
  input: LogisticsConfigInput = {},
  options: CapabilityValidationOptions = {},
): LogisticsConfig {
  const config = mergeDefined(DEFAULT_LOGISTICS_CONFIG as any, input as any) as LogisticsConfig
  const mode = input.mode ?? DEFAULT_LOGISTICS_CONFIG.mode
  if (!MODES.includes(mode)) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field: "mode", value: mode, allowed: MODES})
  }
  config.mode = mode
  config.capabilities = resolveCapabilities(input.capabilities ?? DEFAULT_LOGISTICS_CONFIG.capabilities)
  config.defaultCarrier = requireNonEmpty(config.defaultCarrier, "defaultCarrier")
  config.defaultService = requireNonEmpty(config.defaultService, "defaultService")

  assertRange(config.parcels.maxWeightKg, "parcels.maxWeightKg", 0.01, 1000)
  for (const key of ["lengthCm", "widthCm", "heightCm"] as const) {
    assertRange(config.parcels.maxDimensionsCm[key], `parcels.maxDimensionsCm.${key}`, 1, 500)
  }
  assertInteger(config.quotas.maxParcelsPerShipment, "quotas.maxParcelsPerShipment", 1, 1000)
  config.parcels.maxParcelsPerShipment = config.quotas.maxParcelsPerShipment

  assertInteger(config.tracking.retentionDays, "tracking.retentionDays", 1, 3650)
  assertRange(config.tracking.staleAfterHours, "tracking.staleAfterHours", 1, 720)
  if (typeof config.tracking.dedupe !== "boolean") {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field: "tracking.dedupe", value: config.tracking.dedupe})
  }

  assertRange(config.eta.averageSpeedKmh, "eta.averageSpeedKmh", 5, 200)
  assertRange(config.eta.defaultDistanceKm, "eta.defaultDistanceKm", 0, 5000)
  assertRange(config.eta.handlingMinutes, "eta.handlingMinutes", 0, 1440)
  assertRange(config.eta.defaultConfidence, "eta.defaultConfidence", 0, 1)
  assertRange(config.eta.delayThresholdMinutes, "eta.delayThresholdMinutes", 0, 1440)
  assertRange(config.eta.windows.optimisticFactor, "eta.windows.optimisticFactor", 0.1, 2)
  assertRange(config.eta.windows.pessimisticFactor, "eta.windows.pessimisticFactor", 0.5, 5)
  assertRange(config.eta.windows.onTimeMinutes, "eta.windows.onTimeMinutes", 0, 1440)
  if (config.eta.windows.optimisticFactor > config.eta.windows.pessimisticFactor) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {
      field: "eta.windows",
      hint: "optimisticFactor doit être inférieur ou égal à pessimisticFactor.",
    })
  }

  assertInteger(config.routes.maxStops, "routes.maxStops", 1, 1000)
  assertRange(config.routes.maxWeightKg, "routes.maxWeightKg", 1, 100000)
  assertInteger(config.routes.maxDurationMinutes, "routes.maxDurationMinutes", 1, 2880)
  assertRange(config.routes.averageSpeedKmh, "routes.averageSpeedKmh", 5, 200)
  if (!(OPTIMIZATIONS as readonly string[]).includes(config.routes.optimization)) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {
      field: "routes.optimization",
      value: config.routes.optimization,
      allowed: OPTIMIZATIONS,
    })
  }

  if (!Array.isArray(config.warehouse.defaultLocations) || config.warehouse.defaultLocations.length === 0) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field: "warehouse.defaultLocations"})
  }
  for (const [index, location] of config.warehouse.defaultLocations.entries()) {
    requireNonEmpty(location.code, `warehouse.defaultLocations.${index}.code`)
  }
  assertRange(config.warehouse.lowStockThreshold, "warehouse.lowStockThreshold", 0, 100000)

  if (typeof config.pod.requirePhoto !== "boolean") {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field: "pod.requirePhoto", value: config.pod.requirePhoto})
  }
  assertInteger(config.pod.retentionDays, "pod.retentionDays", 1, 3650)

  assertInteger(config.quotas.maxShipmentsPerTenant, "quotas.maxShipmentsPerTenant", 1, 10_000_000)
  assertInteger(config.quotas.maxRoutesPerTenant, "quotas.maxRoutesPerTenant", 1, 10_000_000)
  assertInteger(config.quotas.maxTrackingEventsPerShipment, "quotas.maxTrackingEventsPerShipment", 1, 1_000_000)

  if (config.persistence.orm !== null && (typeof config.persistence.orm !== "string" || !config.persistence.orm.trim())) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field: "persistence.orm", value: config.persistence.orm})
  }
  if (!DIALECTS.includes(config.persistence.dialect)) {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {
      field: "persistence.dialect",
      value: config.persistence.dialect,
      allowed: DIALECTS,
    })
  }
  config.persistence.directory = requireNonEmpty(config.persistence.directory, "persistence.directory")
  config.persistence.manifest = requireNonEmpty(config.persistence.manifest, "persistence.manifest")

  config.secrets.signingKeyEnv = requireNonEmpty(config.secrets.signingKeyEnv, "secrets.signingKeyEnv")
  config.secrets.webhookSecretEnv = requireNonEmpty(config.secrets.webhookSecretEnv, "secrets.webhookSecretEnv")
  if (typeof config.secrets.requireWebhookSecret !== "boolean") {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {
      field: "secrets.requireWebhookSecret",
      value: config.secrets.requireWebhookSecret,
    })
  }
  if (typeof config.metrics.enabled !== "boolean") {
    throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {field: "metrics.enabled", value: config.metrics.enabled})
  }

  validateCapabilityComposition(config, options)
  return config
}

export interface SecretValidationOptions {
  requireSigningKey?: boolean
  requireWebhookSecret?: boolean
  env?: Record<string, string | undefined>
}

/**
 * Fail-closed secret validation. Called by the plugin when the module is
 * enabled and available as an explicit diagnostic option.
 */
export function validateLogisticsSecrets(
  config: LogisticsConfig,
  env: Record<string, string | undefined> = process.env,
  options: SecretValidationOptions = {},
): void {
  const requireSigning = options.requireSigningKey ?? true
  const requireWebhook = options.requireWebhookSecret ?? config.secrets.requireWebhookSecret
  if (requireSigning && !String(env[config.secrets.signingKeyEnv] ?? "").trim()) {
    throw new LogisticsError(LOGISTICS_ERRORS.SECRET_MISSING, {
      env: config.secrets.signingKeyEnv,
      capability: "foundation",
      hint: `Définissez ${config.secrets.signingKeyEnv} dans l'environnement.`,
    })
  }
  if (requireWebhook && !String(env[config.secrets.webhookSecretEnv] ?? "").trim()) {
    throw new LogisticsError(LOGISTICS_ERRORS.SECRET_MISSING, {
      env: config.secrets.webhookSecretEnv,
      capability: "tracking",
      hint: `Définissez ${config.secrets.webhookSecretEnv} dans l'environnement.`,
    })
  }
}

export function configPath(workdir: string): string | null {
  for (const candidate of CONFIG_FILES) {
    const target = path.join(workdir, candidate)
    if (fs.existsSync(target)) return target
  }
  return null
}

export async function loadProjectConfig(workdir: string): Promise<LogisticsConfigInput> {
  const file = configPath(workdir)
  if (file) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf-8"))
      if (!isPlainObject(parsed)) {
        throw new Error("La configuration doit être un objet JSON.")
      }
      if (parsed.configVersion !== undefined && parsed.configVersion !== CONFIG_VERSION) {
        throw new LogisticsError(LOGISTICS_ERRORS.CONTRACT_INCOMPATIBLE, {
          file: path.relative(workdir, file),
          configVersion: parsed.configVersion,
          supported: CONFIG_VERSION,
        })
      }
      const {configVersion: _version, ...input} = parsed
      return input as LogisticsConfigInput
    } catch (error: any) {
      if (error instanceof LogisticsError) throw error
      throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {
        file: path.relative(workdir, file),
        message: error?.message ?? String(error),
      })
    }
  }
  for (const candidate of ["raiton.config.ts", "raiton.config.js", "raiton.config.mjs"]) {
    const target = path.join(workdir, candidate)
    if (!fs.existsSync(target)) continue
    try {
      const module = await import(pathToFileURL(target).href)
      const value = module.default ?? module.config ?? {}
      const logistics = value.kitLogistics ?? value.logistics ?? {}
      return isPlainObject(logistics) ? logistics as LogisticsConfigInput : {}
    } catch (error: any) {
      throw new LogisticsError(LOGISTICS_ERRORS.CONFIG_INVALID, {
        file: candidate,
        message: error?.message ?? String(error),
      })
    }
  }
  return {}
}

export async function loadResolvedConfig(workdir: string): Promise<LogisticsConfig> {
  return resolveLogisticsConfig(await loadProjectConfig(workdir))
}

export function writeProjectConfig(workdir: string, config: LogisticsConfigInput): string {
  const target = path.join(workdir, CONFIG_FILE)
  const payload = {configVersion: CONFIG_VERSION, ...config}
  fs.writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, "utf-8")
  return target
}

export function capabilitySummary(
  config: LogisticsConfig,
): Array<{id: CapabilityId; enabled: boolean; implemented: boolean}> {
  return CAPABILITIES.map(id => ({
    id,
    enabled: config.capabilities.includes(id),
    implemented: IMPLEMENTED_CAPABILITIES.includes(id),
  }))
}

export function pendingMigrationList(
  config: Pick<LogisticsConfig, "persistence" | "capabilities">,
  workdir: string = process.cwd(),
): string[] {
  const orm = config.persistence.orm
  if (!orm) return []
  const manifestPath = path.join(workdir, config.persistence.manifest)
  if (!fs.existsSync(manifestPath)) return [`${orm}:initial`]
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"))
    if (Array.isArray(manifest.capabilities)) {
      const missing = config.capabilities.filter(capability => !manifest.capabilities.includes(capability))
      if (missing.length) return missing.map(capability => `${orm}:${capability}`)
    }
    return []
  } catch {
    return [`${orm}:manifest-invalid`]
  }
}
