import {t} from "raiton/contracts"

const tenant = {tenantId: t.optional(t.string())}
const actor = {
  actorId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}
const context = {...tenant, ...actor}

export const View = t.any()
export const EmptyBody = t.object({})

export const ShipmentCreateBody = t.object({
  sender: t.object({
    line1: t.string().min(2),
    line2: t.optional(t.string()),
    city: t.string().min(2),
    postalCode: t.string().min(1),
    country: t.string().min(2).max(2),
    contactName: t.optional(t.string()),
    phone: t.optional(t.string()),
    email: t.optional(t.string()),
    lat: t.optional(t.number()),
    lng: t.optional(t.number()),
  }),
  recipient: t.object({
    line1: t.string().min(2),
    line2: t.optional(t.string()),
    city: t.string().min(2),
    postalCode: t.string().min(1),
    country: t.string().min(2).max(2),
    contactName: t.optional(t.string()),
    phone: t.optional(t.string()),
    email: t.optional(t.string()),
    lat: t.optional(t.number()),
    lng: t.optional(t.number()),
  }),
  parcels: t.array(t.object({
    id: t.optional(t.string()),
    reference: t.optional(t.string()),
    description: t.optional(t.string()),
    weightKg: t.number(),
    dimensions: t.object({
      lengthCm: t.number(),
      widthCm: t.number(),
      heightCm: t.number(),
    }),
    declaredValue: t.optional(t.number()),
    currency: t.optional(t.string()),
  })).min(1),
  carrierCode: t.optional(t.string()),
  service: t.optional(t.string()),
  options: t.optional(t.any()),
  reference: t.optional(t.string()),
  promisedDeliveryAt: t.optional(t.string()),
  createLabel: t.optional(t.boolean()),
  ...context,
})

export const CancelBody = t.object({reason: t.optional(t.string()), ...context})

export const CarrierRegisterBody = t.object({
  code: t.string().min(1),
  name: t.string().min(1),
  services: t.array(t.object({
    code: t.string().min(1),
    name: t.string().min(1),
    maxWeightKg: t.number(),
    maxDimensionsCm: t.optional(t.object({
      lengthCm: t.number(),
      widthCm: t.number(),
      heightCm: t.number(),
    })),
    transitDays: t.number(),
  })).min(1),
  capabilities: t.optional(t.array(t.string())),
  tariffs: t.optional(t.array(t.object({
    service: t.optional(t.string()),
    basePrice: t.number(),
    perKg: t.number(),
    perKm: t.optional(t.number()),
    currency: t.string(),
    zone: t.optional(t.string()),
  }))),
  webhookSecret: t.optional(t.string()),
  ...context,
})

export const CarrierDisableBody = t.object({reason: t.optional(t.string()), ...context})

export const TrackingIngestBody = t.object({
  shipmentId: t.optional(t.string()),
  trackingNumber: t.optional(t.string()),
  carrierCode: t.optional(t.string()),
  eventId: t.optional(t.string()),
  externalEventId: t.optional(t.string()),
  sequence: t.optional(t.number()),
  status: t.string().min(1),
  description: t.optional(t.string()),
  location: t.optional(t.any()),
  occurredAt: t.optional(t.string()),
  source: t.optional(t.string()),
  proof: t.optional(t.any()),
  ...context,
})

export const TrackingWebhookBody = t.object({
  carrierCode: t.string().min(1),
  payload: t.any(),
  signature: t.optional(t.string()),
  ...context,
})

export const RouteStopInputSchema = t.object({
  id: t.optional(t.string()),
  shipmentId: t.optional(t.string()),
  address: t.object({
    line1: t.string().min(2),
    line2: t.optional(t.string()),
    city: t.string().min(2),
    postalCode: t.string().min(1),
    country: t.string().min(2).max(2),
    lat: t.optional(t.number()),
    lng: t.optional(t.number()),
  }),
  timeWindow: t.object({from: t.string(), to: t.string()}),
  parcels: t.optional(t.array(t.string())),
  weightKg: t.optional(t.number()),
})

