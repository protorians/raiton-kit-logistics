import crypto from "node:crypto"
import type {KitLogisticsKernel} from "../kernel.ts"
import type {
  OperationContext,
  Shipment,
  ShipmentStatus,
  TrackingEvent,
  TrackingEventInput,
  TrackingFilter,
  TrackingIngestResult,
  TrackingSource,
  TrackingStatus,
  TrackingTimeline,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {isIsoDate, normalizeCode, sanitizeSecrets} from "./support.ts"

const TRACKING_STATUSES: TrackingStatus[] = [
  "label_created",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "failed",
  "exception",
  "returned",
]

const SOURCES: TrackingSource[] = ["webhook", "import", "manual", "carrier"]

const STATUS_RANK: Record<ShipmentStatus, number> = {
  draft: 0,
  label_created: 1,
  in_transit: 2,
  failed: 2,
  out_for_delivery: 3,
  delivered: 4,
  returned: 4,
  cancelled: 5,
}

const KEY_NOTIFICATION_STATUSES = new Set<ShipmentStatus>([
  "in_transit",
  "out_for_delivery",
  "delivered",
  "failed",
  "returned",
])

export function mapTrackingStatus(status: TrackingStatus): ShipmentStatus {
  switch (status) {
    case "label_created":
      return "label_created"
    case "picked_up":
    case "in_transit":
      return "in_transit"
    case "out_for_delivery":
      return "out_for_delivery"
    case "delivered":
      return "delivered"
    case "failed":
    case "exception":
      return "failed"
    case "returned":
      return "returned"
  }
}

function validateTransition(current: ShipmentStatus, next: ShipmentStatus): void {
  if (current === "cancelled") {
    throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_CANCELLED, {status: current, next})
  }
  if (current === "delivered" && next !== "delivered") {
    throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_OUT_OF_SEQUENCE, {
      reason: "invalid_transition",
      currentStatus: current,
      nextStatus: next,
    })
  }
  if (current === "returned" && next !== "returned") {
    throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_OUT_OF_SEQUENCE, {
      reason: "invalid_transition",
      currentStatus: current,
      nextStatus: next,
    })
  }
  if (current === "failed") return
  if (STATUS_RANK[next] < STATUS_RANK[current]) {
    throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_OUT_OF_SEQUENCE, {
      reason: "invalid_transition",
      currentStatus: current,
      nextStatus: next,
    })
  }
}

function sortTimeline(events: TrackingEvent[]): TrackingEvent[] {
  return events.sort((left, right) =>
    left.occurredAt.localeCompare(right.occurredAt)
    || left.sequence - right.sequence
    || left.createdAt.localeCompare(right.createdAt)
    || left.id.localeCompare(right.id),
  )
}

/** Ingestion idempotente des événements de suivi et timeline par expédition. */
export class TrackingService {
  constructor(private readonly kernel: KitLogisticsKernel) {}

