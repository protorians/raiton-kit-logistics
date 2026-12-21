import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {
  LOGISTICS_ERRORS,
  LogisticsError,
  carrierWebhookSignature,
  type LogisticsHooks,
} from "../source/index.ts"
import {address, clean, context, createLabeledShipment, parcel, setupKernel} from "./helpers.ts"

afterEach(() => clean())

describe("tracking", () => {
  it("ingests idempotently, sorts the timeline and updates shipment status with hooks", async () => {
    const notifications: any[] = []
    const broadcasts: any[] = []
    const indexed: any[] = []
    const hooks: LogisticsHooks = {
      notify(notification) { notifications.push(notification) },
      realtime: {broadcast(channel, payload) { broadcasts.push({channel, payload}) }},
      search: {index(collection, id, document) { indexed.push({collection, id, document}) }},
    }
    const {kernel, adapter, clock} = await setupKernel({hooks})
    const events: string[] = []
    kernel.on("TrackingEventIngested", () => { events.push("ingested") })
    kernel.on("TrackingStatusChanged", () => { events.push("status") })
    const shipment = await createLabeledShipment({
      kernel,
      adapter,
      clock,
    })
    const base = "2026-01-01T10:00:00.000Z"
    const first = await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "evt-1",
      sequence: 1,
      status: "in_transit",
      description: "Colis pris en charge",
      location: {label: "Paris", lat: 48.85, lng: 2.35},
      occurredAt: "2026-01-01T10:00:00.000Z",
      source: "import",
    }, context())
    expect(first.created).toBe(true)
    expect(first.duplicate).toBe(false)
    expect(first.statusChanged).toBe(true)
    expect(first.previousStatus).toBe("label_created")
    expect(first.shipment.status).toBe("in_transit")
    expect(first.event.trackingNumber).toBe(shipment.trackingNumber!)
    expect(first.event.carrierCode).toBe("fake")
    expect(events).toEqual(["ingested", "status"])

    const duplicateId = await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "evt-1",
      sequence: 9,
      status: "delivered",
      occurredAt: "2026-01-01T12:00:00.000Z",
    }, context())
    expect(duplicateId.duplicate).toBe(true)
    expect(duplicateId.created).toBe(false)
    expect(duplicateId.event.id).toBe(first.event.id)
    expect(events).toEqual(["ingested", "status"])

    const duplicateSequence = await kernel.tracking.ingest({
      trackingNumber: shipment.trackingNumber!,
      eventId: "evt-other",
      sequence: 1,
      status: "delivered",
      occurredAt: "2026-01-01T12:00:00.000Z",
    }, context())
    expect(duplicateSequence.duplicate).toBe(true)
    expect(await adapter.tracking.count()).toBe(1)

    const second = await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "evt-2",
      sequence: 3,
      status: "out_for_delivery",
      occurredAt: "2026-01-01T14:00:00.000Z",
    }, context())
    expect(second.statusChanged).toBe(true)
    expect(second.shipment.status).toBe("out_for_delivery")

    const outOfSequence = kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "evt-late",
      sequence: 2,
      status: "out_for_delivery",
      occurredAt: "2026-01-01T11:00:00.000Z",
    }, context())
    await expect(outOfSequence).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_OUT_OF_SEQUENCE.code})
    const timeline = await kernel.tracking.timeline(shipment.id, context())
    expect(timeline.events.length).toBe(2)
    expect(timeline.events.map(event => event.sequence)).toEqual([1, 3])
    expect(timeline.status).toBe("out_for_delivery")
    expect(timeline.trackingNumber).toBe(shipment.trackingNumber!)

    const delivered = await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "evt-3",
      sequence: 4,
      status: "delivered",
      occurredAt: "2026-01-01T16:00:00.000Z",
      source: "webhook",
    }, context())
    expect(delivered.shipment.status).toBe("delivered")
    expect(delivered.shipment.deliveredAt).toBe("2026-01-01T16:00:00.000Z")
    expect(notifications.some(item => item.type === "tracking.status.changed" && item.status === "delivered")).toBe(true)
    expect(broadcasts.some(item => item.channel === `logistics.tracking.${shipment.id}`)).toBe(true)
    expect(indexed.some(item => item.collection === "shipments" && item.document.status === "delivered")).toBe(true)

    const backward = kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "evt-4",
      sequence: 5,
      status: "in_transit",
      occurredAt: "2026-01-01T17:00:00.000Z",
    }, context())
    await expect(backward).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_OUT_OF_SEQUENCE.code})
    expect((await kernel.tracking.timeline(shipment.trackingNumber!, context())).status).toBe("delivered")

    const byTracking = await kernel.tracking.timeline(shipment.trackingNumber!, context())
    expect(byTracking.events.length).toBe(3)
    const listed = await kernel.tracking.list({shipmentId: shipment.id, status: "delivered"}, context())
    expect(listed.length).toBe(1)
    const fetched = await kernel.tracking.get(first.event.id, context())
    expect(fetched.externalEventId).toBe("evt-1")
    await expect(kernel.tracking.get("missing", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.TRACKING_NOT_FOUND.code,
    })
    expect(base).toBeTruthy()
  })

  it("sorts the timeline by occurrence time and handles unknown shipments and invalid events", async () => {
    const {kernel} = await setupKernel()
    const shipment = await createLabeledShipment({kernel} as any)
    await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "late-seq-1",
      sequence: 1,
      status: "in_transit",
      occurredAt: "2026-01-02T10:00:00.000Z",
    }, context())
    await kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "early-seq-2",
      sequence: 2,
      status: "out_for_delivery",
      occurredAt: "2026-01-02T09:00:00.000Z",
    }, context())
    const timeline = await kernel.tracking.timeline(shipment.id, context())
    expect(timeline.events.map(event => event.externalEventId)).toEqual(["early-seq-2", "late-seq-1"])

    await expect(kernel.tracking.ingest({
      trackingNumber: "RTDOESNOTEXIST",
      status: "in_transit",
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_UNKNOWN_SHIPMENT.code})
    await expect(kernel.tracking.ingest({
      shipmentId: shipment.id,
      status: "teleported",
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_EVENT_INVALID.code})
    await expect(kernel.tracking.ingest({
      shipmentId: shipment.id,
      carrierCode: "other",
      status: "in_transit",
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_EVENT_INVALID.code})
    await expect(kernel.tracking.ingest({
      shipmentId: shipment.id,
      status: "in_transit",
      occurredAt: "not-a-date",
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.TRACKING_EVENT_INVALID.code})
  })

  it("verifies webhook signatures when a carrier secret is configured", async () => {
    const {kernel} = await setupKernel()
    await kernel.carriers.register({
      code: "hook",
      name: "Hook Carrier",
      services: [{code: "standard", name: "Standard", maxWeightKg: 20, transitDays: 2}],
      capabilities: ["label", "booking", "tracking", "webhook"],
      webhookSecret: "test-logistics-webhook-secret",
    }, context())
    const shipment = await kernel.shipments.create({
      sender: address(),
      recipient: address(),
      parcels: [parcel()],
      carrierCode: "hook",
      createLabel: true,
    }, context())
    const payload = {
      events: [{
        shipmentId: shipment.id,
        eventId: "hook-evt-1",
        sequence: 1,
        status: "in_transit",
        occurredAt: "2026-01-03T10:00:00.000Z",
      }],
    }
    await expect(kernel.tracking.ingestWebhook("hook", payload, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.TRACKING_EVENT_INVALID.code,
      details: {reason: "signature_required"},
    })
    await expect(kernel.tracking.ingestWebhook("hook", payload, context(), "bad-signature")).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.TRACKING_EVENT_INVALID.code,
      details: {reason: "invalid_signature"},
    })
    const signature = carrierWebhookSignature("test-logistics-webhook-secret", payload)
    const results = await kernel.tracking.ingestWebhook("hook", payload, context(), signature)
    expect(results.length).toBe(1)
    expect(results[0].created).toBe(true)
    expect(results[0].shipment.status).toBe("in_transit")
    const again = await kernel.tracking.ingestWebhook("hook", payload, context(), signature)
    expect(again[0].duplicate).toBe(true)
    await expect(kernel.tracking.ingestWebhook("fake", {events: []}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.TRACKING_EVENT_INVALID.code,
    })
  })

  it("enforces the tracking event quota and ingests batches", async () => {
    const {kernel} = await setupKernel({config: {quotas: {maxTrackingEventsPerShipment: 1}}})
    const shipment = await createLabeledShipment({kernel} as any)
    const results = await kernel.tracking.ingestMany([
      {shipmentId: shipment.id, eventId: "batch-1", sequence: 1, status: "in_transit"},
    ], context())
    expect(results.length).toBe(1)
    await expect(kernel.tracking.ingest({
      shipmentId: shipment.id,
      eventId: "batch-2",
      sequence: 2,
      status: "out_for_delivery",
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.QUOTA_EXCEEDED.code})
  })
})

