import "reflect-metadata"
import {Hookable, McpArg, McpServer, McpTool} from "raiton/framework"
import {KitLogisticsRuntime} from "../kernel.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import type {OperationContext} from "../types.ts"

function kernel() {
  return KitLogisticsRuntime.require()
}

function ctxOf(actorId?: string, tenantId?: string, correlationId?: string): OperationContext {
  return {actorId: actorId ?? null, tenantId: tenantId ?? null, correlationId: correlationId ?? null}
}

function requireValue(value: unknown, field: string): string {
  const text = String(value ?? "").trim()
  if (!text) {
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field, hint: `${field} est requis.`})
  }
  return text
}

/**
 * MCP surface of @raiton/kit-logistics.
 *
 * Tools declare scopes and audit annotations and delegate to the exact same
 * kernel services as REST, GraphQL and the CLI.
 */
@Hookable()
@McpServer({
  name: "logistics",
  version: "0.1.0-beta.2",
  path: "/__raiton/mcp/logistics",
  description: "Logistique : expéditions, transporteurs, suivi, tournées, entrepôt, preuve de livraison et ETA.",
  exposeDestructive: false,
  rateLimitPerMinute: 120,
})
export class LogisticsMcpServer {
  @McpTool({
    name: "logistics.shipment",
    description: "Créer, lire, lister, étiqueter ou annuler une expédition.",
    scopes: ["logistics:shipment"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false},
  })
  async shipment(
    @McpArg({name: "action", description: "create, get, list, label ou cancel", required: false}) action?: string,
    @McpArg({name: "shipmentId", description: "Identifiant de l'expédition", required: false}) shipmentId?: string,
    @McpArg({name: "input", description: "Charge utile de création ou filtre", required: false}) input?: any,
    @McpArg({name: "reason", description: "Motif d'annulation", required: false}) reason?: string,
    @McpArg({name: "actorId", description: "Acteur", required: false}) actorId?: string,
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
    @McpArg({name: "correlationId", description: "Corrélation", required: false}) correlationId?: string,
  ) {
    const ctx = ctxOf(actorId, tenantId, correlationId)
    const resolvedAction = action ?? (input ? "create" : shipmentId ? "get" : "list")
    if (resolvedAction === "create") return kernel().shipments.create(input ?? {}, ctx)
    if (resolvedAction === "list") return kernel().shipments.list(input ?? {}, ctx)
    if (resolvedAction === "label") return kernel().shipments.generateLabel(requireValue(shipmentId ?? input?.shipmentId, "shipmentId"), ctx)
    if (resolvedAction === "cancel") {
      return kernel().shipments.cancel(
        requireValue(shipmentId ?? input?.shipmentId, "shipmentId"),
        reason ?? input?.reason,
        ctx,
      )
    }
    if (resolvedAction === "get") return kernel().shipments.get(requireValue(shipmentId ?? input?.shipmentId, "shipmentId"), ctx)
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: resolvedAction})
  }

  @McpTool({
    name: "logistics.track",
    description: "Lire la timeline de suivi ou ingérer un événement vérifié.",
    scopes: ["logistics:track"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true},
  })
  async track(
    @McpArg({name: "action", description: "timeline ou ingest", required: false}) action?: string,
    @McpArg({name: "shipmentId", description: "Expédition", required: false}) shipmentId?: string,
    @McpArg({name: "trackingNumber", description: "Numéro de suivi", required: false}) trackingNumber?: string,
    @McpArg({name: "event", description: "Événement de suivi à ingérer", required: false}) event?: any,
    @McpArg({name: "actorId", description: "Acteur", required: false}) actorId?: string,
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
    @McpArg({name: "correlationId", description: "Corrélation", required: false}) correlationId?: string,
  ) {
    const ctx = ctxOf(actorId, tenantId, correlationId)
    if (action === "ingest" || event) {
      return kernel().tracking.ingest(event ?? {shipmentId, trackingNumber}, ctx)
    }
    const identifier = shipmentId ?? trackingNumber
    return kernel().tracking.timeline(requireValue(identifier, "shipmentId"), ctx)
  }

  @McpTool({
    name: "logistics.route",
    description: "Créer, lister, optimiser, démarrer ou clôturer une tournée.",
    scopes: ["logistics:route"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false},
  })
  async route(
    @McpArg({name: "action", description: "create, list, get, optimize, reorder, start, completeStop, exception, complete", required: false}) action?: string,
    @McpArg({name: "routeId", description: "Tournée", required: false}) routeId?: string,
    @McpArg({name: "input", description: "Charge utile", required: false}) input?: any,
    @McpArg({name: "actorId", description: "Acteur", required: false}) actorId?: string,
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
    @McpArg({name: "correlationId", description: "Corrélation", required: false}) correlationId?: string,
  ) {
    const ctx = ctxOf(actorId, tenantId, correlationId)
    const resolvedAction = action ?? (input ? "create" : routeId ? "get" : "list")
    if (resolvedAction === "create") return kernel().routes.create(input ?? {}, ctx)
    if (resolvedAction === "list") return kernel().routes.list(input ?? {}, ctx)
    const id = requireValue(routeId ?? input?.routeId, "routeId")
    if (resolvedAction === "get") return kernel().routes.get(id, ctx)
    if (resolvedAction === "optimize") return kernel().routes.optimize(id, ctx)
    if (resolvedAction === "reorder") return kernel().routes.reorder(id, input?.stopIds ?? input, ctx)
    if (resolvedAction === "start") return kernel().routes.start(id, ctx)
    if (resolvedAction === "complete") return kernel().routes.complete(id, ctx)
    if (resolvedAction === "completeStop") {
      return kernel().routes.completeStop(id, requireValue(input?.stopId, "stopId"), {
        outcome: input?.outcome,
        note: input?.note,
      }, ctx)
    }
    if (resolvedAction === "exception") {
      return kernel().routes.exception(id, requireValue(input?.stopId, "stopId"), {
        code: requireValue(input?.code, "code"),
        reason: requireValue(input?.reason, "reason"),
      }, ctx)
    }
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: resolvedAction})
  }

  @McpTool({
    name: "logistics.pod",
    description: "Enregistrer, vérifier ou contester une preuve de livraison.",
    scopes: ["logistics:pod"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false},
  })
  async pod(
    @McpArg({name: "action", description: "capture, get, verify, dispute ou list", required: false}) action?: string,
    @McpArg({name: "podId", description: "Preuve de livraison", required: false}) podId?: string,
    @McpArg({name: "input", description: "Charge utile", required: false}) input?: any,
    @McpArg({name: "reason", description: "Motif de contestation", required: false}) reason?: string,
    @McpArg({name: "actorId", description: "Acteur", required: false}) actorId?: string,
    @McpArg({name: "tenantId", description: "Tenant", required: false}) tenantId?: string,
    @McpArg({name: "correlationId", description: "Corrélation", required: false}) correlationId?: string,
  ) {
    const ctx = ctxOf(actorId, tenantId, correlationId)
    const resolvedAction = action ?? (input ? "capture" : podId ? "verify" : "list")
    if (resolvedAction === "capture") return kernel().pods.capture(input ?? {}, ctx)
    if (resolvedAction === "list") return kernel().pods.list(input ?? {}, ctx)
    const id = requireValue(podId ?? input?.podId, "podId")
    if (resolvedAction === "get") return kernel().pods.get(id, ctx)
    if (resolvedAction === "verify") return kernel().pods.verify(id, ctx)
    if (resolvedAction === "dispute") {
      return kernel().pods.dispute({
        podId: id,
        reason: requireValue(reason ?? input?.reason, "reason"),
        actorId: actorId ?? input?.actorId,
      }, ctx)
    }
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: resolvedAction})
  }
}

export const LOGISTICS_MCP_TOOLS = [
  {name: "logistics.shipment", scope: "logistics:shipment", description: "Créer ou lire une expédition."},
  {name: "logistics.track", scope: "logistics:track", description: "Lire la timeline de tracking."},
  {name: "logistics.route", scope: "logistics:route", description: "Créer ou optimiser une tournée."},
  {name: "logistics.pod", scope: "logistics:pod", description: "Enregistrer ou vérifier une preuve de livraison."},
] as const
