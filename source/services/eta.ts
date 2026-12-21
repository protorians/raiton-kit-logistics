import crypto from "node:crypto"
import type {KitLogisticsKernel} from "../kernel.ts"
import type {
  Eta,
  EtaFilter,
  EtaInput,
  EtaStatus,
  EtaUpdateResult,
  OperationContext,
  Shipment,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {clamp, isIsoDate, round2} from "./support.ts"
import {defaultDistanceOracle} from "./routes.ts"

/** Estimation d'arrivée, retards, alertes et historique. */
export class EtaService {
  constructor(private readonly kernel: KitLogisticsKernel) {}

  private async requireOwn(id: string, tenant: string | null): Promise<Shipment> {
    const shipment = await this.kernel.adapter.shipments.findById(id)
    if (!shipment || (shipment.tenantId ?? null) !== tenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND, {shipmentId: id})
    }
    return shipment
  }

  async update(input: EtaInput, ctx: OperationContext = {}): Promise<EtaUpdateResult> {
    this.kernel.assertCapability("eta")
    const tenant = this.kernel.tenantOf(ctx)
    const shipmentId = String(input?.shipmentId ?? "").trim()
    const shipment = await this.requireOwn(shipmentId, tenant)
    const nowMs = input.now !== undefined ? Date.parse(input.now) : this.kernel.now()
    if (!Number.isFinite(nowMs)) {
      throw new LogisticsError(LOGISTICS_ERRORS.ETA_INVALID, {field: "now", value: input.now})
    }
    const computedAt = new Date(nowMs).toISOString()
    if (input.promisedAt !== undefined && !isIsoDate(input.promisedAt)) {
      throw new LogisticsError(LOGISTICS_ERRORS.ETA_INVALID, {field: "promisedAt", value: input.promisedAt})
    }
    const promisedAt = input.promisedAt ?? shipment.promisedDeliveryAt ?? null
    if (input.distanceKm !== undefined && (!Number.isFinite(input.distanceKm) || input.distanceKm < 0)) {
      throw new LogisticsError(LOGISTICS_ERRORS.ETA_INVALID, {field: "distanceKm", value: input.distanceKm})
    }
    const events = (await this.kernel.adapter.tracking.findMany({shipmentId: shipment.id}))
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.sequence - right.sequence)
    const latest = events[events.length - 1] ?? null
    const lastTrackingAt = latest?.occurredAt ?? shipment.lastTrackingAt ?? null
    const threshold = this.kernel.config.eta.delayThresholdMinutes

    let status: EtaStatus
    let estimatedAt: string | null = null
    let delayMinutes = 0
    let confidence = 0
    let distanceKm: number | null = null
    let reason: string | null = null
    const rule: Record<string, unknown> = {
      averageSpeedKmh: this.kernel.config.eta.averageSpeedKmh,
      handlingMinutes: this.kernel.config.eta.handlingMinutes,
      delayThresholdMinutes: threshold,
    }

    if (shipment.status === "delivered") {
      status = "delivered"
      estimatedAt = shipment.deliveredAt ?? latest?.occurredAt ?? computedAt
      confidence = 1
      distanceKm = 0
      reason = "delivered"
    } else if (shipment.status === "cancelled" || shipment.status === "returned") {
      status = "failed"
      reason = shipment.status === "cancelled" ? "shipment_cancelled" : "shipment_returned"
    } else if (shipment.status === "failed" || latest?.status === "failed" || latest?.status === "exception") {
      status = "failed"
      reason = "tracking_failed"
    } else if (!latest) {
      status = "unknown"
      reason = "missing_tracking"
    } else {
      const resolvedDistance = input.distanceKm ?? (() => {
        const origin = latest.location
        const destination = shipment.recipient
        if (
          origin && typeof origin.lat === "number" && typeof origin.lng === "number"
          && typeof destination.lat === "number" && typeof destination.lng === "number"
        ) {
          return defaultDistanceOracle(
            {lat: origin.lat, lng: origin.lng},
            {lat: destination.lat, lng: destination.lng},
          )
        }
        if (destination.postalCode || destination.city) {
          return this.kernel.config.eta.defaultDistanceKm
        }
        return this.kernel.config.eta.defaultDistanceKm
      })()
      distanceKm = round2(resolvedDistance)
      const speed = this.kernel.config.eta.averageSpeedKmh
      const travelMinutes = (distanceKm / speed) * 60 + this.kernel.config.eta.handlingMinutes
      const estimatedMs = nowMs + travelMinutes * 60_000
      estimatedAt = new Date(estimatedMs).toISOString()
      const optimisticMs = nowMs + travelMinutes * this.kernel.config.eta.windows.optimisticFactor * 60_000
      const pessimisticMs = nowMs + travelMinutes * this.kernel.config.eta.windows.pessimisticFactor * 60_000
      rule.optimisticAt = new Date(optimisticMs).toISOString()
      rule.pessimisticAt = new Date(pessimisticMs).toISOString()
      rule.distanceKm = distanceKm
      rule.travelMinutes = round2(travelMinutes)
      if (promisedAt) {
        delayMinutes = Math.max(0, Math.round((estimatedMs - Date.parse(promisedAt)) / 60_000))
      }
      const staleAfterMs = this.kernel.config.tracking.staleAfterHours * 60 * 60_000
      const ageMs = Math.max(0, nowMs - Date.parse(latest.occurredAt))
      confidence = this.kernel.config.eta.defaultConfidence
      confidence += ageMs <= staleAfterMs ? 0.1 : -0.2
      if (input.distanceKm !== undefined) confidence += 0.05
      if (latest.status === "out_for_delivery") confidence += 0.1
      confidence = round2(clamp(confidence, 0, 1))
      status = delayMinutes > threshold ? "delayed" : "on_track"
      reason = status === "delayed" ? "promised_window_exceeded" : "computed"
    }

    const nowIso = computedAt
    const eta = await this.kernel.adapter.etas.create({
      id: crypto.randomUUID(),
      tenantId: tenant,
      shipmentId: shipment.id,
      trackingNumber: shipment.trackingNumber ?? null,
      status,
      estimatedAt,
      promisedAt,
      delayMinutes,
      confidence,
      distanceKm,
      lastTrackingEventId: latest?.id ?? null,
      lastTrackingAt,
      computedAt,
      reason,
      rule,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    await this.kernel.emit("EtaUpdated", {
      etaId: eta.id,
      shipmentId: eta.shipmentId,
      trackingNumber: eta.trackingNumber,
      status: eta.status,
      estimatedAt: eta.estimatedAt,
      promisedAt: eta.promisedAt,
      delayMinutes: eta.delayMinutes,
      confidence: eta.confidence,
      reason: eta.reason,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("eta", eta.id, "eta.update", "success", {...ctx, tenantId: tenant}, {
      shipmentId: shipment.id,
      status: eta.status,
      delayMinutes: eta.delayMinutes,
      confidence: eta.confidence,
    })
    await this.kernel.realtime(`logistics.eta.${shipment.id}`, {
      type: "eta.updated",
      shipmentId: shipment.id,
      status: eta.status,
      estimatedAt: eta.estimatedAt,
      promisedAt: eta.promisedAt,
      delayMinutes: eta.delayMinutes,
      confidence: eta.confidence,
      tenantId: tenant,
    })
    await this.kernel.metric("logistics.eta.updated")

    const delayed = status === "delayed"
    if (delayed && eta.estimatedAt && eta.promisedAt) {
      const alert = {
        type: "eta.delay" as const,
        shipmentId: shipment.id,
        delayMinutes: eta.delayMinutes,
        estimatedAt: eta.estimatedAt,
        promisedAt: eta.promisedAt,
        thresholdMinutes: threshold,
      }
      await this.kernel.emit("DelayDetected", {
        ...alert,
        etaId: eta.id,
        trackingNumber: eta.trackingNumber,
      }, {...ctx, tenantId: tenant})
      await this.kernel.notify({
        type: "eta.delay",
        tenantId: tenant,
        shipmentId: shipment.id,
        trackingNumber: eta.trackingNumber,
        status: eta.status,
        payload: alert,
      })
      await this.kernel.triggerWorkflow("eta.delay", alert, {...ctx, tenantId: tenant})
      await this.kernel.audit("eta", eta.id, "eta.delay", "success", {...ctx, tenantId: tenant}, {
        shipmentId: shipment.id,
        delayMinutes: eta.delayMinutes,
        thresholdMinutes: threshold,
      })
      return {eta, delayed: true, alert}
    }
    return {eta, delayed: false}
  }

  async compute(input: EtaInput, ctx: OperationContext = {}): Promise<EtaUpdateResult> {
    return this.update(input, ctx)
  }

  async get(shipmentId: string, ctx: OperationContext = {}): Promise<Eta> {
    this.kernel.assertCapability("eta")
    const tenant = this.kernel.tenantOf(ctx)
    const shipment = await this.requireOwn(shipmentId, tenant)
    const etas = await this.kernel.adapter.etas.findMany({shipmentId: shipment.id, tenantId: tenant})
    const latest = etas.sort((left, right) => left.computedAt.localeCompare(right.computedAt) || left.id.localeCompare(right.id)).pop()
    if (!latest) throw new LogisticsError(LOGISTICS_ERRORS.ETA_NOT_FOUND, {shipmentId})
    return latest
  }

  async history(shipmentId: string, ctx: OperationContext = {}): Promise<Eta[]> {
    this.kernel.assertCapability("eta")
    const tenant = this.kernel.tenantOf(ctx)
    const shipment = await this.requireOwn(shipmentId, tenant)
    const etas = await this.kernel.adapter.etas.findMany({shipmentId: shipment.id, tenantId: tenant})
    return etas.sort((left, right) => left.computedAt.localeCompare(right.computedAt) || left.id.localeCompare(right.id))
  }

  async list(filter: EtaFilter = {}, ctx: OperationContext = {}): Promise<Eta[]> {
    this.kernel.assertCapability("eta")
    const tenant = this.kernel.tenantOf(ctx)
    const etas = await this.kernel.adapter.etas.findMany({tenantId: tenant})
    return etas
      .filter(eta => {
        if (filter.shipmentId && eta.shipmentId !== filter.shipmentId) return false
        if (filter.status && eta.status !== filter.status) return false
        return true
      })
      .sort((left, right) => left.computedAt.localeCompare(right.computedAt) || left.id.localeCompare(right.id))
  }
}
