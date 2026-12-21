import {defineTool} from "raiton/framework"
import {KitLogisticsRuntime} from "../kernel.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import type {OperationContext} from "../types.ts"

function kernel() {
  return KitLogisticsRuntime.require()
}

function ctxOf(input: Record<string, any>): OperationContext {
  return {
    actorId: (input.actorId as string | undefined) ?? "agent",
    tenantId: (input.tenantId as string | undefined) ?? null,
    correlationId: (input.correlationId as string | undefined) ?? null,
  }
}

/**
 * Agent tools exposed when @raiton/agents or @raiton/ai is active.
 *
 * They are thin adapters over the same kernel services as REST/MCP/CLI and
 * never delegate logistics decisions to a model.
 */
export const logisticsShipmentTool = defineTool({
  name: "logistics.shipment",
  description: "Créer, lire, lister, étiqueter ou annuler une expédition.",
  scopes: ["logistics:shipment"],
  inputSchema: {
    type: "object",
    properties: {
      action: {type: "string"},
      shipmentId: {type: "string"},
      input: {type: "object"},
      reason: {type: "string"},
      actorId: {type: "string"},
      tenantId: {type: "string"},
      correlationId: {type: "string"},
    },
  },
  async execute(input) {
    const payload = input as Record<string, any>
    const ctx = ctxOf(payload)
    const action = String(payload.action ?? (payload.input ? "create" : payload.shipmentId ? "get" : "list"))
    if (action === "create") return kernel().shipments.create(payload.input ?? {}, ctx)
    if (action === "list") return kernel().shipments.list(payload.input ?? {}, ctx)
    if (action === "label") return kernel().shipments.generateLabel(String(payload.shipmentId ?? ""), ctx)
    if (action === "cancel") return kernel().shipments.cancel(String(payload.shipmentId ?? ""), payload.reason, ctx)
    if (action === "get") return kernel().shipments.get(String(payload.shipmentId ?? ""), ctx)
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: action})
  },
})

export const logisticsTrackTool = defineTool({
  name: "logistics.track",
  description: "Lire la timeline de suivi ou ingérer un événement vérifié.",
  scopes: ["logistics:track"],
  inputSchema: {
    type: "object",
    properties: {
      action: {type: "string"},
      shipmentId: {type: "string"},
      trackingNumber: {type: "string"},
      event: {type: "object"},
      actorId: {type: "string"},
      tenantId: {type: "string"},
    },
  },
  async execute(input) {
    const payload = input as Record<string, any>
    const ctx = ctxOf(payload)
    if (payload.action === "ingest" || payload.event) {
      return kernel().tracking.ingest(payload.event ?? payload, ctx)
    }
    const identifier = payload.shipmentId ?? payload.trackingNumber
    if (!identifier) throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "shipmentId"})
    return kernel().tracking.timeline(String(identifier), ctx)
  },
})

export const logisticsRouteTool = defineTool({
  name: "logistics.route",
  description: "Créer, lister, optimiser, démarrer ou clôturer une tournée.",
  scopes: ["logistics:route"],
  inputSchema: {
    type: "object",
    properties: {
      action: {type: "string"},
      routeId: {type: "string"},
      input: {type: "object"},
      actorId: {type: "string"},
      tenantId: {type: "string"},
    },
  },
  async execute(input) {
    const payload = input as Record<string, any>
    const ctx = ctxOf(payload)
    const action = String(payload.action ?? (payload.input ? "create" : payload.routeId ? "get" : "list"))
    if (action === "create") return kernel().routes.create(payload.input ?? {}, ctx)
    if (action === "list") return kernel().routes.list(payload.input ?? {}, ctx)
    const routeId = String(payload.routeId ?? payload.input?.routeId ?? "")
    if (action === "get") return kernel().routes.get(routeId, ctx)
    if (action === "optimize") return kernel().routes.optimize(routeId, ctx)
    if (action === "start") return kernel().routes.start(routeId, ctx)
    if (action === "complete") return kernel().routes.complete(routeId, ctx)
    if (action === "reorder") return kernel().routes.reorder(routeId, payload.input?.stopIds ?? payload.input ?? [], ctx)
    if (action === "completeStop") {
      return kernel().routes.completeStop(routeId, String(payload.input?.stopId ?? ""), {
        outcome: payload.input?.outcome,
        note: payload.input?.note,
      }, ctx)
    }
    if (action === "exception") {
      return kernel().routes.exception(routeId, String(payload.input?.stopId ?? ""), {
        code: String(payload.input?.code ?? ""),
        reason: String(payload.input?.reason ?? ""),
      }, ctx)
    }
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: action})
  },
})

export const logisticsPodTool = defineTool({
  name: "logistics.pod",
  description: "Enregistrer, vérifier ou contester une preuve de livraison.",
  scopes: ["logistics:pod"],
  destructive: false,
  inputSchema: {
    type: "object",
    properties: {
      action: {type: "string"},
      podId: {type: "string"},
      input: {type: "object"},
      reason: {type: "string"},
      actorId: {type: "string"},
      tenantId: {type: "string"},
    },
  },
  async execute(input) {
    const payload = input as Record<string, any>
    const ctx = ctxOf(payload)
    const action = String(payload.action ?? (payload.input ? "capture" : payload.podId ? "verify" : "list"))
    if (action === "capture") return kernel().pods.capture(payload.input ?? {}, ctx)
    if (action === "list") return kernel().pods.list(payload.input ?? {}, ctx)
    const podId = String(payload.podId ?? payload.input?.podId ?? "")
    if (action === "get") return kernel().pods.get(podId, ctx)
    if (action === "verify") return kernel().pods.verify(podId, ctx)
    if (action === "dispute") {
      return kernel().pods.dispute({
        podId,
        reason: String(payload.reason ?? payload.input?.reason ?? ""),
        actorId: payload.actorId,
      }, ctx)
    }
    throw new LogisticsError(LOGISTICS_ERRORS.VALIDATION_FAILED, {field: "action", value: action})
  },
})

export const LOGISTICS_AGENT_TOOLS = [
  logisticsShipmentTool,
  logisticsTrackTool,
  logisticsRouteTool,
  logisticsPodTool,
] as const
