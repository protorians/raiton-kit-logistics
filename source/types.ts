/**
 * Public domain contracts of @raiton/kit-logistics.
 *
 * The kit is ORM agnostic: these types are the canonical model consumed by the
 * core services, the memory adapter and every generated adapter.
 */

// ---------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------

export const CAPABILITIES = [
  "foundation",
  "shipments",
  "carriers",
  "tracking",
  "routes",
  "warehouse",
  "pod",
  "eta",
] as const

export type CapabilityId = (typeof CAPABILITIES)[number]

export const CAPABILITY_CODES = {
  foundation: "001",
  shipments: "002",
  carriers: "003",
  tracking: "004",
  routes: "005",
  warehouse: "006",
  pod: "007",
  eta: "008",
} as const

export type CapabilityCode = (typeof CAPABILITY_CODES)[CapabilityId]
export type CapabilityInput = CapabilityId | CapabilityCode | string

export interface CapabilityDefinition {
  id: CapabilityId
  code: CapabilityCode
  label: string
  summary: string
  requires: readonly CapabilityId[]
  aliases: readonly string[]
  service: string | null
  routes: readonly string[]
  commands: readonly string[]
  mcpTools: readonly string[]
  events: readonly string[]
}

export const CAPABILITY_DEFINITIONS: readonly CapabilityDefinition[] = [
  {
    id: "foundation",
    code: "001",
    label: "Socle et configuration",
    summary: "Noyau, configuration validée, adaptateur, plugin Raiton, diagnostic et cycle de vie.",
    requires: [],
    aliases: ["core", "socle", "base"],
    service: "KitLogisticsKernel",
    routes: ["/logistics/health"],
    commands: ["init", "seed", "doctor", "capabilities", "generate"],
    mcpTools: [],
    events: ["LogisticsInstallationCompleted", "LogisticsStarted"],
  },
  {
    id: "shipments",
    code: "002",
    label: "Expéditions et colis",
    summary: "Expéditions, colis, adresses, options, statuts et étiquettes de test déterministes.",
    requires: ["foundation"],
    aliases: ["shipment", "expeditions", "parcels", "colis"],
    service: "ShipmentService",
    routes: [
      "/logistics/shipments",
      "/logistics/shipments/:id",
      "/logistics/shipments/:id/label",
      "/logistics/shipments/:id/cancel",
    ],
    commands: ["shipment", "explorer"],
    mcpTools: ["logistics.shipment"],
    events: ["ShipmentCreated", "ShipmentLabelCreated", "ShipmentCancelled"],
  },
  {
    id: "carriers",
    code: "003",
    label: "Transporteurs",
    summary: "Contrats transporteur, services, capacités, tarifs, étiquettes et refus des transporteurs désactivés.",
    requires: ["foundation", "shipments"],
    aliases: ["carrier", "transporteurs", "providers"],
    service: "CarrierService",
    routes: ["/logistics/carriers", "/logistics/carriers/:code", "/logistics/carriers/:code/disable"],
    commands: ["doctor"],
    mcpTools: ["logistics.shipment"],
    events: ["CarrierRegistered", "CarrierDisabled"],
  },
  {
    id: "tracking",
    code: "004",
    label: "Suivi et timeline",
    summary: "Événements de suivi idempotents, webhooks, imports, timeline ordonnée et transitions de statut.",
    requires: ["foundation", "shipments"],
    aliases: ["track", "suivi", "timeline", "events"],
    service: "TrackingService",
    routes: ["/logistics/tracking/ingest", "/logistics/tracking/:shipmentId/timeline"],
    commands: ["track"],
    mcpTools: ["logistics.track"],
    events: ["TrackingEventIngested", "TrackingStatusChanged"],
  },
  {
    id: "routes",
    code: "005",
    label: "Tournées et arrêts",
    summary: "Tournées, véhicules, chauffeurs, arrêts, optimisation déterministe, ordre et exceptions.",
    requires: ["foundation", "shipments"],
    aliases: ["route", "tournees", "stops", "dispatch"],
    service: "RouteService",
    routes: [
      "/logistics/routes",
      "/logistics/routes/:id",
      "/logistics/routes/:id/optimize",
      "/logistics/routes/:id/start",
      "/logistics/routes/:id/complete",
      "/logistics/routes/:id/stops/:stopId/complete",
      "/logistics/routes/:id/stops/:stopId/exception",
    ],
    commands: ["route"],
    mcpTools: ["logistics.route"],
    events: ["RouteCreated", "RouteStarted", "RouteCompleted", "RouteStopException"],
  },
  {
    id: "warehouse",
    code: "006",
    label: "Entrepôt et inventaire",
    summary: "Entrepôts, emplacements, mouvements, réception, rangement, préparation, expédition et inventaire.",
    requires: ["foundation", "shipments"],
    aliases: ["warehouses", "stock", "inventory", "wms"],
    service: "WarehouseService",
    routes: [
      "/logistics/warehouses",
      "/logistics/warehouses/:id",
      "/logistics/warehouses/:id/locations",
      "/logistics/warehouses/:id/movements",
      "/logistics/warehouses/:id/pick",
    ],
    commands: ["warehouse"],
    mcpTools: ["logistics.shipment"],
    events: ["WarehouseMovementRecorded"],
  },
  {
    id: "pod",
    code: "007",
    label: "Preuve de livraison",
    summary: "Preuve de livraison horodatée, signée, vérifiable, photo référencée et contestable.",
    requires: ["foundation", "tracking"],
    aliases: ["proof", "proof-of-delivery", "livraison", "signature"],
    service: "PodService",
    routes: [
      "/logistics/pods",
      "/logistics/pods/:id/verify",
      "/logistics/pods/:id/dispute",
    ],
    commands: ["pod"],
    mcpTools: ["logistics.pod"],
    events: ["PodCaptured", "PodDisputed", "PodVerified"],
  },
  {
    id: "eta",
    code: "008",
    label: "Estimation d'arrivée",
    summary: "ETA calculée depuis le statut, la distance, l'horloge et les règles, avec retards, alertes et historique.",
    requires: ["foundation", "tracking"],
    aliases: ["estimation", "delivery-estimate", "arrival"],
    service: "EtaService",
    routes: ["/logistics/eta", "/logistics/eta/:shipmentId"],
    commands: ["eta"],
    mcpTools: ["logistics.track"],
    events: ["EtaUpdated", "DelayDetected"],
  },
]

