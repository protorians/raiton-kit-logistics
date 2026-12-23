import {CommandHandler, QueryHandler} from "raiton/cqrs"
import {Hookable} from "raiton/framework"
import {KitLogisticsRuntime} from "../kernel.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import type {
  CarrierCapability,
  MovementType,
  OperationContext,
  PodCaptureInput,
  RouteInput,
  ShipmentInput,
  StopOutcome,
  TrackingEventInput,
  WarehouseLocationType,
} from "../types.ts"
import * as C from "./contracts.ts"

function kernel() {
  return KitLogisticsRuntime.require()
}

function ctxOf(payload: Record<string, any>): OperationContext {
  return {
    actorId: payload.actorId,
    tenantId: payload.tenantId,
    correlationId: payload.correlationId,
  }
}

@Hookable()
@CommandHandler(C.CreateShipmentCommand)
export class CreateShipmentHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().shipments.create({
      sender: payload.sender,
      recipient: payload.recipient,
      parcels: payload.parcels,
      carrierCode: payload.carrierCode,
      service: payload.service,
      options: payload.options,
      reference: payload.reference,
      promisedDeliveryAt: payload.promisedDeliveryAt,
      metadata: payload.metadata,
      createLabel: payload.createLabel,
    } as ShipmentInput, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.CreateShipmentLabelCommand)