describe("routes", () => {
  const window = {from: "2026-01-01T08:00:00.000Z", to: "2026-01-01T20:00:00.000Z"}

  it("optimizes deterministically with an injectable oracle and respects time windows", async () => {
    const {kernel} = await setupKernel()
    kernel.routes.setDistanceOracle((from, to) => Math.abs((from.lat ?? 0) - (to.lat ?? 0)) * 10)
    const depot = address({lat: 0, lng: 0})
    const makeRoute = (idA: string, idB: string) => kernel.routes.create({
      vehicle: {capacityKg: 100},
      driver: {name: "Chauffeur"},
      constraints: {maxStops: 5, maxWeightKg: 100, maxDurationMinutes: 480, startAt: "2026-01-01T08:00:00.000Z"},
      depotAddress: depot,
      stops: [
        {
          id: idA,
          address: address({lat: 0.5, lng: 0, city: "Proche", postalCode: "75001"}),
          timeWindow: {from: "2026-01-01T12:00:00.000Z", to: "2026-01-01T13:00:00.000Z"},
          weightKg: 1,
        },
        {
          id: idB,
          address: address({lat: 2, lng: 0, city: "Loin", postalCode: "69001"}),
          timeWindow: {from: "2026-01-01T08:00:00.000Z", to: "2026-01-01T09:00:00.000Z"},
          weightKg: 1,
        },
      ],
    }, context())
    const route = await makeRoute("stop-a", "stop-b")
    const optimized = await kernel.routes.optimize(route.id, context())
    expect(optimized.status).toBe("planned")
    expect(optimized.optimizedAt).toBeTruthy()
    expect(optimized.stops.map(stop => stop.id)).toEqual(["stop-b", "stop-a"])
    expect(optimized.stops.map(stop => stop.sequence)).toEqual([1, 2])
    expect((optimized.metadata as any).optimization.distanceKm).toBe(35)
    expect((optimized.metadata as any).optimization.algorithm).toBe("nearest")

    const second = await makeRoute("stop-a", "stop-b")
    const optimizedAgain = await kernel.routes.optimize(second.id, context())
    expect(optimizedAgain.stops.map(stop => stop.id)).toEqual(["stop-b", "stop-a"])

    const tie = await kernel.routes.create({
      vehicle: {capacityKg: 100},
      driver: {name: "Chauffeur"},
      constraints: {maxStops: 5, maxWeightKg: 100, maxDurationMinutes: 480, startAt: "2026-01-01T08:00:00.000Z"},
      stops: [
        {id: "stop-z", address: address({lat: 1, lng: 0, postalCode: "10000"}), timeWindow: window, weightKg: 1},
        {id: "stop-a", address: address({lat: 1, lng: 0, postalCode: "10000"}), timeWindow: window, weightKg: 1},
      ],
    }, context())
    const tied = await kernel.routes.optimize(tie.id, context())
    expect(tied.stops.map(stop => stop.id)).toEqual(["stop-a", "stop-z"])
  })

  it("supports reorder, assignment, start, stop completion, exception and completion lifecycle", async () => {
    const {kernel} = await setupKernel()
    const events: string[] = []
    const workflowTriggers: string[] = []
    const notifications: string[] = []
    kernel.on("RouteCreated", () => { events.push("created") })
    kernel.on("RouteStarted", () => { events.push("started") })
    kernel.on("RouteStopException", () => { events.push("exception") })
    kernel.on("RouteCompleted", () => { events.push("completed") })
    const {kernel: hooked} = await setupKernel({
      hooks: {
        workflow: {trigger(name) { workflowTriggers.push(name) }},
        notify(notification) { notifications.push(notification.type) },
      },
    })
    const shipment = await createLabeledShipment({kernel: hooked} as any)
    const route = await hooked.routes.create({
      code: "RT-1",
      vehicle: {capacityKg: 50, maxStops: 3},
      driver: {name: "Alice"},
      constraints: {startAt: "2026-01-01T08:00:00.000Z"},
      stops: [
        {shipmentId: shipment.id, address: address({lat: 0.1, lng: 0.1}), timeWindow: window, weightKg: 2},
        {address: address({lat: 0.5, lng: 0.5, city: "Lyon"}), timeWindow: window, weightKg: 3},
      ],
    }, context())
    expect(route.status).toBe("draft")
    expect(route.stops.length).toBe(2)
    expect(route.stops.every(stop => stop.status === "pending")).toBe(true)
    const [firstStop, secondStop] = route.stops
    const reordered = await hooked.routes.reorder(route.id, [secondStop.id, firstStop.id], context())
    expect(reordered.stops.map(stop => stop.id)).toEqual([secondStop.id, firstStop.id])
    expect(reordered.stops.map(stop => stop.sequence)).toEqual([1, 2])
    await expect(hooked.routes.reorder(route.id, [firstStop.id], context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.STOP_REORDER_INVALID.code,
    })
    const assigned = await hooked.routes.assignParcels(route.id, firstStop.id, ["parcel-1", "parcel-2"], context())
    expect(assigned.stops.find(stop => stop.id === firstStop.id)?.parcels).toEqual(["parcel-1", "parcel-2"])

    const started = await hooked.routes.start(route.id, context())
    expect(started.status).toBe("in_progress")
    expect(started.startedAt).toBeTruthy()
    expect(started.optimizedAt).toBeTruthy()
    await expect(hooked.routes.complete(route.id, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ROUTE_STATE.code,
    })
    const completedStop = await hooked.routes.completeStop(route.id, firstStop.id, {outcome: "delivered", note: "Remis"}, context())
    expect(completedStop.stops.find(stop => stop.id === firstStop.id)?.status).toBe("completed")
    expect(completedStop.stops.find(stop => stop.id === firstStop.id)?.result?.outcome).toBe("delivered")
    await expect(hooked.routes.completeStop(route.id, firstStop.id, {outcome: "delivered"}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.STOP_STATE.code,
    })
    const excepted = await hooked.routes.exception(route.id, secondStop.id, {code: "ABSENT", reason: "Destinataire absent"}, context())
    expect(excepted.stops.find(stop => stop.id === secondStop.id)?.status).toBe("failed")
    expect(excepted.stops.find(stop => stop.id === secondStop.id)?.exception?.code).toBe("ABSENT")
    const completed = await hooked.routes.complete(route.id, context())
    expect(completed.status).toBe("completed")
    expect(completed.completedAt).toBeTruthy()
    expect(workflowTriggers).toContain("route.stop.exception")
    expect(notifications).toContain("route.stop.exception")
    await expect(hooked.routes.start(route.id, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_STATE.code})
    await expect(hooked.routes.optimize(route.id, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_STATE.code})
    const listed = await hooked.routes.list({status: "completed"}, context())
    expect(listed.length).toBe(1)
    await expect(hooked.routes.get("missing", context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_NOT_FOUND.code})
    expect(events).toEqual([])
    expect(hooked.routes.setDistanceOracle(null)).toBe(hooked.routes)
  })

  it("refuses capacity, stop and validation overflow with actionable errors", async () => {
    const {kernel} = await setupKernel()
    await expect(kernel.routes.create({
      vehicle: {capacityKg: 5},
      driver: {name: "Bob"},
      stops: [
        {address: address(), timeWindow: window, weightKg: 4},
        {address: address(), timeWindow: window, weightKg: 4},
      ],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_CAPACITY.code, details: {dimension: "weight"}})
    await expect(kernel.routes.create({
      vehicle: {capacityKg: 50, maxStops: 1},
      driver: {name: "Bob"},
      stops: [
        {address: address(), timeWindow: window, weightKg: 1},
        {address: address(), timeWindow: window, weightKg: 1},
      ],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_CAPACITY.code, details: {dimension: "stops"}})
    await expect(kernel.routes.create({
      vehicle: {capacityKg: 50},
      driver: {name: ""},
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_INVALID.code})
    await expect(kernel.routes.create({
      vehicle: {capacityKg: 50},
      driver: {name: "Bob"},
      stops: [{address: address(), timeWindow: {from: "2026-01-02T00:00:00.000Z", to: "2026-01-01T00:00:00.000Z"}}],
    }, context())).rejects.toMatchObject({code: LOGISTICS_ERRORS.ROUTE_INVALID.code})

    const route = await kernel.routes.create({
      vehicle: {capacityKg: 50},
      driver: {name: "Bob"},
      constraints: {maxDurationMinutes: 10, startAt: "2026-01-01T08:00:00.000Z"},
      stops: [{address: address(), timeWindow: window, weightKg: 1}],
    }, context())
    kernel.routes.setDistanceOracle(() => 1000)
    await expect(kernel.routes.optimize(route.id, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ROUTE_CAPACITY.code,
      details: {dimension: "duration"},
    })
    const route2 = await kernel.routes.create({
      vehicle: {capacityKg: 50},
      driver: {name: "Bob"},
      constraints: {maxDurationMinutes: 600, startAt: "2026-01-01T08:00:00.000Z"},
      stops: [{address: address(), timeWindow: window, weightKg: 1}],
    }, context())
    kernel.routes.setDistanceOracle(null)
    await expect(kernel.routes.addStop(route2.id, {address: address(), timeWindow: window, weightKg: 100}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ROUTE_CAPACITY.code,
    })
    const started = await kernel.routes.start(route2.id, context())
    await expect(kernel.routes.completeStop(started.id, "missing", {outcome: "delivered"}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.STOP_NOT_FOUND.code,
    })
    await expect(kernel.routes.completeStop(started.id, started.stops[0].id, {outcome: "exploded" as any}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ROUTE_INVALID.code,
    })
    await expect(kernel.routes.exception(started.id, started.stops[0].id, {code: "", reason: ""}, context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ROUTE_INVALID.code,
    })
    const cancelled = await kernel.routes.cancel(started.id, "Pluie", context())
    expect(cancelled.status).toBe("cancelled")
    await expect(kernel.routes.cancel(started.id, "again", context())).rejects.toMatchObject({
      code: LOGISTICS_ERRORS.ROUTE_STATE.code,
    })
  })
})