export const CAPABILITY_BY_ID: Readonly<Record<CapabilityId, CapabilityDefinition>> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.id, definition]),
) as Record<CapabilityId, CapabilityDefinition>

export const CAPABILITY_BY_CODE: Readonly<Record<string, CapabilityDefinition>> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.code, definition]),
) as Record<string, CapabilityDefinition>

/** Capabilities with a working implementation in this revision. */
export const IMPLEMENTED_CAPABILITIES: readonly CapabilityId[] = [...CAPABILITIES]

// ---------------------------------------------------------------------------
// Common value objects
// ---------------------------------------------------------------------------

export type LogisticsMode = "single" | "multi"

export interface BaseRecord {
  id: string
  createdAt: string
  updatedAt: string
  tenantId?: string | null
}

export interface OperationContext {
  actorId?: string | null
  tenantId?: string | null
  correlationId?: string | null
  requestId?: string | null
}

export interface Address {
  line1: string
  line2?: string
  city: string
  postalCode: string
  country: string
  contactName?: string
  phone?: string
  email?: string
  lat?: number
  lng?: number
}

export interface NamedActor {
  id?: string
  name: string
  phone?: string
}

// ---------------------------------------------------------------------------
// Shipments and parcels
// ---------------------------------------------------------------------------

export type ShipmentStatus =
  | "draft"
  | "label_created"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "failed"
  | "returned"
  | "cancelled"

export type ParcelStatus = "pending" | "label_created" | "in_transit" | "delivered" | "failed" | "returned"

export interface ParcelDimensions {
  lengthCm: number
  widthCm: number
  heightCm: number
}

export interface ShipmentOptions {
  insurance?: boolean
  insuredValue?: number
  signatureRequired?: boolean
  fragile?: boolean
  saturdayDelivery?: boolean
  deliveryInstructions?: string
  pickupAt?: string
}

export interface ParcelLabel {
  id: string
  barcode: string
  trackingNumber: string
  checksum: string
  carrierCode: string
  format: "test_label"
  createdAt: string
}

export interface Parcel {
  id: string
  shipmentId: string
  reference?: string
  description?: string
  weightKg: number
  dimensions: ParcelDimensions
  declaredValue?: number
  currency?: string
  status: ParcelStatus
  label?: ParcelLabel | null
  createdAt: string
  updatedAt: string
  tenantId?: string | null
}