export class CreateShipmentLabelHandler {
  async handle(message: any) {
    return kernel().shipments.generateLabel(message.payload.shipmentId, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.GetShipmentQuery)
export class GetShipmentHandler {
  async handle(message: any) {
    return kernel().shipments.get(message.payload.shipmentId, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.ListShipmentsQuery)
export class ListShipmentsHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().shipments.list({
      status: payload.status,
      carrierCode: payload.carrierCode,
      reference: payload.reference,
      search: payload.search,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.CancelShipmentCommand)
export class CancelShipmentHandler {
  async handle(message: any) {
    return kernel().shipments.cancel(message.payload.shipmentId, message.payload.reason, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.RegisterCarrierCommand)
export class RegisterCarrierHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().carriers.register({
      code: payload.code,
      name: payload.name,
      services: payload.services,
      capabilities: payload.capabilities as CarrierCapability[] | undefined,
      tariffs: payload.tariffs,
      webhookSecret: payload.webhookSecret,
      metadata: payload.metadata,
    }, ctxOf(payload))
  }
}

@Hookable()
@QueryHandler(C.ListCarriersQuery)
export class ListCarriersHandler {
  async handle(message: any) {
    return kernel().carriers.list(ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.DisableCarrierCommand)
export class DisableCarrierHandler {
  async handle(message: any) {
    return kernel().carriers.disable(message.payload.code, message.payload.reason, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.CalculateTariffQuery)
export class CalculateTariffHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().carriers.calculateTariff(payload.carrierCode, {
      service: payload.service,
      weightKg: payload.weightKg,
      distanceKm: payload.distanceKm,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.IngestTrackingEventCommand)
export class IngestTrackingEventHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().tracking.ingest({
      shipmentId: payload.shipmentId,
      trackingNumber: payload.trackingNumber,
      carrierCode: payload.carrierCode,
      eventId: payload.eventId,
      externalEventId: payload.externalEventId,
      sequence: payload.sequence,
      status: payload.status,
      description: payload.description,
      location: payload.location,
      occurredAt: payload.occurredAt,
      source: payload.source,
      proof: payload.proof,
    } as TrackingEventInput, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.IngestTrackingWebhookCommand)
export class IngestTrackingWebhookHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().tracking.ingestWebhook(payload.carrierCode, payload.payload, ctxOf(payload), payload.signature)
  }
}

@Hookable()
@QueryHandler(C.TrackingTimelineQuery)
export class TrackingTimelineHandler {
  async handle(message: any) {
    const payload = message.payload
    const identifier = payload.shipmentId ?? payload.trackingNumber
    if (!identifier) {
      throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {
        field: "shipmentId",
        hint: "Fournissez shipmentId ou trackingNumber.",
      })
    }
    return kernel().tracking.timeline(identifier, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.CreateRouteCommand)
export class CreateRouteHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().routes.create({
      code: payload.code,
      vehicle: payload.vehicle,
      driver: payload.driver,
      stops: payload.stops,
      constraints: payload.constraints,
      depotAddress: payload.depotAddress,
      metadata: payload.metadata,
    } as RouteInput, ctxOf(payload))
  }
}

@Hookable()
@QueryHandler(C.ListRoutesQuery)
export class ListRoutesHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().routes.list({
      status: payload.status,
      code: payload.code,
      driverId: payload.driverId,
    }, ctxOf(payload))
  }
}

@Hookable()
@QueryHandler(C.GetRouteQuery)
export class GetRouteHandler {
  async handle(message: any) {
    return kernel().routes.get(message.payload.routeId, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.OptimizeRouteCommand)
export class OptimizeRouteHandler {
  async handle(message: any) {
    return kernel().routes.optimize(message.payload.routeId, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.ReorderRouteCommand)
export class ReorderRouteHandler {
  async handle(message: any) {
    return kernel().routes.reorder(message.payload.routeId, message.payload.stopIds, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.StartRouteCommand)
export class StartRouteHandler {
  async handle(message: any) {
    return kernel().routes.start(message.payload.routeId, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.CompleteRouteStopCommand)
export class CompleteRouteStopHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().routes.completeStop(payload.routeId, payload.stopId, {
      outcome: payload.outcome as StopOutcome,
      note: payload.note,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.RouteExceptionCommand)
export class RouteExceptionHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().routes.exception(payload.routeId, payload.stopId, {
      code: payload.code,
      reason: payload.reason,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.CompleteRouteCommand)
export class CompleteRouteHandler {
  async handle(message: any) {
    return kernel().routes.complete(message.payload.routeId, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.CreateWarehouseCommand)
export class CreateWarehouseHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().warehouse.create({
      code: payload.code,
      name: payload.name,
      address: payload.address,
      locations: payload.locations,
      metadata: payload.metadata,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.AddWarehouseLocationCommand)
export class AddWarehouseLocationHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().warehouse.addLocation(payload.warehouseId, {
      code: payload.code,
      zone: payload.zone,
      type: payload.type as WarehouseLocationType | undefined,
      capacityUnits: payload.capacityUnits,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.RecordWarehouseMovementCommand)
export class RecordWarehouseMovementHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().warehouse.recordMovement(payload.warehouseId, {
      type: payload.type as MovementType | undefined,
      sku: payload.sku,
      quantity: payload.quantity,
      fromLocationId: payload.fromLocationId,
      toLocationId: payload.toLocationId,
      shipmentId: payload.shipmentId,
      reference: payload.reference,
      reason: payload.reason,
      occurredAt: payload.occurredAt,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.PickStockCommand)
export class PickStockHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().warehouse.pick(payload.warehouseId, {
      sku: payload.sku,
      quantity: payload.quantity,
      locationId: payload.locationId,
      fromLocationId: payload.fromLocationId,
      shipmentId: payload.shipmentId,
      reference: payload.reference,
    }, ctxOf(payload))
  }
}

@Hookable()
@QueryHandler(C.ListWarehouseQuery)
export class ListWarehouseHandler {
  async handle(message: any) {
    const payload = message.payload
    if (payload.warehouseId) {
      return kernel().warehouse.stock(payload.warehouseId, {
        sku: payload.sku,
        locationId: payload.locationId,
        lowOnly: payload.lowOnly,
        threshold: payload.threshold,
      }, ctxOf(payload))
    }
    return kernel().warehouse.list(ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.CapturePodCommand)
export class CapturePodHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().pods.capture({
      shipmentId: payload.shipmentId,
      stopId: payload.stopId,
      recipientName: payload.recipientName,
      signatureRef: payload.signatureRef,
      photoRef: payload.photoRef,
      location: payload.location,
      timestamp: payload.timestamp,
      capturedBy: payload.capturedBy,
    } as PodCaptureInput, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.VerifyPodCommand)
export class VerifyPodHandler {
  async handle(message: any) {
    return kernel().pods.verify(message.payload.podId, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.DisputePodCommand)
export class DisputePodHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().pods.dispute({
      podId: payload.podId,
      reason: payload.reason,
      actorId: payload.actorId,
    }, ctxOf(payload))
  }
}

@Hookable()
@CommandHandler(C.UpdateEtaCommand)
export class UpdateEtaHandler {
  async handle(message: any) {
    const payload = message.payload
    return kernel().eta.update({
      shipmentId: payload.shipmentId,
      distanceKm: payload.distanceKm,
      promisedAt: payload.promisedAt,
      now: payload.now,
    }, ctxOf(payload))
  }
}

@Hookable()
@QueryHandler(C.GetEtaQuery)
export class GetEtaHandler {
  async handle(message: any) {
    return kernel().eta.get(message.payload.shipmentId, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.LogisticsHealthQuery)
export class LogisticsHealthHandler {
  async handle(_message: any) {
    return kernel().health()
  }
}
