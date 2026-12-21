import {defineCommand, defineQuery, t} from "raiton/contracts"

const ctx = {
  actorId: t.optional(t.string()),
  tenantId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

export const AddressSchema = t.object({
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
})

export const ParcelSchema = t.object({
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
})

export const CarrierServiceSchema = t.object({
  code: t.string().min(1),
  name: t.string().min(1),
  maxWeightKg: t.number(),
  maxDimensionsCm: t.optional(t.object({
    lengthCm: t.number(),
    widthCm: t.number(),
    heightCm: t.number(),
  })),
  transitDays: t.number(),
})

export const TariffSchema = t.object({
  service: t.optional(t.string()),
  basePrice: t.number(),
  perKg: t.number(),
  perKm: t.optional(t.number()),
  currency: t.string(),
  zone: t.optional(t.string()),
})

// ---------------------------------------------------------------------------
// Shipments
// ---------------------------------------------------------------------------

export const CreateShipmentCommand = defineCommand({
  name: "logistics.shipment.create",
  version: 1,
  payload: t.object({
    sender: AddressSchema,
    recipient: AddressSchema,
    parcels: t.array(ParcelSchema).min(1),
    carrierCode: t.optional(t.string()),
    service: t.optional(t.string()),
    options: t.optional(t.any()),
    reference: t.optional(t.string()),
    promisedDeliveryAt: t.optional(t.string()),
    metadata: t.optional(t.any()),
    createLabel: t.optional(t.boolean()),
    ...ctx,
  }),
})

export const CreateShipmentLabelCommand = defineCommand({
  name: "logistics.shipment.label.create",
  version: 1,
  payload: t.object({shipmentId: t.string().min(1), ...ctx}),
})

export const GetShipmentQuery = defineQuery({
  name: "logistics.shipment.get",
  version: 1,
  payload: t.object({shipmentId: t.string().min(1), ...ctx}),
})

export const ListShipmentsQuery = defineQuery({
  name: "logistics.shipment.list",
  version: 1,
  payload: t.object({
    status: t.optional(t.string()),
    carrierCode: t.optional(t.string()),
    reference: t.optional(t.string()),
    search: t.optional(t.string()),
    ...ctx,
  }),
})

export const CancelShipmentCommand = defineCommand({
  name: "logistics.shipment.cancel",
  version: 1,
  payload: t.object({shipmentId: t.string().min(1), reason: t.optional(t.string()), ...ctx}),
})

// ---------------------------------------------------------------------------
// Carriers
// ---------------------------------------------------------------------------

export const RegisterCarrierCommand = defineCommand({
  name: "logistics.carrier.register",
  version: 1,
  payload: t.object({
    code: t.string().min(1),
    name: t.string().min(1),
    services: t.array(CarrierServiceSchema).min(1),
    capabilities: t.optional(t.array(t.string())),
    tariffs: t.optional(t.array(TariffSchema)),
    webhookSecret: t.optional(t.string()),
    metadata: t.optional(t.any()),
    ...ctx,
  }),
})

export const ListCarriersQuery = defineQuery({
  name: "logistics.carrier.list",
  version: 1,
  payload: t.object({...ctx}),
})

export const DisableCarrierCommand = defineCommand({
  name: "logistics.carrier.disable",
  version: 1,
  payload: t.object({code: t.string().min(1), reason: t.optional(t.string()), ...ctx}),
})

export const CalculateTariffQuery = defineQuery({
  name: "logistics.carrier.tariff",
  version: 1,
  payload: t.object({
    carrierCode: t.string().min(1),
    service: t.optional(t.string()),
    weightKg: t.number(),
    distanceKm: t.optional(t.number()),
    ...ctx,
  }),
})

// ---------------------------------------------------------------------------
// Tracking
// ---------------------------------------------------------------------------

export const IngestTrackingEventCommand = defineCommand({
  name: "logistics.tracking.ingest",
  version: 1,
  payload: t.object({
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
    ...ctx,
  }),
})

export const IngestTrackingWebhookCommand = defineCommand({
  name: "logistics.tracking.webhook",
  version: 1,
  payload: t.object({
    carrierCode: t.string().min(1),
    payload: t.any(),
    signature: t.optional(t.string()),
    ...ctx,
  }),
})

export const TrackingTimelineQuery = defineQuery({
  name: "logistics.tracking.timeline",
  version: 1,
  payload: t.object({
    shipmentId: t.optional(t.string()),
    trackingNumber: t.optional(t.string()),
    ...ctx,
  }),
})

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export const CreateRouteCommand = defineCommand({
  name: "logistics.route.create",
  version: 1,
  payload: t.object({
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
    stops: t.optional(t.array(t.object({
      id: t.optional(t.string()),
      shipmentId: t.optional(t.string()),
      address: AddressSchema,
      timeWindow: t.object({from: t.string(), to: t.string()}),
      parcels: t.optional(t.array(t.string())),
      weightKg: t.optional(t.number()),
    }))),
    constraints: t.optional(t.any()),
    depotAddress: t.optional(AddressSchema),
    metadata: t.optional(t.any()),
    ...ctx,
  }),
})

export const ListRoutesQuery = defineQuery({
  name: "logistics.route.list",
  version: 1,
  payload: t.object({
    status: t.optional(t.string()),
    code: t.optional(t.string()),
    driverId: t.optional(t.string()),
    ...ctx,
  }),
})

export const GetRouteQuery = defineQuery({
  name: "logistics.route.get",
  version: 1,
  payload: t.object({routeId: t.string().min(1), ...ctx}),
})

export const OptimizeRouteCommand = defineCommand({
  name: "logistics.route.optimize",
  version: 1,
  payload: t.object({routeId: t.string().min(1), ...ctx}),
})

export const ReorderRouteCommand = defineCommand({
  name: "logistics.route.reorder",
  version: 1,
  payload: t.object({routeId: t.string().min(1), stopIds: t.array(t.string()).min(1), ...ctx}),
})

export const StartRouteCommand = defineCommand({
  name: "logistics.route.start",
  version: 1,
  payload: t.object({routeId: t.string().min(1), ...ctx}),
})

export const CompleteRouteStopCommand = defineCommand({
  name: "logistics.route.stop.complete",
  version: 1,
  payload: t.object({
    routeId: t.string().min(1),
    stopId: t.string().min(1),
    outcome: t.string().min(1),
    note: t.optional(t.string()),
    ...ctx,
  }),
})

export const RouteExceptionCommand = defineCommand({
  name: "logistics.route.stop.exception",
  version: 1,
  payload: t.object({
    routeId: t.string().min(1),
    stopId: t.string().min(1),
    code: t.string().min(1),
    reason: t.string().min(1),
    ...ctx,
  }),
})

export const CompleteRouteCommand = defineCommand({
  name: "logistics.route.complete",
  version: 1,
  payload: t.object({routeId: t.string().min(1), ...ctx}),
})

// ---------------------------------------------------------------------------
// Warehouse
// ---------------------------------------------------------------------------

export const CreateWarehouseCommand = defineCommand({
  name: "logistics.warehouse.create",
  version: 1,
  payload: t.object({
    code: t.optional(t.string()),
    name: t.string().min(1),
    address: AddressSchema,
    locations: t.optional(t.array(t.any())),
    metadata: t.optional(t.any()),
    ...ctx,
  }),
})

export const AddWarehouseLocationCommand = defineCommand({
  name: "logistics.warehouse.location.create",
  version: 1,
  payload: t.object({
    warehouseId: t.string().min(1),
    code: t.optional(t.string()),
    zone: t.optional(t.string()),
    type: t.optional(t.string()),
    capacityUnits: t.optional(t.number()),
    ...ctx,
  }),
})

export const RecordWarehouseMovementCommand = defineCommand({
  name: "logistics.warehouse.move",
  version: 1,
  payload: t.object({
    warehouseId: t.string().min(1),
    type: t.optional(t.string()),
    sku: t.string().min(1),
    quantity: t.number(),
    fromLocationId: t.optional(t.string()),
    toLocationId: t.optional(t.string()),
    shipmentId: t.optional(t.string()),
    reference: t.optional(t.string()),
    reason: t.optional(t.string()),
    occurredAt: t.optional(t.string()),
    ...ctx,
  }),
})

export const PickStockCommand = defineCommand({
  name: "logistics.warehouse.pick",
  version: 1,
  payload: t.object({
    warehouseId: t.string().min(1),
    sku: t.string().min(1),
    quantity: t.number(),
    locationId: t.optional(t.string()),
    fromLocationId: t.optional(t.string()),
    shipmentId: t.optional(t.string()),
    reference: t.optional(t.string()),
    ...ctx,
  }),
})

export const ListWarehouseQuery = defineQuery({
  name: "logistics.warehouse.list",
  version: 1,
  payload: t.object({
    warehouseId: t.optional(t.string()),
    sku: t.optional(t.string()),
    locationId: t.optional(t.string()),
    lowOnly: t.optional(t.boolean()),
    threshold: t.optional(t.number()),
    ...ctx,
  }),
})

// ---------------------------------------------------------------------------
// POD
// ---------------------------------------------------------------------------

export const CapturePodCommand = defineCommand({
  name: "logistics.pod.capture",
  version: 1,
  payload: t.object({
    shipmentId: t.string().min(1),
    stopId: t.optional(t.string()),
    recipientName: t.optional(t.string()),
    signatureRef: t.string().min(1),
    photoRef: t.optional(t.string()),
    location: t.optional(t.any()),
    timestamp: t.optional(t.string()),
    capturedBy: t.optional(t.string()),
    ...ctx,
  }),
})

export const VerifyPodCommand = defineCommand({
  name: "logistics.pod.verify",
  version: 1,
  payload: t.object({podId: t.string().min(1), ...ctx}),
})

export const DisputePodCommand = defineCommand({
  name: "logistics.pod.dispute",
  version: 1,
  payload: t.object({
    podId: t.string().min(1),
    reason: t.string().min(1),
    ...ctx,
  }),
})

// ---------------------------------------------------------------------------
// ETA & health
// ---------------------------------------------------------------------------

export const UpdateEtaCommand = defineCommand({
  name: "logistics.eta.update",
  version: 1,
  payload: t.object({
    shipmentId: t.string().min(1),
    distanceKm: t.optional(t.number()),
    promisedAt: t.optional(t.string()),
    now: t.optional(t.string()),
    ...ctx,
  }),
})

export const GetEtaQuery = defineQuery({
  name: "logistics.eta.get",
  version: 1,
  payload: t.object({shipmentId: t.string().min(1), ...ctx}),
})

export const LogisticsHealthQuery = defineQuery({
  name: "logistics.health",
  version: 1,
  payload: t.object({}),
})
