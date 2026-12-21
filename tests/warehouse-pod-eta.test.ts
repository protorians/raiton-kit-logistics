import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {
  LOGISTICS_ERRORS,
  canonicalHash,
  type LogisticsHooks,
} from "../source/index.ts"
import {address, clean, context, createLabeledShipment, parcel, setupKernel} from "./helpers.ts"

afterEach(() => clean())

describe("warehouse", () => {
  it("manages locations, movements, stock levels, low stock, counts and movement history", async () => {
    const {kernel, adapter} = await setupKernel()
    const events: string[] = []
    kernel.on("WarehouseMovementRecorded", () => { events.push("movement") })
    const warehouse = await kernel.warehouse.create({
      code: "PARIS-1",
      name: "Entrepôt Paris",
      address: address(),
    }, context())
    expect(warehouse.code).toBe("paris-1")
    expect(warehouse.locations.map(location => location.code)).toEqual(["RECEIVING", "STORAGE", "PICKING", "SHIPPING"])
    expect(warehouse.locations.every(location => location.id)).toBe(true)
    const added = await kernel.warehouse.addLocation(warehouse.id, {code: "cold", zone: "E", type: "storage"}, context())
    expect(added.locations.some(location => location.code === "COLD")).toBe(true)
    await expect(kernel.warehouse.addLocation(warehouse.id, {code: "cold"}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.WAREHOUSE_LOCATION_CONFLICT.code,
    })
    expect((await kernel.warehouse.list(context())).length).toBe(1)
    expect((await kernel.warehouse.locations(warehouse.id, context())).length).toBe(5)

    const received = await kernel.warehouse.receive(warehouse.id, {sku: "SKU-1", quantity: 10}, context())
    expect(received.type).toBe("receive")
    expect(received.quantity).toBe(10)
    expect(received.toLocationId).toBe(warehouse.locations.find(location => location.code === "RECEIVING")?.id)
    const storage = warehouse.locations.find(location => location.code === "STORAGE")!
    const picking = warehouse.locations.find(location => location.code === "PICKING")!
    const receiving = warehouse.locations.find(location => location.code === "RECEIVING")!

    await kernel.warehouse.putaway(warehouse.id, {sku: "SKU-1", quantity: 4, fromLocationId: receiving.id, toLocationId: storage.id}, context())
    await kernel.warehouse.move(warehouse.id, {sku: "SKU-1", quantity: 2, fromLocationId: storage.id, toLocationId: picking.id}, context())
    const levels = await kernel.warehouse.levels(warehouse.id, context())
    expect(levels).toEqual([{warehouseId: warehouse.id, sku: "SKU-1", quantity: 10, reserved: 0}])
    const stock = await kernel.warehouse.stock(warehouse.id, {sku: "SKU-1"}, context())
    expect(stock.map(record => record.quantity).sort((a, b) => a - b)).toEqual([2, 2, 6])
    expect(await kernel.warehouse.stock(warehouse.id, {sku: "SKU-1", locationId: storage.id}, context())).toHaveLength(1)

    await kernel.warehouse.pick(warehouse.id, {sku: "SKU-1", quantity: 2, locationId: picking.id}, context())
    expect((await kernel.warehouse.stock(warehouse.id, {sku: "SKU-1", locationId: picking.id}, context()))[0].quantity).toBe(0)
    try {
      await kernel.warehouse.pick(warehouse.id, {sku: "SKU-1", quantity: 5, locationId: storage.id}, context())
      throw new Error("expected insufficient stock")
    } catch (error: any) {
      expect(error.code).toBe(LOGISTICS_ERRORS.WAREHOUSE_INSUFFICIENT_STOCK.code)
      expect(error.details).toMatchObject({sku: "SKU-1", requested: 5, available: 2})
    }
    await kernel.warehouse.pack(warehouse.id, {sku: "SKU-1", quantity: 1, shipmentId: "ship-1"}, context())
    await kernel.warehouse.ship(warehouse.id, {sku: "SKU-1", quantity: 1, locationId: storage.id, shipmentId: "ship-1"}, context())
    expect((await kernel.warehouse.stock(warehouse.id, {sku: "SKU-1", locationId: storage.id}, context()))[0].quantity).toBe(1)

    await kernel.warehouse.receive(warehouse.id, {sku: "SKU-LOW", quantity: 2}, context())
    const low = await kernel.warehouse.lowStock(warehouse.id, 5, context())
    expect(low).toEqual([{warehouseId: warehouse.id, sku: "SKU-LOW", quantity: 2, threshold: 5, locationId: null}])
    const lowFiltered = await kernel.warehouse.stock(warehouse.id, {lowOnly: true, threshold: 5}, context())
    expect(lowFiltered.some(record => record.sku === "SKU-LOW")).toBe(true)

    const counted = await kernel.warehouse.count(warehouse.id, {sku: "SKU-1", countedQuantity: 7, locationId: storage.id, reason: "Inventaire"}, context())
    expect(counted.type).toBe("count")
    expect((await kernel.warehouse.stock(warehouse.id, {sku: "SKU-1", locationId: storage.id}, context()))[0].quantity).toBe(7)
    const adjusted = await kernel.warehouse.adjust(warehouse.id, {sku: "SKU-1", delta: -2, locationId: storage.id, reason: "Casse"}, context())
    expect(adjusted.type).toBe("adjust")
    expect((await kernel.warehouse.stock(warehouse.id, {sku: "SKU-1", locationId: storage.id}, context()))[0].quantity).toBe(5)
    await expect(kernel.warehouse.adjust(warehouse.id, {sku: "SKU-1", delta: -100, locationId: storage.id}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.WAREHOUSE_INSUFFICIENT_STOCK.code,
    })
    const history = await kernel.warehouse.movements(warehouse.id, {}, context())
    expect(history.length).toBeGreaterThanOrEqual(9)
    expect(history[0].occurredAt <= history[history.length - 1].occurredAt).toBe(true)
    expect((await kernel.warehouse.movements(warehouse.id, {sku: "SKU-LOW"}, context())).length).toBe(1)
    expect((await kernel.warehouse.movements(warehouse.id, {shipmentId: "ship-1"}, context())).length).toBe(2)
    expect(events.length).toBeGreaterThanOrEqual(9)
    const audits = await adapter.audits.findMany()
    expect(audits.some(entry => entry.action === "warehouse.movement.pick")).toBe(true)
  })

  it("isolates locations and refuses invalid movements and unknown locations", async () => {
    const {kernel} = await setupKernel()
    const first = await kernel.warehouse.create({code: "WH-1", name: "Un", address: address()}, context())
    const second = await kernel.warehouse.create({code: "WH-2", name: "Deux", address: address()}, context())
    const foreignLocation = second.locations[0]
    await expect(kernel.warehouse.receive(first.id, {sku: "SKU", quantity: 1, toLocationId: foreignLocation.id}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.WAREHOUSE_LOCATION_NOT_FOUND.code,
    })
    await expect(kernel.warehouse.receive(first.id, {sku: "SKU", quantity: 0}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.MOVEMENT_INVALID.code,
    })
    await expect(kernel.warehouse.recordMovement(first.id, {sku: "SKU", quantity: 1, type: "count" as any}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.MOVEMENT_INVALID.code,
    })
    await expect(kernel.warehouse.recordMovement(first.id, {sku: "SKU", quantity: 1, type: "teleport" as any}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.MOVEMENT_INVALID.code,
    })
    await expect(kernel.warehouse.move(first.id, {sku: "SKU", quantity: 1, fromLocationId: first.locations[0].id, toLocationId: first.locations[0].id}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.MOVEMENT_INVALID.code,
    })
    await expect(kernel.warehouse.get("missing", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.WAREHOUSE_NOT_FOUND.code,
    })
    await expect(kernel.warehouse.addLocation(first.id, {type: "rooftop" as any}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.WAREHOUSE_INVALID.code,
    })
    await expect(kernel.warehouse.create({name: "Invalide", address: address({city: "x"})}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ADDRESS_INVALID.code,
    })
  })
})