export const RouteCreateBody = t.object({
  code: t.optional(t.string()),
  vehicle: t.object({
    id: t.optional(t.string()),
    plate: t.optional(t.string()),
    capacityKg: t.number(),
    capacityVolumeM3: t.optional(t.number()),
    maxStops: t.optional(t.number()),
  }),
  driver: t.object({
    id: t.optional(t.string()),
    name: t.string().min(1),
    phone: t.optional(t.string()),
  }),
  stops: t.optional(t.array(RouteStopInputSchema)),
  constraints: t.optional(t.any()),
  depotAddress: t.optional(t.any()),
  ...context,
})

export const RouteCompleteStopBody = t.object({
  outcome: t.string().min(1),
  note: t.optional(t.string()),
  ...context,
})

export const RouteExceptionBody = t.object({
  code: t.string().min(1),
  reason: t.string().min(1),
  ...context,
})

export const RouteReorderBody = t.object({
  stopIds: t.array(t.string()).min(1),
  ...context,
})

export const WarehouseCreateBody = t.object({
  code: t.optional(t.string()),
  name: t.string().min(1),
  address: t.object({
    line1: t.string().min(2),
    city: t.string().min(2),
    postalCode: t.string().min(1),
    country: t.string().min(2).max(2),
  }),
  locations: t.optional(t.array(t.any())),
  ...context,
})

export const WarehouseLocationBody = t.object({
  code: t.optional(t.string()),
  zone: t.optional(t.string()),
  type: t.optional(t.string()),
  capacityUnits: t.optional(t.number()),
  ...context,
})

export const WarehouseMovementBody = t.object({
  type: t.optional(t.string()),
  sku: t.string().min(1),
  quantity: t.number(),
  fromLocationId: t.optional(t.string()),
  toLocationId: t.optional(t.string()),
  shipmentId: t.optional(t.string()),
  reference: t.optional(t.string()),
  reason: t.optional(t.string()),
  occurredAt: t.optional(t.string()),
  ...context,
})

export const WarehousePickBody = t.object({
  sku: t.string().min(1),
  quantity: t.number(),
  locationId: t.optional(t.string()),
  fromLocationId: t.optional(t.string()),
  shipmentId: t.optional(t.string()),
  reference: t.optional(t.string()),
  ...context,
})

export const PodCaptureBody = t.object({
  shipmentId: t.string().min(1),
  stopId: t.optional(t.string()),
  recipientName: t.optional(t.string()),
  signatureRef: t.string().min(1),
  photoRef: t.optional(t.string()),
  location: t.optional(t.any()),
  timestamp: t.optional(t.string()),
  capturedBy: t.optional(t.string()),
  ...context,
})

export const PodDisputeBody = t.object({
  reason: t.string().min(1),
  actorId: t.optional(t.string()),
  ...tenant,
  correlationId: t.optional(t.string()),
})

export const EtaUpdateBody = t.object({
  shipmentId: t.string().min(1),
  distanceKm: t.optional(t.number()),
  promisedAt: t.optional(t.string()),
  now: t.optional(t.string()),
  ...context,
})

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export const AddressOutput = t.object({
  line1: t.string(),
  city: t.string(),
  postalCode: t.string(),
  country: t.string(),
})

export const ShipmentOutput = t.object({
  id: t.string(),
  tenantId: t.optional(t.any()),
  reference: t.optional(t.any()),
  status: t.string(),
  carrierCode: t.string(),
  service: t.string(),
  trackingNumber: t.optional(t.any()),
  parcels: t.array(t.any()),
  label: t.optional(t.any()),
  createdAt: t.string(),
  updatedAt: t.string(),
})

export const CarrierOutput = t.object({
  id: t.string(),
  code: t.string(),
  name: t.string(),
  status: t.string(),
  services: t.array(t.any()),
  capabilities: t.array(t.string()),
  tariffs: t.array(t.any()),
  webhookSecretMasked: t.optional(t.any()),
  createdAt: t.string(),
  updatedAt: t.string(),
})

export const TrackingEventOutput = t.object({
  id: t.string(),
  shipmentId: t.string(),
  trackingNumber: t.string(),
  carrierCode: t.string(),
  externalEventId: t.string(),
  sequence: t.number(),
  status: t.string(),
  occurredAt: t.string(),
  source: t.string(),
})