  private async findShipment(input: TrackingEventInput, tenant: string | null): Promise<Shipment> {
    if (input.shipmentId) {
      const shipment = await this.kernel.adapter.shipments.findById(input.shipmentId)
      if (!shipment || (shipment.tenantId ?? null) !== tenant) {
        throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_UNKNOWN_SHIPMENT, {shipmentId: input.shipmentId})
      }
      return shipment
    }
    const trackingNumber = String(input.trackingNumber ?? "").trim().toUpperCase()
    if (!trackingNumber) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {
        field: "trackingNumber",
        hint: "Fournissez shipmentId ou trackingNumber.",
      })
    }
    const shipments = await this.kernel.adapter.shipments.findMany({tenantId: tenant})
    const shipment = shipments.find(item => String(item.trackingNumber ?? "").toUpperCase() === trackingNumber)
    if (!shipment) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_UNKNOWN_SHIPMENT, {trackingNumber})
    }
    return shipment
  }

  async ingest(input: TrackingEventInput, ctx: OperationContext = {}): Promise<TrackingIngestResult> {
    this.kernel.assertCapability("tracking")
    const tenant = this.kernel.tenantOf(ctx)
    if (!input || typeof input !== "object") {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "body"})
    }
    const status = String(input.status ?? "").trim() as TrackingStatus
    if (!TRACKING_STATUSES.includes(status)) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {
        field: "status",
        value: input.status,
        allowed: TRACKING_STATUSES,
      })
    }
    const source = (input.source ?? "manual") as TrackingSource
    if (!SOURCES.includes(source)) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "source", value: input.source, allowed: SOURCES})
    }
    const shipment = await this.findShipment(input, tenant)
    if (!shipment.trackingNumber) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {
        field: "trackingNumber",
        hint: "L'expédition n'a pas encore d'étiquette ni de numéro de suivi.",
      })
    }
    if (input.carrierCode && normalizeCode(input.carrierCode) !== shipment.carrierCode) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {
        field: "carrierCode",
        expected: shipment.carrierCode,
        received: normalizeCode(input.carrierCode),
      })
    }
    const occurredAt = input.occurredAt ?? this.kernel.iso()
    if (!isIsoDate(occurredAt)) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "occurredAt", value: input.occurredAt})
    }
    const location = input.location
    if (location) {
      if (location.lat !== undefined && (!Number.isFinite(location.lat) || location.lat < -90 || location.lat > 90)) {
        throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "location.lat", value: location.lat})
      }
      if (location.lng !== undefined && (!Number.isFinite(location.lng) || location.lng < -180 || location.lng > 180)) {
        throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "location.lng", value: location.lng})
      }
    }
    if (input.sequence !== undefined && (!Number.isInteger(input.sequence) || input.sequence < 0)) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "sequence", value: input.sequence})
    }

    const existing = await this.kernel.adapter.tracking.findMany({shipmentId: shipment.id})
    const externalEventId = String(input.externalEventId ?? input.eventId ?? "").trim()
    const duplicate = existing.find(event =>
      (externalEventId && event.externalEventId === externalEventId)
      || (input.sequence !== undefined && event.sequence === input.sequence),
    )
    if (duplicate) {
      await this.kernel.audit("tracking", duplicate.id, "tracking.ingest", "allow", {...ctx, tenantId: tenant}, {
        shipmentId: shipment.id,
        duplicate: true,
        sequence: duplicate.sequence,
      })
      return {
        event: duplicate,
        duplicate: true,
        created: false,
        shipment,
        statusChanged: false,
        previousStatus: shipment.status,
      }
    }

    const maxSequence = existing.reduce((max, event) => Math.max(max, event.sequence), 0)
    const sequence = input.sequence ?? maxSequence + 1
    if (input.sequence !== undefined && existing.length > 0 && sequence <= maxSequence) {
      await this.kernel.audit("tracking", shipment.id, "tracking.ingest", "deny", {...ctx, tenantId: tenant}, {
        reason: "out_of_sequence",
        sequence,
        maxSequence,
      })
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_OUT_OF_SEQUENCE, {
        shipmentId: shipment.id,
        sequence,
        maxSequence,
        reason: "sequence",
      })
    }
    if (existing.length >= this.kernel.config.quotas.maxTrackingEventsPerShipment) {
      throw new LogisticsError(LOGISTICS_ERRORS.QUOTA_EXCEEDED, {
        dimension: "trackingEventsPerShipment",
        limit: this.kernel.config.quotas.maxTrackingEventsPerShipment,
      })
    }

    const nextStatus = mapTrackingStatus(status)
    try {
      validateTransition(shipment.status, nextStatus)
    } catch (error) {
      if (error instanceof LogisticsError) {
        await this.kernel.audit("tracking", shipment.id, "tracking.ingest", "deny", {...ctx, tenantId: tenant}, {
          reason: "invalid_transition",
          currentStatus: shipment.status,
          nextStatus,
        })
      }
      throw error
    }

    const now = this.kernel.iso()
    const event = await this.kernel.adapter.tracking.create({
      id: crypto.randomUUID(),
      tenantId: tenant,
      carrierCode: shipment.carrierCode,
      trackingNumber: shipment.trackingNumber,
      shipmentId: shipment.id,
      externalEventId: externalEventId || `${shipment.carrierCode}:${shipment.trackingNumber}:${sequence}`,
      sequence,
      status,
      description: input.description ? String(input.description) : null,
      location: location ?? null,
      occurredAt: new Date(Date.parse(occurredAt)).toISOString(),
      receivedAt: now,
      source,
      proof: input.proof ? sanitizeSecrets(input.proof) : undefined,
      createdAt: now,
      updatedAt: now,
    })

    const previousStatus = shipment.status
    const statusChanged = previousStatus !== nextStatus
    let updatedShipment = shipment
    if (statusChanged) {
      const parcelStatus = nextStatus === "in_transit" || nextStatus === "out_for_delivery"
        ? "in_transit"
        : nextStatus === "label_created"
          ? "label_created"
          : nextStatus === "delivered"
            ? "delivered"
            : nextStatus === "failed"
              ? "failed"
              : nextStatus === "returned"
                ? "returned"
                : "pending"
      const parcels = shipment.parcels.map(parcel => ({...parcel, status: parcelStatus as any, updatedAt: now}))
      updatedShipment = await this.kernel.adapter.shipments.update(shipment.id, {
        status: nextStatus,
        deliveredAt: nextStatus === "delivered" ? event.occurredAt : shipment.deliveredAt ?? null,
        lastTrackingAt: event.occurredAt,
        parcels,
        updatedAt: now,
      }) ?? shipment
    } else {
      updatedShipment = await this.kernel.adapter.shipments.update(shipment.id, {
        lastTrackingAt: event.occurredAt,
        updatedAt: now,
      }) ?? shipment
    }

    await this.kernel.emit("TrackingEventIngested", {
      trackingEventId: event.id,
      externalEventId: event.externalEventId,
      shipmentId: event.shipmentId,
      trackingNumber: event.trackingNumber,
      carrierCode: event.carrierCode,
      status: event.status,
      sequence: event.sequence,
      occurredAt: event.occurredAt,
      source: event.source,
    }, {...ctx, tenantId: tenant})
    if (statusChanged) {
      await this.kernel.emit("TrackingStatusChanged", {
        shipmentId: updatedShipment.id,
        trackingNumber: updatedShipment.trackingNumber,
        carrierCode: updatedShipment.carrierCode,
        previousStatus,
        status: updatedShipment.status,
        trackingEventId: event.id,
        occurredAt: event.occurredAt,
      }, {...ctx, tenantId: tenant})
    }
    await this.kernel.audit("tracking", event.id, "tracking.ingest", "success", {...ctx, tenantId: tenant}, {
      shipmentId: shipment.id,
      sequence: event.sequence,
      status: event.status,
      statusChanged,
    })
    await this.kernel.realtime(`logistics.tracking.${shipment.id}`, {
      type: "tracking.event",
      shipmentId: shipment.id,
      trackingNumber: shipment.trackingNumber,
      status: event.status,
      shipmentStatus: updatedShipment.status,
      occurredAt: event.occurredAt,
      sequence: event.sequence,
      tenantId: tenant,
    })
    if (statusChanged && KEY_NOTIFICATION_STATUSES.has(nextStatus)) {
      await this.kernel.notify({
        type: "tracking.status.changed",
        tenantId: tenant,
        shipmentId: shipment.id,
        trackingNumber: shipment.trackingNumber,
        status: updatedShipment.status,
        payload: {
          previousStatus,
          eventId: event.id,
          occurredAt: event.occurredAt,
        },
      })
    }
    await this.kernel.indexSearch("shipments", updatedShipment.id, {
      id: updatedShipment.id,
      tenantId: tenant,
      status: updatedShipment.status,
      carrierCode: updatedShipment.carrierCode,
      service: updatedShipment.service,
      reference: updatedShipment.reference,
      trackingNumber: updatedShipment.trackingNumber,
    }, tenant)
    await this.kernel.metric("logistics.tracking.ingested")
    if (this.kernel.config.capabilities.includes("eta")) {
      await this.kernel.eta.update({shipmentId: updatedShipment.id}, ctx)
    }
    return {
      event,
      duplicate: false,
      created: true,
      shipment: updatedShipment,
      statusChanged,
      previousStatus,
    }
  }

  async ingestMany(inputs: TrackingEventInput[], ctx: OperationContext = {}): Promise<TrackingIngestResult[]> {
    this.kernel.assertCapability("tracking")
    if (!Array.isArray(inputs)) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "events"})
    }
    const results: TrackingIngestResult[] = []
    for (const input of inputs) {
      results.push(await this.ingest(input, ctx))
    }
    return results
  }

  async ingestWebhook(
    carrierCode: string,
    payload: unknown,
    ctx: OperationContext = {},
    signature?: string,
  ): Promise<TrackingIngestResult[]> {
    this.kernel.assertCapability("tracking")
    const code = normalizeCode(carrierCode, "carrierCode")
    if (!code) throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "carrierCode"})
    if (this.kernel.config.capabilities.includes("carriers")) {
      const carrier = await this.kernel.adapter.carriers.findOne({code})
      if (carrier?.webhookSecretHash) {
        if (!signature) {
          throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {
            field: "signature",
            reason: "signature_required",
          })
        }
        const valid = await this.kernel.carriers.verifyWebhook(code, {payload, signature}, ctx)
        if (!valid) {
          await this.kernel.audit("tracking", code, "tracking.webhook", "deny", ctx, {reason: "invalid_signature"})
          throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {
            field: "signature",
            reason: "invalid_signature",
          })
        }
      }
    }
    let rawEvents: any[]
    if (Array.isArray(payload)) {
      rawEvents = payload
    } else if (payload && typeof payload === "object" && Array.isArray((payload as any).events)) {
      rawEvents = (payload as any).events
    } else if (payload && typeof payload === "object") {
      rawEvents = [payload]
    } else {
      rawEvents = []
    }
    if (rawEvents.length === 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_EVENT_INVALID, {field: "payload", hint: "Aucun événement fourni."})
    }
    const inputs: TrackingEventInput[] = rawEvents.map(item => ({
      ...item,
      carrierCode: item?.carrierCode ?? code,
      source: item?.source ?? "webhook",
    }))
    return this.ingestMany(inputs, ctx)
  }

  private async resolveShipment(identifier: string, tenant: string | null): Promise<Shipment> {
    const value = String(identifier ?? "").trim()
    const byId = await this.kernel.adapter.shipments.findById(value)
    if (byId) {
      if ((byId.tenantId ?? null) !== tenant) throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND, {shipmentId: value})
      return byId
    }
    const upper = value.toUpperCase()
    const shipments = await this.kernel.adapter.shipments.findMany({tenantId: tenant})
    const byTracking = shipments.find(item => String(item.trackingNumber ?? "").toUpperCase() === upper)
    if (!byTracking) throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_UNKNOWN_SHIPMENT, {trackingNumber: value})
    return byTracking
  }

  async timeline(identifier: string, ctx: OperationContext = {}): Promise<TrackingTimeline> {
    this.kernel.assertCapability("tracking")
    const tenant = this.kernel.tenantOf(ctx)
    const shipment = await this.resolveShipment(identifier, tenant)
    const events = await this.kernel.adapter.tracking.findMany({shipmentId: shipment.id, tenantId: tenant})
    return {
      shipmentId: shipment.id,
      trackingNumber: shipment.trackingNumber ?? "",
      carrierCode: shipment.carrierCode,
      status: shipment.status,
      events: sortTimeline(events),
    }
  }

  async get(eventId: string, ctx: OperationContext = {}): Promise<TrackingEvent> {
    this.kernel.assertCapability("tracking")
    const tenant = this.kernel.tenantOf(ctx)
    const event = await this.kernel.adapter.tracking.findById(eventId)
    if (!event || (event.tenantId ?? null) !== tenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.TRACKING_NOT_FOUND, {eventId})
    }
    return event
  }

  async list(filter: TrackingFilter = {}, ctx: OperationContext = {}): Promise<TrackingEvent[]> {
    this.kernel.assertCapability("tracking")
    const tenant = this.kernel.tenantOf(ctx)
    const events = await this.kernel.adapter.tracking.findMany({tenantId: tenant})
    return sortTimeline(events.filter(event => {
      if (filter.shipmentId && event.shipmentId !== filter.shipmentId) return false
      if (filter.trackingNumber && event.trackingNumber !== filter.trackingNumber) return false
      if (filter.carrierCode && event.carrierCode !== normalizeCode(filter.carrierCode)) return false
      if (filter.status && event.status !== filter.status) return false
      return true
    }))
  }
}
