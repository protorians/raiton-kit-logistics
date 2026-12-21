import {defineEvent, t} from "raiton/contracts"

const envelope = {
  eventId: t.string(),
  occurredAt: t.string(),
  tenantId: t.optional(t.string()),
  actorId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

export const LogisticsInstallationCompleted = defineEvent({
  name: "logistics.installation.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    mode: t.string(),
    capabilities: t.array(t.string()),
    adapter: t.string(),
    defaultCarrier: t.string(),
  }),
})

export const LogisticsStarted = defineEvent({
  name: "logistics.started",
  version: 1,
  payload: t.object({
    ...envelope,
    capabilities: t.array(t.string()),
    adapter: t.string(),
    defaultCarrier: t.string(),
  }),
})

export const ShipmentCreated = defineEvent({
  name: "logistics.shipment.created",
  version: 1,
  payload: t.object({
    ...envelope,
    shipmentId: t.string(),
    reference: t.optional(t.any()),
    carrierCode: t.string(),
    service: t.string(),
    status: t.string(),
    parcelCount: t.number(),
    weightKg: t.number(),
    sender: t.optional(t.any()),
    recipient: t.optional(t.any()),
  }),
})

export const ShipmentLabelCreated = defineEvent({
  name: "logistics.shipment.label.created",
  version: 1,
  payload: t.object({
    ...envelope,
    shipmentId: t.string(),
    trackingNumber: t.string(),
    labelId: t.string(),
    barcode: t.string(),
    carrierCode: t.string(),
    service: t.string(),
  }),
})

export const ShipmentCancelled = defineEvent({
  name: "logistics.shipment.cancelled",
  version: 1,
  payload: t.object({
    ...envelope,
    shipmentId: t.string(),
    previousStatus: t.string(),
    reason: t.optional(t.any()),
    recipient: t.optional(t.any()),
  }),
})

export const CarrierRegistered = defineEvent({
  name: "logistics.carrier.registered",
  version: 1,
  payload: t.object({
    ...envelope,
    carrierCode: t.string(),
    name: t.string(),
    services: t.array(t.string()),
    capabilities: t.array(t.string()),
    webhookSecretMasked: t.optional(t.any()),
  }),
})

export const CarrierDisabled = defineEvent({
  name: "logistics.carrier.disabled",
  version: 1,
  payload: t.object({
    ...envelope,
    carrierCode: t.string(),
    reason: t.optional(t.any()),
    disabledAt: t.optional(t.any()),
  }),
})

export const TrackingEventIngested = defineEvent({
  name: "logistics.tracking.event.ingested",
  version: 1,
  payload: t.object({
    ...envelope,
    trackingEventId: t.string(),
    externalEventId: t.string(),
    shipmentId: t.string(),
    trackingNumber: t.string(),
    carrierCode: t.string(),
    status: t.string(),
    sequence: t.number(),
    occurredAt: t.string(),
    source: t.string(),
  }),
})

export const TrackingStatusChanged = defineEvent({
  name: "logistics.tracking.status.changed",
  version: 1,
  payload: t.object({
    ...envelope,
    shipmentId: t.string(),
    trackingNumber: t.optional(t.any()),
    carrierCode: t.string(),
    previousStatus: t.string(),
    status: t.string(),
    trackingEventId: t.string(),
    occurredAt: t.string(),
  }),
})

export const RouteCreated = defineEvent({
  name: "logistics.route.created",
  version: 1,
  payload: t.object({
    ...envelope,
    routeId: t.string(),
    code: t.string(),
    stopCount: t.number(),
    status: t.string(),
    driverId: t.optional(t.any()),
  }),
})

export const RouteStarted = defineEvent({
  name: "logistics.route.started",
  version: 1,
  payload: t.object({
    ...envelope,
    routeId: t.string(),
    code: t.string(),
    startedAt: t.optional(t.any()),
    stopCount: t.number(),
    driverId: t.optional(t.any()),
  }),
})

export const RouteCompleted = defineEvent({
  name: "logistics.route.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    routeId: t.string(),
    code: t.string(),
    completedAt: t.optional(t.any()),
    stopCount: t.number(),
    deliveredStops: t.number(),
    failedStops: t.number(),
  }),
})

