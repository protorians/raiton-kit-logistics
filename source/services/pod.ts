import crypto from "node:crypto"
import type {KitLogisticsKernel} from "../kernel.ts"
import type {
  OperationContext,
  PodCaptureInput,
  PodDispute,
  PodDisputeInput,
  PodFilter,
  PodVerifyResult,
  ProofOfDelivery,
  Shipment,
  Stop,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {canonicalHash, hmacSha256, isIsoDate, safeEqual, sanitizeSecrets} from "./support.ts"

interface PodPayload {
  shipmentId: string
  stopId: string | null
  recipientName: string | null
  signatureRef: string
  photoRef: string | null
  timestamp: string
  location: Record<string, unknown> | null
}

function podPayload(input: PodPayload): PodPayload {
  return {
    shipmentId: input.shipmentId,
    stopId: input.stopId ?? null,
    recipientName: input.recipientName ?? null,
    signatureRef: input.signatureRef,
    photoRef: input.photoRef ?? null,
    timestamp: input.timestamp,
    location: input.location ?? null,
  }
}

/** Preuves de livraison signées, vérifiables et contestables. */
export class PodService {
  constructor(private readonly kernel: KitLogisticsKernel) {}

  private async requireOwn(id: string, tenant: string | null): Promise<ProofOfDelivery> {
    const pod = await this.kernel.adapter.pods.findById(id)
    if (!pod || (pod.tenantId ?? null) !== tenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_NOT_FOUND, {podId: id})
    }
    return pod
  }

  private async findDeliveredStop(shipment: Shipment, stopId: string | undefined, tenant: string | null): Promise<{routeId: string; stop: Stop} | null> {
    const routes = await this.kernel.adapter.routes.findMany({tenantId: tenant})
    if (stopId) {
      for (const route of routes) {
        const stop = route.stops.find(item => item.id === stopId)
        if (!stop) continue
        if (stop.shipmentId && stop.shipmentId !== shipment.id) {
          throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {
            field: "stopId",
            hint: "L'arrêt n'appartient pas à cette expédition.",
          })
        }
        return {routeId: route.id, stop}
      }
      throw new LogisticsError(LOGISTICS_ERRORS.STOP_NOT_FOUND, {stopId})
    }
    for (const route of routes) {
      const stop = route.stops.find(item =>
        item.shipmentId === shipment.id && item.status === "completed" && item.result?.outcome === "delivered",
      )
      if (stop) return {routeId: route.id, stop}
    }
    return null
  }

  async capture(input: PodCaptureInput, ctx: OperationContext = {}): Promise<ProofOfDelivery> {
    this.kernel.assertCapability("pod")
    const tenant = this.kernel.tenantOf(ctx)
    if (!input || typeof input !== "object") {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {field: "body"})
    }
    const shipmentId = String(input.shipmentId ?? "").trim()
    const shipment = await this.kernel.adapter.shipments.findById(shipmentId)
    if (!shipment || (shipment.tenantId ?? null) !== tenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND, {shipmentId})
    }
    const signatureRef = String(input.signatureRef ?? "").trim()
    if (!signatureRef) {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {field: "signatureRef", hint: "Une référence de signature est requise."})
    }
    const photoRef = input.photoRef !== undefined ? String(input.photoRef).trim() : undefined
    if (this.kernel.config.pod.requirePhoto && !photoRef) {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {field: "photoRef", hint: "Une photo est requise par la politique POD."})
    }
    const deliveredStop = await this.findDeliveredStop(shipment, input.stopId, tenant)
    const stopDelivered = Boolean(
      deliveredStop
      && deliveredStop.stop.status === "completed"
      && deliveredStop.stop.result?.outcome === "delivered",
    )
    if (shipment.status !== "delivered" && !stopDelivered) {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_SHIPMENT_NOT_DELIVERED, {
        shipmentId: shipment.id,
        status: shipment.status,
        stopId: input.stopId ?? null,
      })
    }
    const timestamp = input.timestamp ?? this.kernel.iso()
    if (!isIsoDate(timestamp)) {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {field: "timestamp", value: input.timestamp})
    }
    const normalizedTimestamp = new Date(Date.parse(timestamp)).toISOString()
    const recipientName = input.recipientName ? String(input.recipientName).trim() : null
    const location = input.location
      ? sanitizeSecrets({
          ...(input.location.label ? {label: String(input.location.label)} : {}),
          ...(input.location.lat !== undefined ? {lat: input.location.lat} : {}),
          ...(input.location.lng !== undefined ? {lng: input.location.lng} : {}),
        })
      : null
    let photoStorageRef: string | null = null
    if (photoRef && this.kernel.hooks.storage?.put) {
      try {
        const stored = await this.kernel.hooks.storage.put(
          `pods/${tenant ?? "global"}/${shipment.id}/${crypto.randomUUID()}`,
          photoRef,
          {contentType: "image/jpeg", classification: "pod"},
        )
        photoStorageRef = stored?.ref ?? null
      } catch (error: any) {
        await this.kernel.audit("proof_of_delivery", shipment.id, "pod.capture", "failure", {...ctx, tenantId: tenant}, {
          reason: "storage_failed",
        })
        throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {
          field: "photoRef",
          reason: "storage_failed",
          cause: error?.message ?? String(error),
        })
      }
    }
    const payload = podPayload({
      shipmentId: shipment.id,
      stopId: deliveredStop?.stop.id ?? input.stopId ?? null,
      recipientName,
      signatureRef,
      photoRef: photoRef ?? null,
      timestamp: normalizedTimestamp,
      location,
    })
    const hash = canonicalHash(payload)
    let signature: string
    let signer: "vault" | "hmac"
    if (this.kernel.hooks.vault?.sign) {
      try {
        signature = String(await this.kernel.hooks.vault.sign({
          payload: payload as unknown as Record<string, unknown>,
          hash,
          tenantId: tenant,
          purpose: "proof-of-delivery",
        }))
      } catch (error: any) {
        throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {
          reason: "vault_sign_failed",
          cause: error?.message ?? String(error),
        })
      }
      if (!signature) throw new LogisticsError(LOGISTICS_ERRORS.POD_INVALID, {reason: "vault_sign_empty"})
      signer = "vault"
    } else {
      const key = this.kernel.requireSigningKey()
      signature = hmacSha256(key, hash)
      signer = "hmac"
    }
    const now = this.kernel.iso()
    const pod = await this.kernel.adapter.pods.create({
      id: crypto.randomUUID(),
      tenantId: tenant,
      shipmentId: shipment.id,
      stopId: deliveredStop?.stop.id ?? input.stopId ?? null,
      recipientName,
      signatureRef,
      photoRef: photoRef ?? null,
      photoStorageRef,
      timestamp: normalizedTimestamp,
      location,
      hash,
      signature,
      signer,
      capturedBy: input.capturedBy ?? ctx.actorId ?? null,
      status: "valid",
      disputes: [],
      verifiedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    await this.kernel.emit("PodCaptured", {
      podId: pod.id,
      shipmentId: pod.shipmentId,
      stopId: pod.stopId,
      signer: pod.signer,
      timestamp: pod.timestamp,
      hasPhoto: Boolean(pod.photoRef),
      hash: pod.hash,
      recipientName: pod.recipientName ? "***" : null,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("proof_of_delivery", pod.id, "pod.capture", "success", {...ctx, tenantId: tenant}, {
      shipmentId: pod.shipmentId,
      stopId: pod.stopId,
      signer: pod.signer,
      hasPhoto: Boolean(pod.photoRef),
    })
    await this.kernel.complianceRecord({
      type: "pod.captured",
      tenantId: tenant,
      resource: "proof_of_delivery",
      resourceId: pod.id,
      retentionDays: this.kernel.config.pod.retentionDays,
      payload: {shipmentId: pod.shipmentId, signer: pod.signer},
    })
    await this.kernel.metric("logistics.pods.captured")
    return pod
  }

  async get(id: string, ctx: OperationContext = {}): Promise<ProofOfDelivery> {
    this.kernel.assertCapability("pod")
    const tenant = this.kernel.tenantOf(ctx)
    return this.requireOwn(id, tenant)
  }

  async list(filter: PodFilter = {}, ctx: OperationContext = {}): Promise<ProofOfDelivery[]> {
    this.kernel.assertCapability("pod")
    const tenant = this.kernel.tenantOf(ctx)
    const pods = await this.kernel.adapter.pods.findMany({tenantId: tenant})
    return pods
      .filter(pod => {
        if (filter.shipmentId && pod.shipmentId !== filter.shipmentId) return false
        if (filter.status && pod.status !== filter.status) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  }

  async verify(id: string, ctx: OperationContext = {}): Promise<PodVerifyResult> {
    this.kernel.assertCapability("pod")
    const tenant = this.kernel.tenantOf(ctx)
    const pod = await this.requireOwn(id, tenant)
    const now = this.kernel.iso()
    const payload = podPayload({
      shipmentId: pod.shipmentId,
      stopId: pod.stopId ?? null,
      recipientName: pod.recipientName ?? null,
      signatureRef: pod.signatureRef,
      photoRef: pod.photoRef ?? null,
      timestamp: pod.timestamp,
      location: (pod.location as Record<string, unknown> | null | undefined) ?? null,
    })
    const recomputedHash = canonicalHash(payload)
    const hashValid = safeEqual(recomputedHash, pod.hash)
    let signatureValid = false
    let reason: string | undefined
    if (pod.signer === "vault") {
      if (this.kernel.hooks.vault?.verify) {
        try {
          signatureValid = Boolean(await this.kernel.hooks.vault.verify({
            payload: payload as unknown as Record<string, unknown>,
            hash: pod.hash,
            signature: pod.signature,
            tenantId: tenant,
          }))
        } catch {
          signatureValid = false
        }
      } else {
        signatureValid = hashValid
      }
    } else {
      try {
        const key = this.kernel.requireSigningKey()
        signatureValid = safeEqual(hmacSha256(key, pod.hash), pod.signature)
      } catch {
        signatureValid = false
      }
    }
    const valid = hashValid && signatureValid
    const tampered = !valid
    if (!hashValid) reason = "hash_mismatch"
    else if (!signatureValid) reason = "signature_mismatch"
    if (valid && pod.status === "valid") {
      await this.kernel.adapter.pods.update(pod.id, {status: "verified", verifiedAt: now, updatedAt: now})
    }
    else if (valid) {
      await this.kernel.adapter.pods.update(pod.id, {verifiedAt: now, updatedAt: now})
    }
    const result: PodVerifyResult = {
      podId: pod.id,
      valid,
      tampered,
      hashValid,
      signatureValid,
      signer: pod.signer,
      verifiedAt: now,
      ...(reason ? {reason} : {}),
    }
    await this.kernel.emit("PodVerified", {
      podId: pod.id,
      shipmentId: pod.shipmentId,
      valid,
      tampered,
      hashValid,
      signatureValid,
      signer: pod.signer,
      reason: reason ?? null,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("proof_of_delivery", pod.id, "pod.verify", valid ? "success" : "deny", {...ctx, tenantId: tenant}, {
      shipmentId: pod.shipmentId,
      valid,
      hashValid,
      signatureValid,
      reason: reason ?? null,
    })
    if (!valid) {
      await this.kernel.triggerWorkflow("pod.tampered", {
        podId: pod.id,
        shipmentId: pod.shipmentId,
        reason: reason ?? "integrity_failed",
      }, {...ctx, tenantId: tenant})
    }
    return result
  }

  async dispute(input: PodDisputeInput, ctx: OperationContext = {}): Promise<ProofOfDelivery> {
    this.kernel.assertCapability("pod")
    const tenant = this.kernel.tenantOf(ctx)
    if (!input || typeof input !== "object") {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_DISPUTE_INVALID, {field: "body"})
    }
    const pod = await this.requireOwn(String(input.podId ?? ""), tenant)
    const reason = String(input.reason ?? "").trim()
    if (!reason) {
      throw new LogisticsError(LOGISTICS_ERRORS.POD_DISPUTE_INVALID, {field: "reason", hint: "Un motif de contestation est requis."})
    }
    const now = this.kernel.iso()
    const dispute: PodDispute = {
      id: crypto.randomUUID(),
      reason,
      status: "open",
      actorId: input.actorId ?? ctx.actorId ?? null,
      createdAt: now,
      resolvedAt: null,
      resolution: null,
    }
    const updated = await this.kernel.adapter.pods.update(pod.id, {
      status: "disputed",
      disputes: [...pod.disputes, dispute],
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.POD_NOT_FOUND, {podId: pod.id})
    await this.kernel.emit("PodDisputed", {
      podId: updated.id,
      shipmentId: updated.shipmentId,
      disputeId: dispute.id,
      reason: dispute.reason,
      actorId: dispute.actorId,
      status: dispute.status,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("proof_of_delivery", updated.id, "pod.dispute", "success", {...ctx, tenantId: tenant}, {
      shipmentId: updated.shipmentId,
      disputeId: dispute.id,
      reason: dispute.reason,
      actorId: dispute.actorId,
    })
    await this.kernel.notify({
      type: "pod.disputed",
      tenantId: tenant,
      shipmentId: updated.shipmentId,
      status: updated.status,
      payload: {podId: updated.id, disputeId: dispute.id},
    })
    await this.kernel.triggerWorkflow("pod.dispute", {
      podId: updated.id,
      shipmentId: updated.shipmentId,
      disputeId: dispute.id,
      reason: dispute.reason,
    }, {...ctx, tenantId: tenant})
    await this.kernel.metric("logistics.pods.disputed")
    return updated
  }
}