export interface ParcelInput {
  id?: string
  reference?: string
  description?: string
  weightKg: number
  dimensions: ParcelDimensions
  declaredValue?: number
  currency?: string
}

export interface ShipmentLabel {
  id: string
  barcode: string
  trackingNumber: string
  checksum: string
  carrierCode: string
  service: string
  format: "test_label"
  createdAt: string
}

export interface Shipment extends BaseRecord {
  reference?: string | null
  sender: Address
  recipient: Address
  parcels: Parcel[]
  carrierCode: string
  service: string
  options: ShipmentOptions
  status: ShipmentStatus
  trackingNumber?: string | null
  label?: ShipmentLabel | null
  promisedDeliveryAt?: string | null
  deliveredAt?: string | null
  cancelledAt?: string | null
  cancelReason?: string | null
  lastTrackingAt?: string | null
  metadata?: Record<string, unknown>
}

export interface ShipmentInput {
  tenantId?: string | null
  reference?: string
  sender: Address
  recipient: Address
  parcels: ParcelInput[]
  carrierCode?: string
  service?: string
  options?: ShipmentOptions
  promisedDeliveryAt?: string
  metadata?: Record<string, unknown>
  createLabel?: boolean
}

export interface ShipmentFilter {
  status?: ShipmentStatus
  carrierCode?: string
  tenantId?: string
  reference?: string
  search?: string
}

// ---------------------------------------------------------------------------
// Carriers
// ---------------------------------------------------------------------------

export type CarrierStatus = "active" | "disabled"
export type CarrierCapability = "label" | "booking" | "tracking" | "webhook" | "pod"

export interface CarrierServiceDefinition {
  code: string
  name: string
  maxWeightKg: number
  maxDimensionsCm?: ParcelDimensions
  transitDays: number
}

export interface TariffRule {
  service?: string
  basePrice: number
  perKg: number
  perKm?: number
  currency: string
  zone?: string
}

export interface Carrier extends BaseRecord {
  code: string
  name: string
  status: CarrierStatus
  services: CarrierServiceDefinition[]
  capabilities: CarrierCapability[]
  tariffs: TariffRule[]
  webhookSecretMasked?: string | null
  webhookSecretHash?: string | null
  disabledAt?: string | null
  disabledReason?: string | null
  metadata?: Record<string, unknown>
}

export interface CarrierInput {
  code: string
  name: string
  services: CarrierServiceDefinition[]
  capabilities?: CarrierCapability[]
  tariffs?: TariffRule[]
  webhookSecret?: string
  metadata?: Record<string, unknown>
}

export interface TariffInput {
  service?: string
  weightKg: number
  distanceKm?: number
}

export interface TariffResult {
  carrierCode: string
  service: string
  currency: string
  amount: number
  breakdown: {basePrice: number; weightCharge: number; distanceCharge: number}
  rule: TariffRule
}

export interface CarrierProviderLabelRequest {
  carrierCode: string
  shipmentId: string
  service: string
  parcels: Array<{id: string; weightKg: number; dimensions: ParcelDimensions}>
  reference?: string | null
  createdAt: string
}

export interface CarrierLabelData {
  id: string
  barcode: string
  trackingNumber: string
  checksum: string
  carrierCode: string
  format: "test_label"
}

export interface CarrierBookingResult {
  bookingId: string
  trackingNumber: string
  label: CarrierLabelData
  status: "booked" | "failed"
}

export interface CarrierProvider {
  readonly code: string
  createLabel?(request: CarrierProviderLabelRequest): Promise<CarrierLabelData> | CarrierLabelData
  book?(request: CarrierProviderLabelRequest): Promise<CarrierBookingResult> | CarrierBookingResult
  pullTracking?(input: {carrierCode: string; trackingNumber: string}): Promise<TrackingEventInput[]> | TrackingEventInput[]
}

// ---------------------------------------------------------------------------
// Tracking
// ---------------------------------------------------------------------------

export type TrackingStatus =
  | "label_created"
  | "picked_up"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "failed"
  | "exception"
  | "returned"

export type TrackingSource = "webhook" | "import" | "manual" | "carrier"

export interface TrackingLocation {
  label?: string
  lat?: number
  lng?: number
}