export const RouteStopException = defineEvent({
  name: "logistics.route.stop.exception",
  version: 1,
  payload: t.object({
    ...envelope,
    routeId: t.string(),
    stopId: t.string(),
    shipmentId: t.optional(t.any()),
    code: t.string(),
    reason: t.string(),
  }),
})

export const WarehouseMovementRecorded = defineEvent({
  name: "logistics.warehouse.movement.recorded",
  version: 1,
  payload: t.object({
    ...envelope,
    movementId: t.string(),
    warehouseId: t.string(),
    type: t.string(),
    sku: t.string(),
    quantity: t.number(),
    fromLocationId: t.optional(t.any()),
    toLocationId: t.optional(t.any()),
    shipmentId: t.optional(t.any()),
  }),
})

export const PodCaptured = defineEvent({
  name: "logistics.pod.captured",
  version: 1,
  payload: t.object({
    ...envelope,
    podId: t.string(),
    shipmentId: t.string(),
    stopId: t.optional(t.any()),
    signer: t.string(),
    timestamp: t.string(),
    hasPhoto: t.boolean(),
    hash: t.string(),
    recipientName: t.optional(t.any()),
  }),
})

export const PodDisputed = defineEvent({
  name: "logistics.pod.disputed",
  version: 1,
  payload: t.object({
    ...envelope,
    podId: t.string(),
    shipmentId: t.string(),
    disputeId: t.string(),
    reason: t.string(),
    actorId: t.optional(t.any()),
    status: t.string(),
  }),
})

export const PodVerified = defineEvent({
  name: "logistics.pod.verified",
  version: 1,
  payload: t.object({
    ...envelope,
    podId: t.string(),
    shipmentId: t.string(),
    valid: t.boolean(),
    tampered: t.boolean(),
    hashValid: t.boolean(),
    signatureValid: t.boolean(),
    signer: t.string(),
    reason: t.optional(t.any()),
  }),
})

export const EtaUpdated = defineEvent({
  name: "logistics.eta.updated",
  version: 1,
  payload: t.object({
    ...envelope,
    etaId: t.string(),
    shipmentId: t.string(),
    trackingNumber: t.optional(t.any()),
    status: t.string(),
    estimatedAt: t.optional(t.any()),
    promisedAt: t.optional(t.any()),
    delayMinutes: t.number(),
    confidence: t.number(),
    reason: t.optional(t.any()),
  }),
})

export const DelayDetected = defineEvent({
  name: "logistics.eta.delay.detected",
  version: 1,
  payload: t.object({
    ...envelope,
    type: t.string(),
    etaId: t.string(),
    shipmentId: t.string(),
    trackingNumber: t.optional(t.any()),
    delayMinutes: t.number(),
    estimatedAt: t.string(),
    promisedAt: t.string(),
    thresholdMinutes: t.number(),
  }),
})

export const EtaDelayDetected = DelayDetected

export const AuditRecorded = defineEvent({
  name: "logistics.audit.recorded",
  version: 1,
  payload: t.object({
    ...envelope,
    auditId: t.string(),
    action: t.string(),
    resource: t.string(),
    resourceId: t.optional(t.any()),
    decision: t.string(),
  }),
})

export const LOGISTICS_EVENTS = {
  LogisticsInstallationCompleted,
  LogisticsStarted,
  ShipmentCreated,
  ShipmentLabelCreated,
  ShipmentCancelled,
  CarrierRegistered,
  CarrierDisabled,
  TrackingEventIngested,
  TrackingStatusChanged,
  RouteCreated,
  RouteStarted,
  RouteCompleted,
  RouteStopException,
  WarehouseMovementRecorded,
  PodCaptured,
  PodDisputed,
  PodVerified,
  EtaUpdated,
  DelayDetected,
  EtaDelayDetected,
  AuditRecorded,
} as const

export function findLogisticsEvent(name: string): (typeof LOGISTICS_EVENTS)[keyof typeof LOGISTICS_EVENTS] | null {
  if (name in LOGISTICS_EVENTS) {
    return LOGISTICS_EVENTS[name as keyof typeof LOGISTICS_EVENTS]
  }
  for (const definition of Object.values(LOGISTICS_EVENTS)) {
    if ((definition as any).name === name) return definition as any
  }
  return null
}
