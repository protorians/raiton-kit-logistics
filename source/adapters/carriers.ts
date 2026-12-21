import type {
  CarrierBookingResult,
  CarrierLabelData,
  CarrierProvider,
  CarrierProviderLabelRequest,
  ParcelDimensions,
  TrackingEventInput,
} from "../types.ts"
import {canonicalHash, digitsFromHash, hmacSha256, safeEqual, sha256} from "../services/support.ts"

export interface DeterministicLabelInput {
  carrierCode: string
  shipmentId: string
  service: string
  parcels: Array<{id: string; weightKg: number; dimensions: ParcelDimensions}>
}

/**
 * Deterministic test label and tracking number. No real carrier is contacted:
 * the same shipment content always produces the same label id, barcode,
 * tracking number and checksum.
 */
export function deterministicTestLabel(input: DeterministicLabelInput): CarrierLabelData {
  const hash = canonicalHash({
    carrierCode: input.carrierCode,
    shipmentId: input.shipmentId,
    service: input.service,
    parcels: input.parcels.map(parcel => ({
      id: parcel.id,
      weightKg: parcel.weightKg,
      dimensions: parcel.dimensions,
    })),
  })
  return {
    id: `LLAB-${hash.slice(0, 12).toUpperCase()}`,
    barcode: `RTN${digitsFromHash(hash, 12)}`,
    trackingNumber: `RT${hash.slice(0, 12).toUpperCase()}`,
    checksum: sha256(hash).slice(0, 16),
    carrierCode: input.carrierCode,
    format: "test_label",
  }
}

export function deterministicTrackingNumber(carrierCode: string, shipmentId: string, service: string): string {
  return deterministicTestLabel({
    carrierCode,
    shipmentId,
    service,
    parcels: [{id: shipmentId, weightKg: 1, dimensions: {lengthCm: 10, widthCm: 10, heightCm: 10}}],
  }).trackingNumber
}

export function carrierWebhookSignature(secret: string, payload: unknown): string {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload)
  return hmacSha256(secret, body)
}

export function verifyCarrierWebhookSignature(secret: string, payload: unknown, signature: string): boolean {
  if (!secret || !signature) return false
  return safeEqual(carrierWebhookSignature(secret, payload), signature)
}

/**
 * Deterministic fake carrier provider used in tests, demos and agent
 * evaluations. It implements labels, booking and optional pulled tracking.
 */
export class DeterministicCarrierProvider implements CarrierProvider {
  readonly code: string
  private readonly pulled = new Map<string, TrackingEventInput[]>()

  constructor(code = "fake") {
    this.code = code
  }

  setPulledEvents(trackingNumber: string, events: TrackingEventInput[]): this {
    this.pulled.set(trackingNumber, events)
    return this
  }

  createLabel(request: CarrierProviderLabelRequest): CarrierLabelData {
    return deterministicTestLabel({
      carrierCode: request.carrierCode || this.code,
      shipmentId: request.shipmentId,
      service: request.service,
      parcels: request.parcels,
    })
  }

  book(request: CarrierProviderLabelRequest): CarrierBookingResult {
    const label = this.createLabel(request)
    return {
      bookingId: `BK-${label.checksum.toUpperCase()}`,
      trackingNumber: label.trackingNumber,
      label,
      status: "booked",
    }
  }

  pullTracking(input: {carrierCode: string; trackingNumber: string}): TrackingEventInput[] {
    return this.pulled.get(input.trackingNumber) ?? []
  }
}