describe("proof of delivery", () => {
  it("captures a signed delivered proof, verifies integrity and detects tampering", async () => {
    const storageCalls: string[] = []
    const complianceEvents: string[] = []
    const hooks: LogisticsHooks = {
      storage: {
        put(key) {
          storageCalls.push(key)
          return {ref: `storage://${key}`}
        },
      },
      compliance: {
        record(event) { complianceEvents.push(event.type) },
      },
    }
    const {kernel, adapter} = await setupKernel({hooks})
    const eventNames: string[] = []
    kernel.on("PodCaptured", () => { eventNames.push("captured") })
    kernel.on("PodVerified", (_name, payload) => { eventNames.push(payload.valid ? "verified" : "tampered") })
    const shipment = await createLabeledShipment({kernel, adapter, clock: undefined as any} as any)
    await expect(kernel.pods.capture({
      shipmentId: shipment.id,
      signatureRef: "sig-1",
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.POD_SHIPMENT_NOT_DELIVERED.code})
    await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "pod-delivered",
      sequence: 1,
      status: "delivered",
      occurredAt: "2026-01-02T10:00:00.000Z",
    }, context())
    const pod = await kernel.pods.capture({
      shipmentId: shipment.id,
      recipientName: "Marie Curie",
      signatureRef: "signature://marie",
      photoRef: "photo://base64",
      location: {label: "Lyon", lat: 45.76, lng: 4.83},
      timestamp: "2026-01-02T10:05:00.000Z",
      capturedBy: "driver-1",
    }, context())
    expect(pod.status).toBe("valid")
    expect(pod.signer).toBe("hmac")
    expect(pod.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(pod.signature).toMatch(/^[0-9a-f]{64}$/)
    expect(pod.photoStorageRef).toContain("pods/")
    expect(storageCalls.length).toBe(1)
    expect(storageCalls[0]).toContain("pods/global/")
    expect(complianceEvents).toContain("pod.captured")
    expect(await kernel.pods.get(pod.id, context())).toBeTruthy()
    expect((await kernel.pods.list({shipmentId: shipment.id}, context())).length).toBe(1)

    const verified = await kernel.pods.verify(pod.id, context())
    expect(verified).toMatchObject({valid: true, tampered: false, hashValid: true, signatureValid: true, signer: "hmac"})
    expect((await kernel.pods.get(pod.id, context())).status).toBe("verified")
    expect(eventNames).toEqual(["captured", "verified"])

    const tamperedPod = await kernel.pods.capture({
      shipmentId: shipment.id,
      recipientName: "Marie Curie",
      signatureRef: "signature://marie-2",
      timestamp: "2026-01-02T10:06:00.000Z",
    }, context())
    await adapter.pods.update(tamperedPod.id, {signatureRef: "signature://forged"})
    const tampered = await kernel.pods.verify(tamperedPod.id, context())
    expect(tampered.valid).toBe(false)
    expect(tampered.tampered).toBe(true)
    expect(tampered.hashValid).toBe(false)
    expect(tampered.reason).toBe("hash_mismatch")

    const resigned = await kernel.pods.capture({
      shipmentId: shipment.id,
      recipientName: "Marie Curie",
      signatureRef: "signature://marie-3",
      timestamp: "2026-01-02T10:07:00.000Z",
    }, context())
    const forgedPayload = {
      shipmentId: resigned.shipmentId,
      stopId: resigned.stopId ?? null,
      recipientName: "Mallory",
      signatureRef: resigned.signatureRef,
      photoRef: resigned.photoRef ?? null,
      timestamp: resigned.timestamp,
      location: resigned.location ?? null,
    }
    await adapter.pods.update(resigned.id, {recipientName: "Mallory", hash: canonicalHash(forgedPayload)})
    const signatureTampered = await kernel.pods.verify(resigned.id, context())
    expect(signatureTampered.valid).toBe(false)
    expect(signatureTampered.hashValid).toBe(true)
    expect(signatureTampered.signatureValid).toBe(false)
    expect(signatureTampered.reason).toBe("signature_mismatch")
    expect(eventNames).toContain("tampered")
  })

  it("accepts a delivered stop, disputes with audit and honours photo policy", async () => {
    const notifications: string[] = []
    const workflows: string[] = []
    const {kernel, adapter} = await setupKernel({
      hooks: {
        notify(notification) { notifications.push(notification.type) },
        workflow: {trigger(name) { workflows.push(name) }},
      },
    })
    const shipment = await createLabeledShipment({kernel, adapter} as any)
    const route = await kernel.routes.create({
      vehicle: {capacityKg: 50},
      driver: {name: "Driver"},
      constraints: {startAt: "2026-01-01T08:00:00.000Z"},
      stops: [{
        shipmentId: shipment.id,
        address: address(),
        timeWindow: {from: "2026-01-01T08:00:00.000Z", to: "2026-01-01T18:00:00.000Z"},
        weightKg: 1,
      }],
    }, context())
    const started = await kernel.routes.start(route.id, context())
    const stopId = started.stops[0].id
    await kernel.routes.completeStop(route.id, stopId, {outcome: "delivered"}, context())
    const pod = await kernel.pods.capture({
      shipmentId: shipment.id,
      stopId,
      signatureRef: "sig-stop",
      recipientName: "Client",
    }, context())
    expect(pod.stopId).toBe(stopId)
    const disputed = await kernel.pods.dispute({podId: pod.id, reason: "Signature contestée", actorId: "manager-1"}, context())
    expect(disputed.status).toBe("disputed")
    expect(disputed.disputes.length).toBe(1)
    expect(disputed.disputes[0]).toMatchObject({reason: "Signature contestée", status: "open", actorId: "manager-1"})
    expect(notifications).toContain("pod.disputed")
    expect(workflows).toContain("pod.dispute")
    const audits = await adapter.audits.findMany()
    expect(audits.some(entry => entry.action === "pod.dispute" && entry.actorId === "actor-1")).toBe(true)
    await expect(kernel.pods.dispute({podId: pod.id, reason: ""}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.POD_DISPUTE_INVALID.code,
    })
    await expect(kernel.pods.get("missing", context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.POD_NOT_FOUND.code})

    const {kernel: strict} = await setupKernel({config: {pod: {requirePhoto: true}}})
    const strictShipment = await createLabeledShipment({kernel: strict} as any)
    await strict.tracking.ingest({
      shipmentId: strictShipment.id,
      eventId: "strict-delivered",
      sequence: 1,
      status: "delivered",
    }, context())
    await expect(strict.pods.capture({shipmentId: strictShipment.id, signatureRef: "sig"}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.POD_INVALID.code,
    })
  })

  it("uses the vault hook when available and refuses capture without a signing key", async () => {
    const vault = {
      sign({hash}: {hash: string}) { return `vault:${hash}` },
      verify({signature, hash}: {signature: string; hash: string}) { return signature === `vault:${hash}` },
    }
    const {kernel, adapter, clock} = await setupKernel({hooks: {vault}})
    const shipment = await createLabeledShipment({kernel, adapter} as any)
    await kernel.tracking.ingest({shipmentId: shipment.id, eventId: "vault-delivered", sequence: 1, status: "delivered"}, context())
    const pod = await kernel.pods.capture({shipmentId: shipment.id, signatureRef: "sig-vault"}, context())
    expect(pod.timestamp).toBe(new Date(clock.now()).toISOString())
    expect(pod.signer).toBe("vault")
    expect(pod.signature.startsWith("vault:")).toBe(true)
    const verified = await kernel.pods.verify(pod.id, context())
    expect(verified.valid).toBe(true)
    expect(verified.signatureValid).toBe(true)
    await adapter.pods.update(pod.id, {recipientName: "Tampered"})
    expect((await kernel.pods.verify(pod.id, context())).tampered).toBe(true)

    const {kernel: noKey, adapter: noKeyAdapter} = await setupKernel({signingKey: ""})
    const other = await createLabeledShipment({kernel: noKey, adapter: noKeyAdapter} as any)
    await noKey.tracking.ingest({shipmentId: other.id, eventId: "nokey-delivered", sequence: 1, status: "delivered"}, context())
    await expect(noKey.pods.capture({shipmentId: other.id, signatureRef: "sig"}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.SECRET_MISSING.code,
    })
    expect(await noKeyAdapter.pods.count()).toBe(0)
  })
})

