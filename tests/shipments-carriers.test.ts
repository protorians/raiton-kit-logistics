import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {
  DeterministicCarrierProvider,
  LOGISTICS_ERRORS,
  LogisticsError,
  carrierWebhookSignature,
  deterministicTestLabel,
  type LogisticsHooks,
} from "../source/index.ts"
import {address, clean, context, parcel, setupKernel} from "./helpers.ts"

afterEach(() => clean())

describe("shipments", () => {
  it("validates addresses, parcels, dimensions and weights fail-closed", async () => {
    const {kernel} = await setupKernel()
    await expect(kernel.shipments.create({
      sender: address({line1: "x"}),
      recipient: address(),
      parcels: [parcel()],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ADDRESS_INVALID.code})
    await expect(kernel.shipments.create({
      sender: address(),
      recipient: address({country: "France"}),
      parcels: [parcel()],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ADDRESS_INVALID.code})
    await expect(kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.SHIPMENT_INVALID.code})
    await expect(kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel(31)],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.PARCEL_INVALID.code})
    await expect(kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [{weightKg: 1, dimensions: {lengthCm: 121, widthCm: 20, heightCm: 15}}],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.PARCEL_INVALID.code})
    await expect(kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel(0)],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.PARCEL_INVALID.code})
  })

  it("creates a shipment, generates a deterministic test label and lists it", async () => {
    const {kernel, adapter} = await setupKernel()
    const events: string[] = []
    const audits: any[] = []
    kernel.on("ShipmentCreated", () => { events.push("created") })
    kernel.on("ShipmentLabelCreated", () => { events.push("label") })
    kernel.on("AuditRecorded", (_name, payload) => { audits.push(payload) })
    const sender = address()
    const recipient = address({line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002", contactName: "Client Test"})
    const shipment = await kernel.shipments.create({
      reference: "CMD-100",
      sender,
      recipient,
      parcels: [parcel(2.5, {id: "parcel-1"}), parcel(1.5, {id: "parcel-2"})],
      options: {fragile: true, signatureRequired: true},
      promisedDeliveryAt: "2026-01-05T12:00:00.000Z",
    }, context())
    expect(shipment.status).toBe("draft")
    expect(shipment.carrierCode).toBe("fake")
    expect(shipment.service).toBe("standard")
    expect(shipment.trackingNumber).toBeNull()
    expect(shipment.label).toBeNull()
    expect(shipment.parcels.length).toBe(2)
    expect(shipment.parcels.every(item => item.status === "pending")).toBe(true)
    expect(events).toEqual(["created"])

    const labeled = await kernel.shipments.generateLabel(shipment.id, context())
    expect(labeled.status).toBe("label_created")
    expect(labeled.trackingNumber).toMatch(/^RT[0-9A-F]{12}$/)
    expect(labeled.label?.id).toMatch(/^LLAB-[0-9A-F]{12}$/)
    expect(labeled.label?.barcode).toMatch(/^RTN\d{12}$/)
    expect(labeled.label?.format).toBe("test_label")
    expect(labeled.label?.checksum).toMatch(/^[0-9a-f]{16}$/)
    expect(labeled.parcels.every(item => item.status === "label_created" && item.label?.trackingNumber === labeled.trackingNumber)).toBe(true)
    expect(events).toEqual(["created", "label"])

    const again = await kernel.shipments.generateLabel(shipment.id, context())
    expect(again.label?.id).toBe(labeled.label?.id)
    expect(events).toEqual(["created", "label"])

    const expected = deterministicTestLabel({
      carrierCode: labeled.carrierCode,
      shipmentId: labeled.id,
      service: labeled.service,
      parcels: labeled.parcels.map(item => ({id: item.id, weightKg: item.weightKg, dimensions: item.dimensions})),
    })
    expect(labeled.label?.id).toBe(expected.id)
    expect(labeled.label?.barcode).toBe(expected.barcode)

    const fetched = await kernel.shipments.get(shipment.id, context())
    expect(fetched.reference).toBe("CMD-100")
    const list = await kernel.shipments.list({search: "cmd-100"}, context())
    expect(list.length).toBe(1)
    expect((await kernel.shipments.list({status: "draft"}, context())).length).toBe(0)
    expect((await kernel.shipments.list({carrierCode: "fake"}, context())).length).toBe(1)

    const auditEntries = await adapter.audits.findMany()
    expect(auditEntries.some(entry => entry.action === "shipment.create" && entry.actorId === "actor-1" && entry.correlationId === "corr-1")).toBe(true)
    expect(auditEntries.some(entry => entry.action === "shipment.label")).toBe(true)
    expect(JSON.stringify(auditEntries)).not.toContain("10 rue de l'Expédition")
    expect(auditEntries.every(entry => entry.tenantId === null)).toBe(true)
    expect(audits.length).toBeGreaterThan(0)
  })

  it("cancels before delivery and refuses invalid state transitions", async () => {
    const {kernel, adapter} = await setupKernel()
    const events: string[] = []
    kernel.on("ShipmentCancelled", () => { events.push("cancelled") })
    const shipment = await kernel.shipments.create({
      sender: address(),
      recipient: address({line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002"}),
      parcels: [parcel()],
      createLabel: true,
    }, context())
    const cancelled = await kernel.shipments.cancel(shipment.id, "Client demande annulation", context())
    expect(cancelled.status).toBe("cancelled")
    expect(cancelled.cancelReason).toBe("Client demande annulation")
    expect(cancelled.cancelledAt).toBeTruthy()
    expect(events).toEqual(["cancelled"])
    await expect(kernel.shipments.cancel(shipment.id, "second", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.SHIPMENT_CANCELLED.code,
    })
    const other = await kernel.shipments.create({
      sender: address(),
      recipient: address({line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002"}),
      parcels: [parcel()],
      createLabel: true,
    }, context())
    await adapter.shipments.update(other.id, {status: "delivered"})
    await expect(kernel.shipments.cancel(other.id, "trop tard", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.SHIPMENT_STATE.code,
    })
    await expect(kernel.shipments.get("missing", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.SHIPMENT_NOT_FOUND.code,
    })
  })

  it("enforces shipment and parcel quotas", async () => {
    const {kernel} = await setupKernel({
      config: {quotas: {maxShipmentsPerTenant: 1, maxParcelsPerShipment: 2}},
    })
    await kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
    }, context())
    await expect(kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.QUOTA_EXCEEDED.code})
    const {kernel: other} = await setupKernel({config: {quotas: {maxParcelsPerShipment: 1}}})
    await expect(other.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel(), parcel()],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.QUOTA_EXCEEDED.code})
  })
})

