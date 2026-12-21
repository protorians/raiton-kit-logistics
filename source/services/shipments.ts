import crypto from "node:crypto"
import type {KitLogisticsKernel} from "../kernel.ts"
import type {
  Address,
  LogisticsConfig,
  OperationContext,
  Parcel,
  ParcelInput,
  Shipment,
  ShipmentFilter,
  ShipmentInput,
  ShipmentOptions,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {maskAddress, normalizeCode, round2} from "./support.ts"
import {deterministicTestLabel} from "../adapters/carriers.ts"

export function validateAddress(input: unknown, field: string): Address {
  const invalid = (issue: string, extra: Record<string, unknown> = {}): never => {
    throw new LogisticsError(LOGISTICS_ERRORS.ADDRESS_INVALID, {field, issue, ...extra})
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("objet attendu")
  const candidate = input as Record<string, any>
  const line1 = String(candidate.line1 ?? "").trim()
  const city = String(candidate.city ?? "").trim()
  const postalCode = String(candidate.postalCode ?? "").trim()
  const country = String(candidate.country ?? "").trim().toUpperCase()
  if (line1.length < 2) invalid("line1 est requis", {minLength: 2})
  if (city.length < 2) invalid("city est requis", {minLength: 2})
  if (!postalCode) invalid("postalCode est requis")
  if (!/^[A-Z]{2}$/.test(country)) invalid("country doit être un code ISO à deux lettres", {country})
  const address: Address = {line1, city, postalCode, country}
  if (candidate.line2 !== undefined) address.line2 = String(candidate.line2).trim()
  if (candidate.contactName !== undefined) address.contactName = String(candidate.contactName).trim()
  if (candidate.phone !== undefined) address.phone = String(candidate.phone).trim()
  if (candidate.email !== undefined) {
    const email = String(candidate.email).trim()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("email invalide")
    address.email = email
  }
  for (const axis of ["lat", "lng"] as const) {
    if (candidate[axis] !== undefined) {
      const value = Number(candidate[axis])
      if (!Number.isFinite(value)) invalid(`${axis} doit être un nombre`)
      if (axis === "lat" && (value < -90 || value > 90)) invalid("lat hors bornes")
      if (axis === "lng" && (value < -180 || value > 180)) invalid("lng hors bornes")
      address[axis] = value
    }
  }
  return address
}

export function validateParcel(
  input: ParcelInput,
  index: number,
  config: LogisticsConfig,
): {reference?: string; description?: string; weightKg: number; dimensions: Parcel["dimensions"]; declaredValue?: number; currency?: string} {
  const field = `parcels[${index}]`
  const invalid = (issue: string, extra: Record<string, unknown> = {}): never => {
    throw new LogisticsError(LOGISTICS_ERRORS.PARCEL_INVALID, {field, issue, ...extra})
  }
  if (!input || typeof input !== "object") invalid("colis attendu")
  const weightKg = Number(input.weightKg)
  if (!Number.isFinite(weightKg) || weightKg <= 0) invalid("weightKg doit être strictement positif")
  if (weightKg > config.parcels.maxWeightKg) {
    invalid("poids maximal dépassé", {maxWeightKg: config.parcels.maxWeightKg, weightKg})
  }
  const dimensions = input.dimensions
  if (!dimensions || typeof dimensions !== "object") invalid("dimensions requises")
  const maxDims = config.parcels.maxDimensionsCm
  const normalized = {lengthCm: 0, widthCm: 0, heightCm: 0}
  for (const key of ["lengthCm", "widthCm", "heightCm"] as const) {
    const value = Number(dimensions[key])
    const max = maxDims[key]
    if (!Number.isFinite(value) || value <= 0) invalid(`${key} doit être strictement positif`)
    if (value > max) invalid(`${key} dépasse la dimension maximale`, {max, value})
    normalized[key] = value
  }
  let declaredValue: number | undefined
  if (input.declaredValue !== undefined) {
    declaredValue = Number(input.declaredValue)
    if (!Number.isFinite(declaredValue) || declaredValue < 0) invalid("declaredValue invalide")
  }
  return {
    ...(input.reference ? {reference: String(input.reference).trim()} : {}),
    ...(input.description ? {description: String(input.description).trim()} : {}),
    weightKg: round2(weightKg),
    dimensions: normalized,
    ...(declaredValue !== undefined ? {declaredValue} : {}),
    ...(input.currency ? {currency: String(input.currency).trim().toUpperCase()} : {}),
  }
}

function normalizeOptions(input: ShipmentOptions | undefined): ShipmentOptions {
  if (!input) return {}
  const options: ShipmentOptions = {}
  if (input.insurance !== undefined) options.insurance = Boolean(input.insurance)
  if (input.insuredValue !== undefined) {
    const value = Number(input.insuredValue)
    if (!Number.isFinite(value) || value < 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_INVALID, {field: "options.insuredValue"})
    }
    options.insuredValue = value
  }
  if (input.signatureRequired !== undefined) options.signatureRequired = Boolean(input.signatureRequired)
  if (input.fragile !== undefined) options.fragile = Boolean(input.fragile)
  if (input.saturdayDelivery !== undefined) options.saturdayDelivery = Boolean(input.saturdayDelivery)
  if (input.deliveryInstructions !== undefined) options.deliveryInstructions = String(input.deliveryInstructions).slice(0, 500)
  if (input.pickupAt !== undefined) options.pickupAt = String(input.pickupAt)
  return options
}

export function totalShipmentWeight(shipment: Pick<Shipment, "parcels">): number {
  return round2(shipment.parcels.reduce((total, parcel) => total + parcel.weightKg, 0))
}

/** Shipments, parcels, labels and statuses. */
export class ShipmentService {
  constructor(private readonly kernel: KitLogisticsKernel) {}

  private async requireOwn(id: string, tenant: string | null): Promise<Shipment> {
    const shipment = await this.kernel.adapter.shipments.findById(id)
    if (!shipment || (shipment.tenantId ?? null) !== tenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND, {shipmentId: id})
    }
    return shipment
  }

  async create(input: ShipmentInput, ctx: OperationContext = {}): Promise<Shipment> {
    this.kernel.assertCapability("shipments")
    const tenant = this.kernel.tenantOf(ctx)
    if (!input || typeof input !== "object") {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_INVALID, {field: "body"})
    }
    const sender = validateAddress(input.sender, "sender")
    const recipient = validateAddress(input.recipient, "recipient")
    if (!Array.isArray(input.parcels) || input.parcels.length === 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_INVALID, {field: "parcels", hint: "Au moins un colis est requis."})
    }
    if (input.parcels.length > this.kernel.config.quotas.maxParcelsPerShipment) {
      throw new LogisticsError(LOGISTICS_ERRORS.QUOTA_EXCEEDED, {
        dimension: "parcelsPerShipment",
        limit: this.kernel.config.quotas.maxParcelsPerShipment,
      })
    }
    const validatedParcels = input.parcels.map((parcel, index) => validateParcel(parcel, index, this.kernel.config))
    if (input.promisedDeliveryAt !== undefined && !Number.isFinite(Date.parse(input.promisedDeliveryAt))) {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_INVALID, {field: "promisedDeliveryAt"})
    }
    const carrierCode = normalizeCode(input.carrierCode ?? this.kernel.config.defaultCarrier, "carrierCode")
    const service = normalizeCode(input.service ?? this.kernel.config.defaultService, "service") || this.kernel.config.defaultService
    if (!carrierCode) {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_INVALID, {field: "carrierCode"})
    }
    if (this.kernel.config.capabilities.includes("carriers")) {
      await this.kernel.carriers.assertCarrierAvailable(carrierCode, "shipment.create", ctx)
    }
    const existing = await this.kernel.adapter.shipments.count({tenantId: tenant})
    if (existing >= this.kernel.config.quotas.maxShipmentsPerTenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.QUOTA_EXCEEDED, {
        dimension: "shipmentsPerTenant",
        limit: this.kernel.config.quotas.maxShipmentsPerTenant,
      })
    }
    const now = this.kernel.iso()
    const id = crypto.randomUUID()
    const parcels: Parcel[] = validatedParcels.map((parcel, index) => ({
      id: input.parcels[index].id ?? crypto.randomUUID(),
      shipmentId: id,
      ...parcel,
      status: "pending",
      label: null,
      createdAt: now,
      updatedAt: now,
      tenantId: tenant,
    }))
    const shipment = await this.kernel.adapter.shipments.create({
      id,
      tenantId: tenant,
      reference: input.reference ? String(input.reference).trim() : null,
      sender,
      recipient,
      parcels,
      carrierCode,
      service,
      options: normalizeOptions(input.options),
      status: "draft",
      trackingNumber: null,
      label: null,
      promisedDeliveryAt: input.promisedDeliveryAt ?? null,
      deliveredAt: null,
      cancelledAt: null,
      cancelReason: null,
      lastTrackingAt: null,
      ...(input.metadata ? {metadata: input.metadata} : {}),
      createdAt: now,
      updatedAt: now,
    })
    await this.kernel.emit("ShipmentCreated", {
      shipmentId: shipment.id,
      reference: shipment.reference,
      carrierCode: shipment.carrierCode,
      service: shipment.service,
      status: shipment.status,
      parcelCount: shipment.parcels.length,
      weightKg: totalShipmentWeight(shipment),
      sender: maskAddress(shipment.sender),
      recipient: maskAddress(shipment.recipient),
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("shipment", shipment.id, "shipment.create", "success", {...ctx, tenantId: tenant}, {
      carrierCode,
      service,
      parcelCount: parcels.length,
    })
    await this.kernel.indexSearch("shipments", shipment.id, {
      id: shipment.id,
      tenantId: tenant,
      status: shipment.status,
      carrierCode: shipment.carrierCode,
      service: shipment.service,
      reference: shipment.reference,
      trackingNumber: shipment.trackingNumber,
    }, tenant)
    await this.kernel.metric("logistics.shipments.created")
    if (input.createLabel) return this.generateLabel(shipment.id, ctx)
    return shipment
  }

  async generateLabel(id: string, ctx: OperationContext = {}): Promise<Shipment> {
    this.kernel.assertCapability("shipments")
    const tenant = this.kernel.tenantOf(ctx)
    const shipment = await this.requireOwn(id, tenant)
    if (shipment.status === "cancelled") {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_CANCELLED, {shipmentId: id})
    }
    if (shipment.label && shipment.trackingNumber) return shipment
    if (shipment.status !== "draft") {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_STATE, {
        shipmentId: id,
        status: shipment.status,
        hint: "Une étiquette ne peut être générée que sur une expédition en brouillon.",
      })
    }
    let labelData = deterministicTestLabel({
      carrierCode: shipment.carrierCode,
      shipmentId: shipment.id,
      service: shipment.service,
      parcels: shipment.parcels.map(parcel => ({id: parcel.id, weightKg: parcel.weightKg, dimensions: parcel.dimensions})),
    })
    if (this.kernel.config.capabilities.includes("carriers")) {
      const carrier = await this.kernel.carriers.assertCarrierAvailable(shipment.carrierCode, "shipment.label", ctx)
      const provider = this.kernel.carriers.providerFor(shipment.carrierCode)
      if (!provider) {
        await this.kernel.audit("shipment", shipment.id, "shipment.label", "failure", {...ctx, tenantId: tenant}, {
          carrierCode: carrier.code,
          reason: "provider_missing",
        })
        throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_PROVIDER_MISSING, {
          carrierCode: carrier.code,
          trace: ["shipment.label", carrier.code, "provider.missing"],
        })
      }
      const request = {
        carrierCode: carrier.code,
        shipmentId: shipment.id,
        service: shipment.service,
        parcels: shipment.parcels.map(parcel => ({id: parcel.id, weightKg: parcel.weightKg, dimensions: parcel.dimensions})),
        reference: shipment.reference,
        createdAt: this.kernel.iso(),
      }
      try {
        if (provider.book) {
          const booking = await provider.book(request)
          if (!booking || booking.status !== "booked" || !booking.label) {
            throw new Error("booking_refused")
          }
          labelData = booking.label
        } else if (provider.createLabel) {
          labelData = await provider.createLabel(request)
        }
      } catch (error: any) {
        await this.kernel.audit("shipment", shipment.id, "shipment.label", "failure", {...ctx, tenantId: tenant}, {
          carrierCode: carrier.code,
          reason: String(error?.code ?? error?.message ?? "provider_error"),
        })
        throw new LogisticsError(LOGISTICS_ERRORS.CARRIER_UNAVAILABLE, {
          carrierCode: carrier.code,
          trace: ["shipment.label", carrier.code, "provider.error"],
          cause: error?.message ?? String(error),
          hint: "Aucune étiquette fantôme n'a été créée; réessayez selon la politique de retry.",
        })
      }
    }
    const now = this.kernel.iso()
    const label = {
      id: labelData.id,
      barcode: labelData.barcode,
      trackingNumber: labelData.trackingNumber,
      checksum: labelData.checksum,
      carrierCode: shipment.carrierCode,
      service: shipment.service,
      format: "test_label" as const,
      createdAt: now,
    }
    const parcels = shipment.parcels.map(parcel => ({
      ...parcel,
      status: "label_created" as const,
      label: {
        id: label.id,
        barcode: label.barcode,
        trackingNumber: label.trackingNumber,
        checksum: label.checksum,
        carrierCode: label.carrierCode,
        format: "test_label" as const,
        createdAt: now,
      },
      updatedAt: now,
    }))
    const updated = await this.kernel.adapter.shipments.update(shipment.id, {
      status: "label_created",
      trackingNumber: label.trackingNumber,
      label,
      parcels,
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND, {shipmentId: id})
    await this.kernel.emit("ShipmentLabelCreated", {
      shipmentId: updated.id,
      trackingNumber: updated.trackingNumber,
      labelId: label.id,
      barcode: label.barcode,
      carrierCode: updated.carrierCode,
      service: updated.service,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("shipment", updated.id, "shipment.label", "success", {...ctx, tenantId: tenant}, {
      carrierCode: updated.carrierCode,
      labelId: label.id,
      trackingNumber: label.trackingNumber,
    })
    await this.kernel.indexSearch("shipments", updated.id, {
      id: updated.id,
      tenantId: tenant,
      status: updated.status,
      carrierCode: updated.carrierCode,
      service: updated.service,
      reference: updated.reference,
      trackingNumber: updated.trackingNumber,
    }, tenant)
    return updated
  }

  async get(id: string, ctx: OperationContext = {}): Promise<Shipment> {
    this.kernel.assertCapability("shipments")
    const tenant = this.kernel.tenantOf(ctx)
    return this.requireOwn(id, tenant)
  }

  async list(filter: ShipmentFilter = {}, ctx: OperationContext = {}): Promise<Shipment[]> {
    this.kernel.assertCapability("shipments")
    const tenant = this.kernel.tenantOf(ctx)
    const shipments = await this.kernel.adapter.shipments.findMany({tenantId: tenant})
    const search = filter.search?.toLowerCase()
    return shipments
      .filter(shipment => {
        if (filter.status && shipment.status !== filter.status) return false
        if (filter.carrierCode && shipment.carrierCode !== normalizeCode(filter.carrierCode)) return false
        if (filter.reference && shipment.reference !== filter.reference) return false
        if (search) {
          const haystack = `${shipment.id} ${shipment.reference ?? ""} ${shipment.trackingNumber ?? ""} ${shipment.carrierCode}`.toLowerCase()
          if (!haystack.includes(search)) return false
        }
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  }

  async cancel(id: string, reason: string | undefined, ctx: OperationContext = {}): Promise<Shipment> {
    this.kernel.assertCapability("shipments")
    const tenant = this.kernel.tenantOf(ctx)
    const shipment = await this.requireOwn(id, tenant)
    if (shipment.status === "cancelled") {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_CANCELLED, {shipmentId: id})
    }
    if (shipment.status === "delivered" || shipment.status === "returned") {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_STATE, {
        shipmentId: id,
        status: shipment.status,
        hint: "Une expédition livrée ou retournée ne peut pas être annulée.",
      })
    }
    const now = this.kernel.iso()
    const updated = await this.kernel.adapter.shipments.update(id, {
      status: "cancelled",
      cancelledAt: now,
      cancelReason: reason ? String(reason).trim() : null,
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND, {shipmentId: id})
    await this.kernel.emit("ShipmentCancelled", {
      shipmentId: updated.id,
      previousStatus: shipment.status,
      reason: updated.cancelReason,
      recipient: maskAddress(updated.recipient),
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("shipment", updated.id, "shipment.cancel", "success", {...ctx, tenantId: tenant}, {
      previousStatus: shipment.status,
      reason: updated.cancelReason,
    })
    await this.kernel.indexSearch("shipments", updated.id, {
      id: updated.id,
      tenantId: tenant,
      status: updated.status,
      carrierCode: updated.carrierCode,
      service: updated.service,
      reference: updated.reference,
      trackingNumber: updated.trackingNumber,
    }, tenant)
    await this.kernel.notify({
      type: "shipment.cancelled",
      tenantId: tenant,
      shipmentId: updated.id,
      trackingNumber: updated.trackingNumber,
      status: updated.status,
      payload: {reason: updated.cancelReason},
    })
    return updated
  }
}