describe("eta", () => {
  it("computes on-track and delayed ETAs, emits alerts and keeps history", async () => {
    const notifications: any[] = []
    const workflows: string[] = []
    const {kernel, adapter, clock} = await setupKernel({
      hooks: {
        notify(notification) { notifications.push(notification) },
        workflow: {trigger(name) { workflows.push(name) }},
      },
    })
    const events: string[] = []
    kernel.on("EtaUpdated", () => { events.push("eta") })
    kernel.on("DelayDetected", () => { events.push("delay") })
    const shipment = await kernel.shipments.create({
      sender: address(),
      recipient: address({line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002", lat: 45.764, lng: 4.8357}),
      parcels: [parcel()],
      promisedDeliveryAt: "2026-01-01T12:00:00.000Z",
      createLabel: true,
    }, context())
    await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "eta-1",
      sequence: 1,
      status: "in_transit",
      location: {label: "Paris", lat: 48.8566, lng: 2.3522},
      occurredAt: "2026-01-01T00:00:00.000Z",
    }, context())
    const onTrack = await kernel.eta.get(shipment.id, context())
    expect(onTrack.status).toBe("on_track")
    expect(onTrack.delayMinutes).toBe(0)
    expect(onTrack.estimatedAt).toBeTruthy()
    expect(onTrack.confidence).toBeGreaterThan(0)
    expect(onTrack.confidence).toBeLessThanOrEqual(1)
    expect(onTrack.promisedAt).toBe("2026-01-01T12:00:00.000Z")

    clock.advance(6 * 3600)
    const delayed = await kernel.eta.update({
      shipmentId: shipment.id,
      distanceKm: 500,
      promisedAt: "2026-01-01T06:30:00.000Z",
    }, context())
    expect(delayed.delayed).toBe(true)
    expect(delayed.eta.status).toBe("delayed")
    expect(delayed.eta.delayMinutes).toBeGreaterThan(30)
    expect(delayed.alert).toMatchObject({type: "eta.delay", shipmentId: shipment.id, thresholdMinutes: 30})
    expect(notifications.some(item => item.type === "eta.delay")).toBe(true)
    expect(workflows).toContain("eta.delay")
    expect(events).toContain("delay")
    const history = await kernel.eta.history(shipment.id, context())
    expect(history.length).toBeGreaterThanOrEqual(2)
    expect((await kernel.eta.list({shipmentId: shipment.id}, context())).length).toBeGreaterThanOrEqual(2)
    expect((await kernel.eta.get(shipment.id, context())).id).toBe(delayed.eta.id)
    expect(adapter.etas).toBeTruthy()
  })

  it("handles missing, failed and delivered tracking explicitly", async () => {
    const {kernel, adapter} = await setupKernel()
    const compute = async (kernel: any, adapter: any) => {
      const shipment = await kernel.shipments.create({
        sender: address(),
        recipient: address({line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002"}),
        parcels: [parcel()],
        createLabel: true,
      }, context())
      expect(await adapter.shipments.findById(shipment.id)).toBeTruthy()
      return shipment
    }
    const missing = await compute(kernel, adapter)
    await expect(kernel.eta.get(missing.id, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ETA_NOT_FOUND.code})
    const missingResult = await kernel.eta.update({shipmentId: missing.id}, context())
    expect(missingResult.eta.status).toBe("unknown")
    expect(missingResult.eta.confidence).toBe(0)
    expect(missingResult.eta.estimatedAt).toBeNull()
    expect(missingResult.eta.reason).toBe("missing_tracking")
    expect(missingResult.delayed).toBe(false)

    const failed = await compute(kernel, adapter)
    await kernel.tracking.ingest({
      shipmentId: failed.id,
      eventId: "failed-1",
      sequence: 1,
      status: "failed",
      occurredAt: "2026-01-01T05:00:00.000Z",
    }, context())
    const failedEta = await kernel.eta.get(failed.id, context())
    expect(failedEta.status).toBe("failed")
    expect(failedEta.reason).toBe("tracking_failed")
    expect(failedEta.confidence).toBe(0)

    const delivered = await compute(kernel, adapter)
    await kernel.tracking.ingest({
      shipmentId: delivered.id,
      eventId: "delivered-1",
      sequence: 1,
      status: "delivered",
      occurredAt: "2026-01-01T05:00:00.000Z",
    }, context())
    const deliveredEta = await kernel.eta.get(delivered.id, context())
    expect(deliveredEta.status).toBe("delivered")
    expect(deliveredEta.confidence).toBe(1)
    expect(deliveredEta.delayMinutes).toBe(0)
    await expect(kernel.eta.update({shipmentId: missing.id, distanceKm: -1}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ETA_INVALID.code,
    })
    await expect(kernel.eta.update({shipmentId: missing.id, promisedAt: "bad"}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ETA_INVALID.code,
    })
    await expect(kernel.eta.update({shipmentId: "missing"}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND.code,
    })
  })
})