export interface TrackingEvent extends BaseRecord {
  carrierCode: string
  trackingNumber: string
  shipmentId: string
  externalEventId: string
  sequence: number
  status: TrackingStatus
  description?: string | null
  location?: TrackingLocation | null
  occurredAt: string
  receivedAt: string
  source: TrackingSource
  proof?: Record<string, unknown>
}

export interface TrackingEventInput {
  tenantId?: string | null
  carrierCode?: string
  trackingNumber?: string
  shipmentId?: string
  eventId?: string
  externalEventId?: string
  sequence?: number
  status: TrackingStatus | string
  description?: string
  location?: TrackingLocation
  occurredAt?: string
  source?: TrackingSource
  proof?: Record<string, unknown>
}

export interface TrackingIngestResult {
  event: TrackingEvent
  duplicate: boolean
  created: boolean
  shipment: Shipment
  statusChanged: boolean
  previousStatus: ShipmentStatus
}

export interface TrackingTimeline {
  shipmentId: string
  trackingNumber: string
  carrierCode: string
  status: ShipmentStatus
  events: TrackingEvent[]
}

export interface TrackingFilter {
  tenantId?: string
  shipmentId?: string
  trackingNumber?: string
  carrierCode?: string
  status?: TrackingStatus
}

// ---------------------------------------------------------------------------
// Routes and stops
// ---------------------------------------------------------------------------

export interface TimeWindow {
  from: string
  to: string
}

export type RouteStopStatus = "pending" | "completed" | "failed" | "skipped"
export type StopOutcome = "delivered" | "failed" | "refused" | "absent"

export interface StopResult {
  outcome: StopOutcome
  note?: string
  at: string
}

export interface StopException {
  code: string
  reason: string
  at: string
}

export interface Stop extends BaseRecord {
  routeId: string
  sequence: number
  shipmentId?: string | null
  address: Address
  timeWindow: TimeWindow
  parcels: string[]
  weightKg: number
  status: RouteStopStatus
  result?: StopResult | null
  exception?: StopException | null
  completedAt?: string | null
}

export interface StopInput {
  id?: string
  shipmentId?: string
  address: Address
  timeWindow: TimeWindow
  parcels?: string[]
  weightKg?: number
}

export interface Vehicle {
  id?: string
  plate?: string
  capacityKg: number
  capacityVolumeM3?: number
  maxStops?: number
}

export interface Driver {
  id?: string
  name: string
  phone?: string
}

export interface RouteConstraints {
  maxStops: number
  maxWeightKg: number
  maxDurationMinutes: number
  startAt?: string
  depotAddress?: Address
}

export type RouteStatus = "draft" | "planned" | "in_progress" | "completed" | "cancelled"

export interface Route extends BaseRecord {
  code: string
  vehicle: Vehicle
  driver: Driver
  stops: Stop[]
  constraints: RouteConstraints
  status: RouteStatus
  optimizedAt?: string | null
  startedAt?: string | null
  completedAt?: string | null
  cancelledAt?: string | null
  cancelledReason?: string | null
  metadata?: Record<string, unknown>
}

export interface RouteInput {
  tenantId?: string | null
  code?: string
  vehicle: Vehicle
  driver: Driver
  stops?: StopInput[]
  constraints?: Partial<RouteConstraints>
  depotAddress?: Address
  metadata?: Record<string, unknown>
}

export interface RouteFilter {
  tenantId?: string
  status?: RouteStatus
  code?: string
  driverId?: string
}

export interface RouteCompletionInput {
  stopId: string
  outcome: StopOutcome
  note?: string
}

export interface RouteExceptionInput {
  stopId: string
  code: string
  reason: string
}

export type DistanceOracle = (from: {lat?: number; lng?: number; postalCode?: string; city?: string}, to: {lat?: number; lng?: number; postalCode?: string; city?: string}) => number

// ---------------------------------------------------------------------------
// Warehouse
// ---------------------------------------------------------------------------

export type WarehouseLocationType = "receiving" | "storage" | "picking" | "shipping" | "quarantine"

export interface WarehouseLocation {
  id: string
  code: string
  zone?: string
  type: WarehouseLocationType
  capacityUnits?: number
}

export interface WarehouseLocationInput {
  code?: string
  zone?: string
  type?: WarehouseLocationType
  capacityUnits?: number
}

export interface Warehouse extends BaseRecord {
  code: string
  name: string
  address: Address
  locations: WarehouseLocation[]
  status: "active" | "disabled"
  metadata?: Record<string, unknown>
}