describe("carriers", () => {
  it("auto-registers the default carrier and calculates tariffs deterministically", async () => {
    const {kernel} = await setupKernel()
    const carriers = await kernel.carriers.list(context())
    expect(carriers.length).toBe(1)
    expect(carriers[0].code).toBe("fake")
    expect(carriers[0].status).toBe("active")
    const standard = await kernel.carriers.calculateTariff("fake", {weightKg: 10, distanceKm: 100}, context())
    expect(standard.amount).toBe(12.52)
    expect(standard.currency).toBe("EUR")
    expect(standard.breakdown).toEqual({basePrice: 4.9, weightCharge: 7.5, distanceCharge: 0.12})
    const express = await kernel.carriers.calculateTariff("fake", {service: "express", weightKg: 10}, context())
    expect(express.amount).toBe(21.9)
    await expect(kernel.carriers.calculateTariff("fake", {service: "drone", weightKg: 1}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.CARRIER_SERVICE_UNAVAILABLE.code,
    })
    await expect(kernel.carriers.calculateTariff("fake", {weightKg: 100}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.CARRIER_SERVICE_UNAVAILABLE.code,
    })
  })

  it("registers a carrier contract, masks the webhook secret and verifies signatures", async () => {
    const {kernel, adapter} = await setupKernel()
    const events: string[] = []
    kernel.on("CarrierRegistered", () => { events.push("registered") })
    const carrier = await kernel.carriers.register({
      code: "UPS",
      name: "UPS Test",
      services: [
        {code: "Standard", name: "Standard", maxWeightKg: 25, transitDays: 2},
        {code: "Express", name: "Express", maxWeightKg: 10, transitDays: 1},
      ],
      capabilities: ["label", "booking", "tracking", "webhook"],
      tariffs: [{service: "standard", basePrice: 5, perKg: 1, currency: "EUR"}],
      webhookSecret: "super-secret-webhook-value",
    }, context())
    expect(carrier.code).toBe("ups")
    expect(carrier.status).toBe("active")
    expect(carrier.webhookSecretMasked).toContain("*")
    expect(carrier.webhookSecretMasked).not.toBe("super-secret-webhook-value")
    expect(carrier.webhookSecretHash).toBeTruthy()
    expect(JSON.stringify(carrier)).not.toContain("super-secret-webhook-value")
    expect((await adapter.carriers.findById("ups"))?.webhookSecretHash).not.toBe("super-secret-webhook-value")
    expect(events).toEqual(["registered"])
    await expect(kernel.carriers.register({
      code: "ups",
      name: "Duplicate",
      services: [{code: "standard", name: "Standard", maxWeightKg: 10, transitDays: 1}],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CARRIER_CONFLICT.code})
    await expect(kernel.carriers.register({
      code: "bad",
      name: "Bad",
      services: [],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CARRIER_INVALID.code})
    await expect(kernel.carriers.register({
      code: "bad",
      name: "Bad",
      services: [{code: "standard", name: "Standard", maxWeightKg: 10, transitDays: 1}],
      capabilities: ["telepathy" as any],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CARRIER_INVALID.code})
    await expect(kernel.carriers.register({
      code: "bad",
      name: "Bad",
      services: [{code: "standard", name: "Standard", maxWeightKg: 10, transitDays: 1}],
      tariffs: [{basePrice: -1, perKg: 1, currency: "EUR"}],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.CARRIER_INVALID.code})

    const payload = {trackingNumber: "RT123", status: "delivered"}
    const signature = carrierWebhookSignature("super-secret-webhook-value", payload)
    expect(await kernel.carriers.verifyWebhook("ups", {payload, signature, secret: "super-secret-webhook-value"}, context())).toBe(true)
    expect(await kernel.carriers.verifyWebhook("ups", {payload, signature, secret: "wrong-secret"}, context())).toBe(false)
    const tariff = await kernel.carriers.calculateTariff("ups", {service: "standard", weightKg: 2}, context())
    expect(tariff.amount).toBe(7)
  })

  it("refuses shipments and labels for a disabled carrier with a trace and audit", async () => {
    const {kernel, adapter} = await setupKernel()
    await kernel.carriers.register({
      code: "dhl",
      name: "DHL Test",
      services: [{code: "standard", name: "Standard", maxWeightKg: 20, transitDays: 2}],
      tariffs: [{service: "standard", basePrice: 3, perKg: 1, currency: "EUR"}],
    }, context())
    const draft = await kernel.shipments.create({
      sender: address(),
      recipient: address({line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002"}),
      parcels: [parcel()],
      carrierCode: "dhl",
    }, context())
    const disabled = await kernel.carriers.disable("dhl", "Contrat suspendu", context())
    expect(disabled.status).toBe("disabled")
    expect(disabled.disabledReason).toBe("Contrat suspendu")
    try {
      await kernel.shipments.create({
        sender: address(),
        recipient: address(),
        parcels: [parcel()],
        carrierCode: "dhl",
      }, context())
      throw new Error("expected refusal")
    } catch (error) {
      expect(error).toBeInstanceOf(LogisticsError)
      expect((error as LogisticsError).code).toBe(LOGISTICS_ERRORS.CARRIER_DISABLED.code)
      expect((error as LogisticsError).details?.trace).toEqual(["shipment.create", "dhl", "carrier.disabled"])
    }
    await expect(kernel.shipments.generateLabel(draft.id, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.CARRIER_DISABLED.code,
      details: {trace: ["shipment.label", "dhl", "carrier.disabled"]},
    })
    await expect(kernel.carriers.assertCarrierAvailable("dhl", "job.tracking.poll", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.CARRIER_DISABLED.code,
      details: {trace: ["job.tracking.poll", "dhl", "carrier.disabled"]},
    })
    const unchanged = await kernel.shipments.get(draft.id, context())
    expect(unchanged.status).toBe("draft")
    expect(unchanged.label).toBeNull()
    const denies = (await adapter.audits.findMany()).filter(entry => entry.decision === "deny")
    expect(denies.some(entry => entry.action === "shipment.create" && entry.resourceId === "dhl")).toBe(true)
    await expect(kernel.carriers.disable("missing", "x", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.CARRIER_NOT_FOUND.code,
    })
  })

  it("uses an injected provider, keeps deterministic fake behavior and never creates a ghost label", async () => {
    const {kernel, adapter} = await setupKernel()
    const fake = new DeterministicCarrierProvider("fake")
    fake.setPulledEvents("RTFAKE", [{status: "in_transit", sequence: 1}])
    expect(fake.pullTracking({carrierCode: "fake", trackingNumber: "RTFAKE"})).toEqual([{status: "in_transit", sequence: 1}])
    expect(fake.pullTracking({carrierCode: "fake", trackingNumber: "OTHER"})).toEqual([])
    const booking = await fake.book({
      carrierCode: "fake",
      shipmentId: "ship-1",
      service: "standard",
      parcels: [{id: "p1", weightKg: 1, dimensions: {lengthCm: 10, widthCm: 10, heightCm: 10}}],
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    expect(booking.status).toBe("booked")
    expect(booking.label.id).toBe(fake.createLabel({
      carrierCode: "fake",
      shipmentId: "ship-1",
      service: "standard",
      parcels: [{id: "p1", weightKg: 1, dimensions: {lengthCm: 10, widthCm: 10, heightCm: 10}}],
      createdAt: "2026-01-01T00:00:00.000Z",
    }).id)

    await kernel.carriers.register({
      code: "broken",
      name: "Broken",
      services: [{code: "standard", name: "Standard", maxWeightKg: 20, transitDays: 2}],
    }, context())
    kernel.carriers.registerProvider("broken", {
      code: "broken",
      async book() {
        throw new Error("provider offline")
      },
    })
    const shipment = await kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
      carrierCode: "broken",
    }, context())
    await expect(kernel.shipments.generateLabel(shipment.id, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.CARRIER_UNAVAILABLE.code,
      details: {trace: ["shipment.label", "broken", "provider.error"]},
    })
    const afterFailure = await kernel.shipments.get(shipment.id, context())
    expect(afterFailure.status).toBe("draft")
    expect(afterFailure.label).toBeNull()
    expect(await adapter.shipments.findById(shipment.id)).toBeTruthy()

    await kernel.carriers.register({
      code: "custom",
      name: "Custom",
      services: [{code: "standard", name: "Standard", maxWeightKg: 20, transitDays: 2}],
    }, context())
    kernel.carriers.registerProvider("custom", {
      code: "custom",
      createLabel(request) {
        return {
          id: `CUSTOM-${request.shipmentId.slice(0, 4)}`,
          barcode: "CUSTOMBARCODE",
          trackingNumber: "CUSTOMTRACK01",
          checksum: "customchecksum",
          carrierCode: "custom",
          format: "test_label",
        }
      },
    })
    const custom = await kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
      carrierCode: "custom",
      createLabel: true,
    }, context())
    expect(custom.label?.id.startsWith("CUSTOM-")).toBe(true)
    expect(custom.trackingNumber).toBe("CUSTOMTRACK01")
  })

  it("invokes search hooks without leaking addresses", async () => {
    const indexed: Array<Record<string, unknown>> = []
    const hooks: LogisticsHooks = {
      search: {
        index(_collection, _id, document) {
          indexed.push(document)
        },
      },
    }
    const {kernel} = await setupKernel({hooks})
    await kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
    }, context())
    expect(indexed.length).toBe(1)
    expect(indexed[0].status).toBe("draft")
    expect(JSON.stringify(indexed[0])).not.toContain("10 rue")
    expect(JSON.stringify(indexed[0])).not.toContain("depot@example.test")
  })
})
