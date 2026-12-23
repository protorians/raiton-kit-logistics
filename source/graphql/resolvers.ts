import "reflect-metadata"
import {Arg, GqlContext, GqlCurrentUser, Mutation, Query, Resolver} from "raiton/graphql"
import {Authenticate} from "raiton/auth"
import {t} from "raiton/contracts"
import type {AuthPrincipal} from "raiton/types"
import {Hookable} from "raiton/framework"
import {KitLogisticsRuntime} from "../kernel.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {requestContext} from "../controllers/logistics.controller.ts"

function logistics() {
  return KitLogisticsRuntime.require()
}

function principalId(principal: AuthPrincipal | null): string {
  if (!principal) {
    throw new LogisticsError(LOGISTICS_ERRORS.PERMISSION_DENIED, {reason: "unauthenticated"})
  }
  return principal.id
}

/**
 * Optional GraphQL surface. Every field delegates to the same services and
 * tenant guards as REST and MCP, without duplicating business rules.
 */
@Hookable()
@Resolver("LogisticsQuery")
@Authenticate("jwt")
export class LogisticsGraphQLResolver {
  @Query("logisticsShipment", {result: t.any()})
  shipment(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("shipmentId", t.string()) shipmentId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().shipments.get(shipmentId, requestContext(context, principal))
  }

  @Query("logisticsShipments", {result: t.array(t.any())})
  shipments(@GqlCurrentUser() principal: AuthPrincipal | null, @GqlContext() context: any) {
    principalId(principal)
    return logistics().shipments.list({}, requestContext(context, principal))
  }

  @Query("logisticsCarriers", {result: t.array(t.any())})
  carriers(@GqlCurrentUser() principal: AuthPrincipal | null, @GqlContext() context: any) {
    principalId(principal)
    return logistics().carriers.list(requestContext(context, principal))
  }

  @Query("logisticsTimeline", {result: t.any()})
  timeline(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("shipmentId", t.string()) shipmentId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().tracking.timeline(shipmentId, requestContext(context, principal))
  }

  @Query("logisticsRoute", {result: t.any()})
  route(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("routeId", t.string()) routeId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().routes.get(routeId, requestContext(context, principal))
  }

  @Query("logisticsRoutes", {result: t.array(t.any())})
  routes(@GqlCurrentUser() principal: AuthPrincipal | null, @GqlContext() context: any) {
    principalId(principal)
    return logistics().routes.list({}, requestContext(context, principal))
  }

  @Query("logisticsWarehouse", {result: t.any()})
  warehouse(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("warehouseId", t.string()) warehouseId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().warehouse.get(warehouseId, requestContext(context, principal))
  }

  @Query("logisticsPod", {result: t.any()})
  pod(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("podId", t.string()) podId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().pods.get(podId, requestContext(context, principal))
  }

  @Query("logisticsEta", {result: t.any()})
  eta(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("shipmentId", t.string()) shipmentId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().eta.get(shipmentId, requestContext(context, principal))
  }

  @Mutation("createLogisticsShipment", {result: t.any()})
  createShipment(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("input", t.any()) input: any,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().shipments.create(input, requestContext(context, principal))
  }

  @Mutation("captureLogisticsPod", {result: t.any()})
  capturePod(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("input", t.any()) input: any,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().pods.capture(input, requestContext(context, principal))
  }

  @Mutation("disputeLogisticsPod", {result: t.any()})
  disputePod(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("podId", t.string()) podId: string,
    @Arg("reason", t.string()) reason: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().pods.dispute({podId, reason}, requestContext(context, principal))
  }

  @Mutation("updateLogisticsEta", {result: t.any()})
  updateEta(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("shipmentId", t.string()) shipmentId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return logistics().eta.update({shipmentId}, requestContext(context, principal))
  }
}

export interface LogisticsGraphqlField {
  field: string
  type: string
  contract: string
  args: string[]
  sensitive?: boolean
}

export const LOGISTICS_GRAPHQL_FIELDS: readonly LogisticsGraphqlField[] = [
  {field: "logisticsShipment", type: "Shipment", contract: "logistics.shipment.get", args: ["shipmentId"], sensitive: true},
  {field: "logisticsShipments", type: "ShipmentPage", contract: "logistics.shipment.list", args: [], sensitive: true},
  {field: "logisticsCarriers", type: "CarrierPage", contract: "logistics.carrier.list", args: []},
  {field: "logisticsTimeline", type: "TrackingTimeline", contract: "logistics.tracking.timeline", args: ["shipmentId"]},
  {field: "logisticsRoute", type: "Route", contract: "logistics.route.get", args: ["routeId"]},
  {field: "logisticsRoutes", type: "RoutePage", contract: "logistics.route.list", args: []},
  {field: "logisticsWarehouse", type: "Warehouse", contract: "logistics.warehouse.list", args: ["warehouseId"]},
  {field: "logisticsPod", type: "ProofOfDelivery", contract: "logistics.pod.verify", args: ["podId"], sensitive: true},
  {field: "logisticsEta", type: "Eta", contract: "logistics.eta.get", args: ["shipmentId"]},
  {field: "createLogisticsShipment", type: "Shipment", contract: "logistics.shipment.create", args: ["input"]},
  {field: "captureLogisticsPod", type: "ProofOfDelivery", contract: "logistics.pod.capture", args: ["input"], sensitive: true},
  {field: "disputeLogisticsPod", type: "ProofOfDelivery", contract: "logistics.pod.dispute", args: ["podId", "reason"], sensitive: true},
  {field: "updateLogisticsEta", type: "EtaUpdate", contract: "logistics.eta.update", args: ["shipmentId"]},
]