export interface WarehouseInput {
  tenantId?: string | null
  code?: string
  name: string
  address: Address
  locations?: WarehouseLocationInput[]
  metadata?: Record<string, unknown>
}

export interface InventoryRecord extends BaseRecord {
  warehouseId: string
  locationId: string
  sku: string
  quantity: number
  reserved: number
}

export type MovementType = "receive" | "putaway" | "move" | "pick" | "pack" | "ship" | "adjust" | "count"

export interface WarehouseMovement extends BaseRecord {
  warehouseId: string
  type: MovementType
  sku: string
  quantity: number
  fromLocationId?: string | null
  toLocationId?: string | null
  shipmentId?: string | null
  reference?: string | null
  reason?: string | null
  actorId?: string | null
  occurredAt: string
}

export interface MovementInput {
  type?: MovementType
  sku: string
  quantity: number
  fromLocationId?: string
  toLocationId?: string
  shipmentId?: string
  reference?: string
  reason?: string
  occurredAt?: string
}

export interface PickInput {
  sku: string
  quantity: number
  locationId?: string
  fromLocationId?: string
  shipmentId?: string
  reference?: string
}

export interface StockFilter {
  warehouseId?: string
  sku?: string
  locationId?: string
  lowOnly?: boolean
  threshold?: number
}

export interface StockLevel {
  warehouseId: string
  sku: string
  quantity: number
  reserved: number
}

export interface LowStockItem {
  warehouseId: string
  sku: string
  quantity: number
  threshold: number
  locationId?: string | null
}

export interface InventoryCountInput {
  sku: string
  countedQuantity: number
  locationId?: string
  reason?: string
}

export interface InventoryAdjustInput {
  sku: string
  delta: number
  locationId?: string
  reason?: string
}

// ---------------------------------------------------------------------------
// Proof of delivery
// ---------------------------------------------------------------------------

export type PodStatus = "valid" | "verified" | "disputed" | "revoked"
export type PodDisputeStatus = "open" | "accepted" | "rejected"

export interface PodDispute {
  id: string
  reason: string
  status: PodDisputeStatus
  actorId?: string | null
  createdAt: string
  resolvedAt?: string | null
  resolution?: string | null
}

export interface ProofOfDelivery extends BaseRecord {
  shipmentId: string
  stopId?: string | null
  recipientName?: string | null
  signatureRef: string
  photoRef?: string | null
  photoStorageRef?: string | null
  timestamp: string
  location?: TrackingLocation | null
  hash: string
  signature: string
  signer: "vault" | "hmac"
  capturedBy?: string | null
  status: PodStatus
  disputes: PodDispute[]
  verifiedAt?: string | null
}

export interface PodCaptureInput {
  tenantId?: string | null
  shipmentId: string
  stopId?: string
  recipientName?: string
  signatureRef: string
  photoRef?: string
  location?: TrackingLocation
  timestamp?: string
  capturedBy?: string
}

export interface PodVerifyResult {
  podId: string
  valid: boolean
  tampered: boolean
  hashValid: boolean
  signatureValid: boolean
  signer: string
  verifiedAt: string
  reason?: string
}

export interface PodDisputeInput {
  tenantId?: string | null
  podId: string
  reason: string
  actorId?: string
}

export interface PodFilter {
  tenantId?: string
  shipmentId?: string
  status?: PodStatus
}

// ---------------------------------------------------------------------------
// ETA
// ---------------------------------------------------------------------------

export type EtaStatus = "on_track" | "delayed" | "unknown" | "delivered" | "failed"

export interface Eta extends BaseRecord {
  shipmentId: string
  trackingNumber?: string | null
  status: EtaStatus
  estimatedAt?: string | null
  promisedAt?: string | null
  delayMinutes: number
  confidence: number
  distanceKm?: number | null
  lastTrackingEventId?: string | null
  lastTrackingAt?: string | null
  computedAt: string
  reason?: string | null
  rule?: Record<string, unknown>
}

export interface EtaInput {
  tenantId?: string | null
  shipmentId: string
  distanceKm?: number
  promisedAt?: string
  now?: string
}

export interface EtaUpdateResult {
  eta: Eta
  delayed: boolean
  alert?: {
    type: "eta.delay"
    shipmentId: string
    delayMinutes: number
    estimatedAt: string
    promisedAt: string
    thresholdMinutes: number
  }
}

