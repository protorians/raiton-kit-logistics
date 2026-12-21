import type {KitLogisticsKernel} from "../kernel.ts"
import type {
  Carrier,
  CarrierCapability,
  CarrierInput,
  CarrierProvider,
  CarrierServiceDefinition,
  OperationContext,
  TariffInput,
  TariffResult,
  TariffRule,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {DeterministicCarrierProvider, verifyCarrierWebhookSignature} from "../adapters/carriers.ts"
import {maskSecret, normalizeCode, round2, sha256} from "./support.ts"

const CARRIER_CAPABILITIES: CarrierCapability[] = ["label", "booking", "tracking", "webhook", "pod"]

function validateServices(input: CarrierServiceDefinition[]): CarrierServiceDefinition[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: "services", hint: "Au moins un service est requis."})
  }
  const seen = new Set<string>()
  return input.map((service, index) => {
    const field = `services[${index}]`
    const code = normalizeCode(service?.code, `${field}.code`)
    if (!code || !/^[a-z0-9][a-z0-9-]*$/.test(code)) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.code`, value: service?.code})
    }
    if (seen.has(code)) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.code`, value: code, hint: "Service dupliqué."})
    }
    seen.add(code)
    const name = String(service?.name ?? code).trim()
    if (!name) throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.name`})
    const maxWeightKg = Number(service?.maxWeightKg)
    if (!Number.isFinite(maxWeightKg) || maxWeightKg <= 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.maxWeightKg`, value: service?.maxWeightKg})
    }
    const transitDays = Number(service?.transitDays ?? 1)
    if (!Number.isInteger(transitDays) || transitDays < 1) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.transitDays`, value: service?.transitDays})
    }
    const normalized: CarrierServiceDefinition = {code, name, maxWeightKg, transitDays}
    if (service?.maxDimensionsCm) normalized.maxDimensionsCm = {...service.maxDimensionsCm}
    return normalized
  })
}

function validateCapabilities(input: CarrierCapability[] | undefined): CarrierCapability[] {
  if (input === undefined) return ["label", "booking", "tracking"]
  if (!Array.isArray(input)) {
    throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: "capabilities"})
  }
  const seen = new Set<CarrierCapability>()
  for (const capability of input) {
    if (!CARRIER_CAPABILITIES.includes(capability as CarrierCapability)) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {
        field: "capabilities",
        value: capability,
        allowed: CARRIER_CAPABILITIES,
      })
    }
    seen.add(capability as CarrierCapability)
  }
  return [...seen]
}

function validateTariffs(input: TariffRule[] | undefined): TariffRule[] {
  if (input === undefined) return []
  if (!Array.isArray(input)) {
    throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: "tariffs"})
  }
  return input.map((rule, index) => {
    const field = `tariffs[${index}]`
    const basePrice = Number(rule?.basePrice)
    const perKg = Number(rule?.perKg)
    if (!Number.isFinite(basePrice) || basePrice < 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.basePrice`, value: rule?.basePrice})
    }
    if (!Number.isFinite(perKg) || perKg < 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.perKg`, value: rule?.perKg})
    }
    const normalized: TariffRule = {
      basePrice,
      perKg,
      currency: String(rule?.currency ?? "EUR").trim().toUpperCase() || "EUR",
    }
    if (rule?.service !== undefined) normalized.service = normalizeCode(rule.service, `${field}.service`)
    if (rule?.perKm !== undefined) {
      const perKm = Number(rule.perKm)
      if (!Number.isFinite(perKm) || perKm < 0) {
        throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: `${field}.perKm`, value: rule.perKm})
      }
      normalized.perKm = perKm
    }
    if (rule?.zone !== undefined) normalized.zone = String(rule.zone)
    return normalized
  })
}

/** Carriers, contracts, tariffs and deterministic label/tracking providers. */
export class CarrierService {
  private readonly providers = new Map<string, CarrierProvider>()

  constructor(private readonly kernel: KitLogisticsKernel) {}

  registerProvider(code: string, provider: CarrierProvider): this {
    this.providers.set(normalizeCode(code), provider)
    return this
  }

  providerFor(code: string): CarrierProvider {
    const normalized = normalizeCode(code, "carrierCode")
    const registered = this.providers.get(normalized)
    if (registered) return registered
    const fallback = new DeterministicCarrierProvider(normalized)
    this.providers.set(normalized, fallback)
    return fallback
  }

  private async ensureRegistered(input: CarrierInput, ctx: OperationContext, emitEvent: boolean): Promise<Carrier> {
    const code = normalizeCode(input.code, "code")
    if (!code || !/^[a-z0-9][a-z0-9-]*$/.test(code)) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: "code", value: input.code})
    }
    const name = String(input.name ?? "").trim()
    if (!name) throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_INVALID, {field: "name"})
    const services = validateServices(input.services)
    const capabilities = validateCapabilities(input.capabilities)
    const tariffs = validateTariffs(input.tariffs)
    const existing = await this.kernel.adapter.carriers.findOne({code})
    if (existing) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_CONFLICT, {carrierCode: code})
    }
    const now = this.kernel.iso()
    const webhookSecret = input.webhookSecret ? String(input.webhookSecret) : ""
    const carrier: Carrier = await this.kernel.adapter.carriers.create({
      id: code,
      tenantId: null,
      code,
      name,
      status: "active",
      services,
      capabilities,
      tariffs,
      webhookSecretMasked: webhookSecret ? maskSecret(webhookSecret) : null,
      webhookSecretHash: webhookSecret ? sha256(webhookSecret) : null,
      disabledAt: null,
      disabledReason: null,
      ...(input.metadata ? {metadata: input.metadata} : {}),
      createdAt: now,
      updatedAt: now,
    })
    if (emitEvent) {
      await this.kernel.emit("CarrierRegistered", {
        carrierCode: carrier.code,
        name: carrier.name,
        services: carrier.services.map(service => service.code),
        capabilities: carrier.capabilities,
        webhookSecretMasked: carrier.webhookSecretMasked ?? null,
      }, ctx)
    }
    await this.kernel.audit("carrier", carrier.code, "carrier.register", "success", ctx, {
      carrierCode: carrier.code,
      services: carrier.services.map(service => service.code),
      capabilities: carrier.capabilities,
    })
    return carrier
  }

  async ensureDefaultCarrier(): Promise<Carrier | null> {
    if (!this.kernel.config.capabilities.includes("carriers")) return null
    const code = normalizeCode(this.kernel.config.defaultCarrier, "defaultCarrier")
    const existing = await this.kernel.adapter.carriers.findOne({code})
    if (existing) return existing
    const service = normalizeCode(this.kernel.config.defaultService, "defaultService") || "standard"
    const {maxWeightKg, maxDimensionsCm} = this.kernel.config.parcels
    return this.ensureRegistered({
      code,
      name: "Transporteur de test déterministe",
      services: [
        {code: service, name: "Standard", maxWeightKg, maxDimensionsCm, transitDays: 2},
        {code: "express", name: "Express", maxWeightKg, maxDimensionsCm, transitDays: 1},
      ],
      capabilities: ["label", "booking", "tracking", "webhook"],
      tariffs: [
        {service, basePrice: 4.9, perKg: 0.75, perKm: 0.0012, currency: "EUR"},
        {service: "express", basePrice: 9.9, perKg: 1.2, currency: "EUR"},
      ],
    }, {actorId: "system", correlationId: "bootstrap"}, false)
  }

  async register(input: CarrierInput, ctx: OperationContext = {}): Promise<Carrier> {
    this.kernel.assertCapability("carriers")
    return this.ensureRegistered(input, ctx, true)
  }

  async list(ctx: OperationContext = {}): Promise<Carrier[]> {
    this.kernel.assertCapability("carriers")
    void ctx
    const carriers = await this.kernel.adapter.carriers.findMany()
    return carriers.sort((left, right) => left.code.localeCompare(right.code))
  }

  async get(code: string, ctx: OperationContext = {}): Promise<Carrier> {
    this.kernel.assertCapability("carriers")
    void ctx
    const carrier = await this.kernel.adapter.carriers.findOne({code: normalizeCode(code, "carrierCode")})
    if (!carrier) throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_NOT_FOUND, {carrierCode: code})
    return carrier
  }

  async disable(code: string, reason: string | undefined, ctx: OperationContext = {}): Promise<Carrier> {
    this.kernel.assertCapability("carriers")
    const carrier = await this.get(code, ctx)
    if (carrier.status === "disabled") return carrier
    const now = this.kernel.iso()
    const updated = await this.kernel.adapter.carriers.update(carrier.id, {
      status: "disabled",
      disabledAt: now,
      disabledReason: reason ? String(reason).trim() : null,
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_NOT_FOUND, {carrierCode: code})
    await this.kernel.emit("CarrierDisabled", {
      carrierCode: updated.code,
      reason: updated.disabledReason,
      disabledAt: updated.disabledAt,
    }, ctx)
    await this.kernel.audit("carrier", updated.code, "carrier.disable", "success", ctx, {
      carrierCode: updated.code,
      reason: updated.disabledReason,
    })
    return updated
  }

  /**
   * Refuse a shipment or job when the carrier is missing or disabled, writing a
   * deny audit entry and a deterministic trace in the error details.
   */
  async assertCarrierAvailable(code: string, action: string, ctx: OperationContext = {}): Promise<Carrier> {
    const normalized = normalizeCode(code, "carrierCode")
    const carrier = await this.kernel.adapter.carriers.findOne({code: normalized})
    if (!carrier) {
      const trace = [action, normalized, "carrier.not_found"]
      await this.kernel.audit("carrier", normalized, action, "deny", ctx, {carrierCode: normalized, trace})
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_NOT_FOUND, {carrierCode: normalized, action, trace})
    }
    if (carrier.status !== "active") {
      const trace = [action, normalized, "carrier.disabled"]
      await this.kernel.audit("carrier", normalized, action, "deny", ctx, {
        carrierCode: normalized,
        reason: carrier.disabledReason ?? null,
        trace,
      })
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_DISABLED, {
        carrierCode: normalized,
        action,
        reason: carrier.disabledReason ?? null,
        trace,
        hint: "Réactivez le transporteur ou sélectionnez un transporteur actif.",
      })
    }
    return carrier
  }

  async calculateTariff(code: string, input: TariffInput, ctx: OperationContext = {}): Promise<TariffResult> {
    this.kernel.assertCapability("carriers")
    const carrier = await this.assertCarrierAvailable(code, "carrier.tariff", ctx)
    const weightKg = Number(input?.weightKg)
    if (!Number.isFinite(weightKg) || weightKg <= 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "weightKg", value: input?.weightKg})
    }
    const requestedService = input.service ? normalizeCode(input.service, "service") : undefined
    const service = requestedService
      ? carrier.services.find(item => item.code === requestedService)
      : carrier.services[0]
    if (!service) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_SERVICE_UNAVAILABLE, {
        carrierCode: carrier.code,
        service: requestedService ?? null,
      })
    }
    if (weightKg > service.maxWeightKg) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_SERVICE_UNAVAILABLE, {
        carrierCode: carrier.code,
        service: service.code,
        maxWeightKg: service.maxWeightKg,
        weightKg,
      })
    }
    const rule = carrier.tariffs.find(item => !item.service || item.service === service.code)
    if (!rule) {
      throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_SERVICE_UNAVAILABLE, {
        carrierCode: carrier.code,
        service: service.code,
        hint: "Aucun tarif déclaré pour ce service.",
      })
    }
    const distanceKm = Number(input.distanceKm ?? 0)
    if (!Number.isFinite(distanceKm) || distanceKm < 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "distanceKm", value: input.distanceKm})
    }
    const basePrice = rule.basePrice
    const weightCharge = round2(rule.perKg * weightKg)
    const distanceCharge = round2((rule.perKm ?? 0) * distanceKm)
    const amount = round2(basePrice + weightCharge + distanceCharge)
    return {
      carrierCode: carrier.code,
      service: service.code,
      currency: rule.currency,
      amount,
      breakdown: {basePrice, weightCharge, distanceCharge},
      rule: {...rule},
    }
  }

  async verifyWebhook(
    code: string,
    input: {payload: unknown; signature: string; secret?: string},
    ctx: OperationContext = {},
  ): Promise<boolean> {
    this.kernel.assertCapability("carriers")
    const carrier = await this.get(code, ctx)
    const secret = input.secret ?? this.kernel.envValue(this.kernel.config.secrets.webhookSecretEnv)
    if (!secret) {
      throw new LogisticsError(LOGISTICS_ERRORS.SECRET_MISSING, {env: this.kernel.config.secrets.webhookSecretEnv})
    }
    if (carrier.webhookSecretHash && sha256(secret) !== carrier.webhookSecretHash) return false
    return verifyCarrierWebhookSignature(secret, input.payload, input.signature)
  }
}