export const TrackingIngestOutput = t.object({
  event: TrackingEventOutput,
  duplicate: t.boolean(),
  created: t.boolean(),
  statusChanged: t.boolean(),
  previousStatus: t.string(),
})

export const TimelineOutput = t.object({
  shipmentId: t.string(),
  trackingNumber: t.string(),
  carrierCode: t.string(),
  status: t.string(),
  events: t.array(TrackingEventOutput),
})

export const RouteOutput = t.object({
  id: t.string(),
  code: t.string(),
  status: t.string(),
  stops: t.array(t.any()),
  vehicle: t.any(),
  driver: t.any(),
  constraints: t.any(),
  createdAt: t.string(),
  updatedAt: t.string(),
})

export const WarehouseOutput = t.object({
  id: t.string(),
  code: t.string(),
  name: t.string(),
  status: t.string(),
  locations: t.array(t.any()),
  createdAt: t.string(),
  updatedAt: t.string(),
})

export const InventoryOutput = t.object({
  id: t.string(),
  warehouseId: t.string(),
  locationId: t.string(),
  sku: t.string(),
  quantity: t.number(),
  reserved: t.number(),
})

export const MovementOutput = t.object({
  id: t.string(),
  warehouseId: t.string(),
  type: t.string(),
  sku: t.string(),
  quantity: t.number(),
  occurredAt: t.string(),
})

export const PodOutput = t.object({
  id: t.string(),
  shipmentId: t.string(),
  status: t.string(),
  signer: t.string(),
  hash: t.string(),
  timestamp: t.string(),
  disputes: t.array(t.any()),
  createdAt: t.string(),
})

export const PodVerifyOutput = t.object({
  podId: t.string(),
  valid: t.boolean(),
  tampered: t.boolean(),
  hashValid: t.boolean(),
  signatureValid: t.boolean(),
  signer: t.string(),
  verifiedAt: t.string(),
})

export const EtaOutput = t.object({
  id: t.string(),
  shipmentId: t.string(),
  status: t.string(),
  estimatedAt: t.optional(t.any()),
  promisedAt: t.optional(t.any()),
  delayMinutes: t.number(),
  confidence: t.number(),
  computedAt: t.string(),
})

export const EtaUpdateOutput = t.object({
  eta: EtaOutput,
  delayed: t.boolean(),
  alert: t.optional(t.any()),
})

export const HealthOutput = t.object({
  status: t.string(),
  mode: t.string(),
  adapter: t.string(),
  adapterVersion: t.string(),
  capabilities: t.array(t.string()),
  contractVersion: t.string(),
  migrations: t.any(),
  counts: t.any(),
  checks: t.array(t.any()),
})

export interface LogisticsHttpContract {
  method: "GET" | "POST" | "DELETE"
  path: string
  scopes: readonly string[]
  body?: unknown
  output?: unknown
}