export interface EtaFilter {
  tenantId?: string
  shipmentId?: string
  status?: EtaStatus
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export type AuditDecision = "success" | "failure" | "deny" | "allow"

export interface AuditRecord extends BaseRecord {
  action: string
  resource: string
  resourceId?: string | null
  decision: AuditDecision
  actorId?: string | null
  correlationId?: string | null
  detail?: Record<string, unknown> | null
  at: string
}

export interface AuditFilter {
  tenantId?: string
  resource?: string
  resourceId?: string
  action?: string
  decision?: AuditDecision
  actorId?: string
  limit?: number
}

// ---------------------------------------------------------------------------
// Events, notifications and hooks
// ---------------------------------------------------------------------------

export interface LogisticsEventContext {
  tenantId?: string | null
  actorId?: string | null
  correlationId?: string | null
}

export interface LogisticsNotification {
  type: string
  tenantId?: string | null
  shipmentId?: string | null
  trackingNumber?: string | null
  status?: string | null
  payload?: Record<string, unknown>
}

export interface LogisticsNotifyHook {
  (notification: LogisticsNotification): void | Promise<void>
}

export interface LogisticsSearchHook {
  index(collection: string, id: string, document: Record<string, unknown>, tenantId?: string | null): void | Promise<void>
  remove?(collection: string, id: string, tenantId?: string | null): void | Promise<void>
}

export interface LogisticsStorageHook {
  put(key: string, content: string | Uint8Array, metadata?: Record<string, unknown>): Promise<{ref: string}> | {ref: string}
  get?(ref: string): Promise<unknown> | unknown
}

export interface LogisticsWorkflowHook {
  trigger(name: string, input: Record<string, unknown>, context?: LogisticsEventContext): void | Promise<void>
}

export interface LogisticsRealtimeHook {
  broadcast(channel: string, payload: Record<string, unknown>): void | Promise<void>
}

export interface LogisticsComplianceHook {
  record(event: {type: string; tenantId?: string | null; resource: string; resourceId?: string | null; retentionDays?: number; payload?: Record<string, unknown>}): void | Promise<void>
  retention?(config: {resource: string; days: number; tenantId?: string | null}): void | Promise<void>
  dsr?(request: {tenantId: string; subject?: string; resource?: string}): void | Promise<unknown>
}

export interface LogisticsVaultHook {
  sign(input: {payload: Record<string, unknown>; hash: string; tenantId?: string | null; purpose?: string}): Promise<string> | string
  verify?(input: {payload: Record<string, unknown>; hash: string; signature: string; tenantId?: string | null}): Promise<boolean> | boolean
  encrypt?(input: {value: string; classification?: string}): Promise<string> | string
}

export interface LogisticsMetricsHook {
  increment(name: string, value?: number, tags?: Record<string, string>): void
  observe?(name: string, value: number, tags?: Record<string, string>): void
}

export interface LogisticsHooks {
  notify?: LogisticsNotifyHook
  search?: LogisticsSearchHook
  storage?: LogisticsStorageHook
  workflow?: LogisticsWorkflowHook
  realtime?: LogisticsRealtimeHook
  compliance?: LogisticsComplianceHook
  vault?: LogisticsVaultHook
  metrics?: LogisticsMetricsHook
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface LogisticsConfigInput {
  mode?: LogisticsMode
  capabilities?: CapabilityInput[]
  defaultCarrier?: string
  defaultService?: string
  parcels?: {
    maxWeightKg?: number
    maxDimensionsCm?: Partial<ParcelDimensions>
    maxParcelsPerShipment?: number
  }
  tracking?: {
    retentionDays?: number
    staleAfterHours?: number
    dedupe?: boolean
  }
  eta?: {
    averageSpeedKmh?: number
    defaultDistanceKm?: number
    handlingMinutes?: number
    defaultConfidence?: number
    delayThresholdMinutes?: number
    windows?: {
      optimisticFactor?: number
      pessimisticFactor?: number
      onTimeMinutes?: number
    }
  }
  routes?: {
    maxStops?: number
    maxWeightKg?: number
    maxDurationMinutes?: number
    optimization?: "nearest" | "stable"
    averageSpeedKmh?: number
  }
  warehouse?: {
    defaultLocations?: WarehouseLocationInput[]
    lowStockThreshold?: number
  }
  pod?: {
    requirePhoto?: boolean
    retentionDays?: number
  }
  quotas?: {
    maxShipmentsPerTenant?: number
    maxRoutesPerTenant?: number
    maxTrackingEventsPerShipment?: number
    maxParcelsPerShipment?: number
  }
  persistence?: {
    orm?: string | null
    dialect?: string
    directory?: string
    manifest?: string
  }
  secrets?: {
    signingKeyEnv?: string
    webhookSecretEnv?: string
    requireWebhookSecret?: boolean
  }
  metrics?: {
    enabled?: boolean
  }
}

export interface LogisticsConfig {
  mode: LogisticsMode
  capabilities: CapabilityId[]
  defaultCarrier: string
  defaultService: string
  parcels: {
    maxWeightKg: number
    maxDimensionsCm: ParcelDimensions
    maxParcelsPerShipment: number
  }
  tracking: {
    retentionDays: number
    staleAfterHours: number
    dedupe: boolean
  }
  eta: {
    averageSpeedKmh: number
    defaultDistanceKm: number
    handlingMinutes: number
    defaultConfidence: number
    delayThresholdMinutes: number
    windows: {
      optimisticFactor: number
      pessimisticFactor: number
      onTimeMinutes: number
    }
  }
  routes: {
    maxStops: number
    maxWeightKg: number
    maxDurationMinutes: number
    optimization: "nearest" | "stable"
    averageSpeedKmh: number
  }
  warehouse: {
    defaultLocations: WarehouseLocationInput[]
    lowStockThreshold: number
  }
  pod: {
    requirePhoto: boolean
    retentionDays: number
  }
  quotas: {
    maxShipmentsPerTenant: number
    maxRoutesPerTenant: number
    maxTrackingEventsPerShipment: number
    maxParcelsPerShipment: number
  }
  persistence: {
    orm: string | null
    dialect: string
    directory: string
    manifest: string
  }
  secrets: {
    signingKeyEnv: string
    webhookSecretEnv: string
    requireWebhookSecret: boolean
  }
  metrics: {
    enabled: boolean
  }
}

// ---------------------------------------------------------------------------
// Persistence adapter contract (ORM-agnostic)
// ---------------------------------------------------------------------------

export interface RepositoryQuery {
  orderBy?: string
  order?: "asc" | "desc"
  limit?: number
  offset?: number
}

export type RepositoryData<T extends BaseRecord> = Omit<T, "id" | "createdAt" | "updatedAt"> &
  Partial<Pick<T, "id" | "createdAt" | "updatedAt">>

export interface Repository<T extends BaseRecord> {
  findById(id: string): Promise<T | null>
  findOne(where: Partial<T>): Promise<T | null>
  findMany(where?: Partial<T>, query?: RepositoryQuery): Promise<T[]>
  count(where?: Partial<T>): Promise<number>
  create(data: RepositoryData<T>): Promise<T>
  update(id: string, patch: Partial<T>): Promise<T | null>
  delete(id: string): Promise<boolean>
  clear?(): Promise<void>
}

export interface KitLogisticsCollections {
  shipments: Repository<Shipment>
  carriers: Repository<Carrier>
  tracking: Repository<TrackingEvent>
  routes: Repository<Route>
  warehouses: Repository<Warehouse>
  inventory: Repository<InventoryRecord>
  movements: Repository<WarehouseMovement>
  pods: Repository<ProofOfDelivery>
  etas: Repository<Eta>
  audits: Repository<AuditRecord>
}

export interface KitLogisticsAdapter extends KitLogisticsCollections {
  readonly name: string
  readonly version: string
  readonly capabilities: readonly CapabilityId[] | readonly string[]
  transaction<T>(fn: (adapter: KitLogisticsAdapter) => Promise<T>): Promise<T>
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

export interface LogisticsHealthCheck {
  name: string
  status: "pass" | "warn" | "fail"
  message: string
  remediation?: string
}

export interface LogisticsHealthReport {
  status: "healthy" | "degraded" | "unhealthy"
  mode: LogisticsMode
  adapter: string
  adapterVersion: string
  capabilities: CapabilityId[]
  contractVersion: string
  migrations: {applied: number; pending: string[]}
  counts: {
    shipments: number
    carriers: number
    trackingEvents: number
    routes: number
    warehouses: number
    inventory: number
    pods: number
    etas: number
  }
  checks: LogisticsHealthCheck[]
}
