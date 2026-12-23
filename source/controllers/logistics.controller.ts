import {Authenticate, CurrentUser, Public, Scopes} from "raiton/auth"
import {Body, Controllable, Get, HealthCheck, Hookable, Param, Post, Req} from "raiton/framework"
import {Input, Output} from "raiton/contracts"
import type {AuthPrincipal} from "raiton/types"
import {KitLogisticsRuntime} from "../kernel.ts"
import {kitLogisticsHealth} from "../plugin.ts"
import {isLogisticsError, LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import type {OperationContext, StopOutcome} from "../types.ts"
import {
  CancelBody,
  CarrierDisableBody,
  CarrierRegisterBody,
  EmptyBody,
  EtaUpdateBody,
  HealthOutput,
  PodCaptureBody,
  PodDisputeBody,
  RouteCompleteStopBody,
  RouteCreateBody,
  RouteExceptionBody,
  RouteReorderBody,
  ShipmentCreateBody,
  TrackingIngestBody,
  TrackingWebhookBody,
  View,
  WarehouseCreateBody,
  WarehouseLocationBody,
  WarehouseMovementBody,
  WarehousePickBody,
} from "../http/contracts.ts"

function logistics() {
  return KitLogisticsRuntime.require()
}

export async function run<T>(work: () => Promise<T> | T): Promise<T | Record<string, unknown>> {
  try {
    return await work()
  } catch (error) {
    if (isLogisticsError(error)) {
      return {
        error: true,
        code: error.code,
        status: error.status,
        statusCode: error.status,
        message: error.message,
        ...(error.details ? {details: error.details} : {}),
        docsUrl: error.docsUrl,
      }
    }
    throw error
  }
}

function header(req: any, name: string): string | undefined {
  const headers = req?.headers
  if (!headers) return undefined
  if (typeof headers.get === "function") return headers.get(name) ?? undefined
  return headers[name] ?? headers[name.toLowerCase()] ?? undefined
}

export function requestContext(req: any, principal: AuthPrincipal | null = null): OperationContext {
  const source = req?.req ?? req
  const tenantHeader = header(source, "x-tenant-id") ?? header(source, "x-organization-id")
  const principalTenant = (principal as any)?.attributes?.tenantId ?? (principal as any)?.attributes?.organizationId ?? null
  return {
    actorId: principal?.id ?? null,
    tenantId: tenantHeader ?? principalTenant ?? null,
    correlationId: source?.state?.requestId ?? header(source, "x-correlation-id") ?? null,
    requestId: source?.state?.requestId ?? null,
  }
}

export function unauthorized(): never {
  throw Object.assign(
    new LogisticsError(LOGISTICS_ERRORS.PERMISSION_DENIED, {reason: "unauthenticated"}),
    {status: 401},
  )
}

function principalOrFail(principal: AuthPrincipal | null): AuthPrincipal {
  if (!principal) unauthorized()
  return principal!
}

@Hookable()
@Controllable("/logistics")
export class LogisticsController {
  @Get("/health")
  @Public()
  @HealthCheck({summary: "Santé de @raiton/kit-logistics"})
  @Output(HealthOutput)
  health() {
    return run(() => kitLogisticsHealth())
  }

  // -------------------------------------------------------------------------
  // Shipments
  // -------------------------------------------------------------------------

  @Post("/shipments")
  @Authenticate("jwt")
  @Scopes("logistics:shipment")
  @Input(ShipmentCreateBody)
  @Output(View)
  createShipment(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().shipments.create(body, requestContext(req, principal)))
  }

  @Get("/shipments")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  listShipments(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    const query = req?.query ?? {}
    return run(() => logistics().shipments.list({
      ...(query.status ? {status: query.status} : {}),
      ...(query.carrierCode ? {carrierCode: query.carrierCode} : {}),
      ...(query.reference ? {reference: query.reference} : {}),
      ...(query.search ? {search: query.search} : {}),
    }, requestContext(req, principal)))
  }

  @Get("/shipments/:id")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  getShipment(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().shipments.get(id, requestContext(req, principal)))
  }

  @Post("/shipments/:id/label")
  @Authenticate("jwt")
  @Scopes("logistics:shipment")
  @Input(EmptyBody)
  @Output(View)
  labelShipment(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().shipments.generateLabel(id, requestContext(req, principal)))
  }

  @Post("/shipments/:id/cancel")
  @Authenticate("jwt")
  @Scopes("logistics:shipment")
  @Input(CancelBody)
  @Output(View)
  cancelShipment(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().shipments.cancel(id, body?.reason, requestContext(req, principal)))
  }

  // -------------------------------------------------------------------------
  // Carriers
  // -------------------------------------------------------------------------

  @Post("/carriers")
  @Authenticate("jwt")
  @Scopes("logistics:write")
  @Input(CarrierRegisterBody)
  @Output(View)
  registerCarrier(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().carriers.register(body, requestContext(req, principal)))
  }

  @Get("/carriers")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  listCarriers(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().carriers.list(requestContext(req, principal)))
  }

  @Post("/carriers/:code/disable")
  @Authenticate("jwt")
  @Scopes("logistics:write")
  @Input(CarrierDisableBody)
  @Output(View)
  disableCarrier(@CurrentUser() principal: AuthPrincipal | null, @Param("code") code: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().carriers.disable(code, body?.reason, requestContext(req, principal)))
  }

  @Post("/carriers/:code/tariff")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Input(View)
  @Output(View)
  calculateTariff(@CurrentUser() principal: AuthPrincipal | null, @Param("code") code: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().carriers.calculateTariff(code, body, requestContext(req, principal)))
  }

  // -------------------------------------------------------------------------
  // Tracking
  // -------------------------------------------------------------------------

  @Post("/tracking/ingest")
  @Authenticate("jwt")
  @Scopes("logistics:track")
  @Input(TrackingIngestBody)
  @Output(View)
  ingestTracking(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().tracking.ingest(body, requestContext(req, principal)))
  }

  @Post("/tracking/webhook")
  @Authenticate("jwt")
  @Scopes("logistics:track")
  @Input(TrackingWebhookBody)
  @Output(View)
  ingestTrackingWebhook(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().tracking.ingestWebhook(body.carrierCode, body.payload, requestContext(req, principal), body.signature))
  }

  @Get("/tracking/:shipmentId/timeline")
  @Authenticate("jwt")
  @Scopes("logistics:track")
  @Output(View)
  timeline(@CurrentUser() principal: AuthPrincipal | null, @Param("shipmentId") shipmentId: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().tracking.timeline(shipmentId, requestContext(req, principal)))
  }

  // -------------------------------------------------------------------------
  // Routes
  // -------------------------------------------------------------------------

  @Post("/routes")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Input(RouteCreateBody)
  @Output(View)
  createRoute(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().routes.create(body, requestContext(req, principal)))
  }

  @Get("/routes")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  listRoutes(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    const query = req?.query ?? {}
    return run(() => logistics().routes.list({
      ...(query.status ? {status: query.status} : {}),
      ...(query.code ? {code: query.code} : {}),
      ...(query.driverId ? {driverId: query.driverId} : {}),
    }, requestContext(req, principal)))
  }

  @Get("/routes/:id")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Output(View)
  getRoute(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().routes.get(id, requestContext(req, principal)))
  }

  @Post("/routes/:id/optimize")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Input(EmptyBody)
  @Output(View)
  optimizeRoute(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().routes.optimize(id, requestContext(req, principal)))
  }

  @Post("/routes/:id/reorder")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Input(RouteReorderBody)
  @Output(View)
  reorderRoute(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().routes.reorder(id, body.stopIds, requestContext(req, principal)))
  }

  @Post("/routes/:id/start")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Input(EmptyBody)
  @Output(View)
  startRoute(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().routes.start(id, requestContext(req, principal)))
  }

  @Post("/routes/:id/stops/:stopId/complete")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Input(RouteCompleteStopBody)
  @Output(View)
  completeRouteStop(
    @CurrentUser() principal: AuthPrincipal | null,
    @Param("id") id: string,
    @Param("stopId") stopId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    principalOrFail(principal)
    return run(() => logistics().routes.completeStop(id, stopId, {
      outcome: body.outcome as StopOutcome,
      note: body.note,
    }, requestContext(req, principal)))
  }

  @Post("/routes/:id/stops/:stopId/exception")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Input(RouteExceptionBody)
  @Output(View)
  routeStopException(
    @CurrentUser() principal: AuthPrincipal | null,
    @Param("id") id: string,
    @Param("stopId") stopId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    principalOrFail(principal)
    return run(() => logistics().routes.exception(id, stopId, {
      code: body.code,
      reason: body.reason,
    }, requestContext(req, principal)))
  }

  @Post("/routes/:id/complete")
  @Authenticate("jwt")
  @Scopes("logistics:route")
  @Input(EmptyBody)
  @Output(View)
  completeRoute(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().routes.complete(id, requestContext(req, principal)))
  }

  // -------------------------------------------------------------------------
  // Warehouse
  // -------------------------------------------------------------------------

  @Post("/warehouses")
  @Authenticate("jwt")
  @Scopes("logistics:write")
  @Input(WarehouseCreateBody)
  @Output(View)
  createWarehouse(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().warehouse.create(body, requestContext(req, principal)))
  }

  @Get("/warehouses")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  listWarehouses(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().warehouse.list(requestContext(req, principal)))
  }

  @Get("/warehouses/:id")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  getWarehouse(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().warehouse.get(id, requestContext(req, principal)))
  }

  @Post("/warehouses/:id/locations")
  @Authenticate("jwt")
  @Scopes("logistics:write")
  @Input(WarehouseLocationBody)
  @Output(View)
  addWarehouseLocation(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().warehouse.addLocation(id, body, requestContext(req, principal)))
  }

  @Post("/warehouses/:id/movements")
  @Authenticate("jwt")
  @Scopes("logistics:write")
  @Input(WarehouseMovementBody)
  @Output(View)
  recordWarehouseMove(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().warehouse.recordMovement(id, body, requestContext(req, principal)))
  }

  @Post("/warehouses/:id/pick")
  @Authenticate("jwt")
  @Scopes("logistics:write")
  @Input(WarehousePickBody)
  @Output(View)
  pickStock(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().warehouse.pick(id, body, requestContext(req, principal)))
  }

  @Get("/warehouses/:id/stock")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  warehouseStock(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    const query = req?.query ?? {}
    return run(() => logistics().warehouse.stock(id, {
      ...(query.sku ? {sku: query.sku} : {}),
      ...(query.locationId ? {locationId: query.locationId} : {}),
      ...(query.lowOnly !== undefined ? {lowOnly: String(query.lowOnly) === "true"} : {}),
    }, requestContext(req, principal)))
  }

  // -------------------------------------------------------------------------
  // POD
  // -------------------------------------------------------------------------

  @Post("/pods")
  @Authenticate("jwt")
  @Scopes("logistics:pod")
  @Input(PodCaptureBody)
  @Output(View)
  capturePod(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().pods.capture(body, requestContext(req, principal)))
  }

  @Get("/pods/:id")
  @Authenticate("jwt")
  @Scopes("logistics:pod")
  @Output(View)
  getPod(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().pods.get(id, requestContext(req, principal)))
  }

  @Post("/pods/:id/verify")
  @Authenticate("jwt")
  @Scopes("logistics:pod")
  @Input(EmptyBody)
  @Output(View)
  verifyPod(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().pods.verify(id, requestContext(req, principal)))
  }

  @Post("/pods/:id/dispute")
  @Authenticate("jwt")
  @Scopes("logistics:pod")
  @Input(PodDisputeBody)
  @Output(View)
  disputePod(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().pods.dispute({podId: id, reason: body.reason, actorId: body.actorId}, requestContext(req, principal)))
  }

  // -------------------------------------------------------------------------
  // ETA
  // -------------------------------------------------------------------------

  @Post("/eta")
  @Authenticate("jwt")
  @Scopes("logistics:track")
  @Input(EtaUpdateBody)
  @Output(View)
  updateEta(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().eta.update(body, requestContext(req, principal)))
  }

  @Get("/eta/:shipmentId")
  @Authenticate("jwt")
  @Scopes("logistics:read")
  @Output(View)
  getEta(@CurrentUser() principal: AuthPrincipal | null, @Param("shipmentId") shipmentId: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => logistics().eta.get(shipmentId, requestContext(req, principal)))
  }

  // Keep the variant input referenced for generated manifests.
  static readonly EmptyBody = EmptyBody
}