export const LOGISTICS_HTTP_CONTRACTS = {
  health: {method: "GET", path: "/logistics/health", scopes: [], output: HealthOutput},
  createShipment: {method: "POST", path: "/logistics/shipments", scopes: ["logistics:shipment"], body: ShipmentCreateBody, output: ShipmentOutput},
  listShipments: {method: "GET", path: "/logistics/shipments", scopes: ["logistics:read"], output: t.array(ShipmentOutput)},
  getShipment: {method: "GET", path: "/logistics/shipments/:id", scopes: ["logistics:read"], output: ShipmentOutput},
  labelShipment: {method: "POST", path: "/logistics/shipments/:id/label", scopes: ["logistics:shipment"], body: EmptyBody, output: ShipmentOutput},
  cancelShipment: {method: "POST", path: "/logistics/shipments/:id/cancel", scopes: ["logistics:shipment"], body: CancelBody, output: ShipmentOutput},
  registerCarrier: {method: "POST", path: "/logistics/carriers", scopes: ["logistics:write"], body: CarrierRegisterBody, output: CarrierOutput},
  listCarriers: {method: "GET", path: "/logistics/carriers", scopes: ["logistics:read"], output: t.array(CarrierOutput)},
  disableCarrier: {method: "POST", path: "/logistics/carriers/:code/disable", scopes: ["logistics:write"], body: CarrierDisableBody, output: CarrierOutput},
  calculateTariff: {method: "POST", path: "/logistics/carriers/:code/tariff", scopes: ["logistics:read"], body: t.any(), output: t.any()},
  ingestTracking: {method: "POST", path: "/logistics/tracking/ingest", scopes: ["logistics:track"], body: TrackingIngestBody, output: TrackingIngestOutput},
  ingestTrackingWebhook: {method: "POST", path: "/logistics/tracking/webhook", scopes: ["logistics:track"], body: TrackingWebhookBody, output: t.any()},
  timeline: {method: "GET", path: "/logistics/tracking/:shipmentId/timeline", scopes: ["logistics:track"], output: TimelineOutput},
  createRoute: {method: "POST", path: "/logistics/routes", scopes: ["logistics:route"], body: RouteCreateBody, output: RouteOutput},
  listRoutes: {method: "GET", path: "/logistics/routes", scopes: ["logistics:read"], output: t.array(RouteOutput)},
  getRoute: {method: "GET", path: "/logistics/routes/:id", scopes: ["logistics:route"], output: RouteOutput},
  optimizeRoute: {method: "POST", path: "/logistics/routes/:id/optimize", scopes: ["logistics:route"], body: EmptyBody, output: RouteOutput},
  reorderRoute: {method: "POST", path: "/logistics/routes/:id/reorder", scopes: ["logistics:route"], body: RouteReorderBody, output: RouteOutput},
  startRoute: {method: "POST", path: "/logistics/routes/:id/start", scopes: ["logistics:route"], body: EmptyBody, output: RouteOutput},
  completeRouteStop: {method: "POST", path: "/logistics/routes/:id/stops/:stopId/complete", scopes: ["logistics:route"], body: RouteCompleteStopBody, output: RouteOutput},
  routeStopException: {method: "POST", path: "/logistics/routes/:id/stops/:stopId/exception", scopes: ["logistics:route"], body: RouteExceptionBody, output: RouteOutput},
  completeRoute: {method: "POST", path: "/logistics/routes/:id/complete", scopes: ["logistics:route"], body: EmptyBody, output: RouteOutput},
  createWarehouse: {method: "POST", path: "/logistics/warehouses", scopes: ["logistics:write"], body: WarehouseCreateBody, output: WarehouseOutput},
  listWarehouses: {method: "GET", path: "/logistics/warehouses", scopes: ["logistics:read"], output: t.array(WarehouseOutput)},
  getWarehouse: {method: "GET", path: "/logistics/warehouses/:id", scopes: ["logistics:read"], output: WarehouseOutput},
  addWarehouseLocation: {method: "POST", path: "/logistics/warehouses/:id/locations", scopes: ["logistics:write"], body: WarehouseLocationBody, output: WarehouseOutput},
  recordWarehouseMove: {method: "POST", path: "/logistics/warehouses/:id/movements", scopes: ["logistics:write"], body: WarehouseMovementBody, output: MovementOutput},
  pickStock: {method: "POST", path: "/logistics/warehouses/:id/pick", scopes: ["logistics:write"], body: WarehousePickBody, output: MovementOutput},
  warehouseStock: {method: "GET", path: "/logistics/warehouses/:id/stock", scopes: ["logistics:read"], output: t.array(InventoryOutput)},
  capturePod: {method: "POST", path: "/logistics/pods", scopes: ["logistics:pod"], body: PodCaptureBody, output: PodOutput},
  getPod: {method: "GET", path: "/logistics/pods/:id", scopes: ["logistics:pod"], output: PodOutput},
  verifyPod: {method: "POST", path: "/logistics/pods/:id/verify", scopes: ["logistics:pod"], body: EmptyBody, output: PodVerifyOutput},
  disputePod: {method: "POST", path: "/logistics/pods/:id/dispute", scopes: ["logistics:pod"], body: PodDisputeBody, output: PodOutput},
  updateEta: {method: "POST", path: "/logistics/eta", scopes: ["logistics:track"], body: EtaUpdateBody, output: EtaUpdateOutput},
  getEta: {method: "GET", path: "/logistics/eta/:shipmentId", scopes: ["logistics:read"], output: EtaOutput},
} as const satisfies Record<string, LogisticsHttpContract>
