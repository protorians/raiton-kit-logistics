import crypto from "node:crypto"
import type {KitLogisticsKernel} from "../kernel.ts"
import type {
  Address,
  DistanceOracle,
  OperationContext,
  Route,
  RouteConstraints,
  RouteFilter,
  RouteInput,
  Stop,
  StopInput,
  StopOutcome,
  TimeWindow,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {validateAddress} from "./shipments.ts"
import {isIsoDate, normalizeCode, round2} from "./support.ts"

const STOP_SERVICE_MINUTES = 5
const OUTCOMES: StopOutcome[] = ["delivered", "failed", "refused", "absent"]

function validateTimeWindow(input: TimeWindow | undefined, field: string): TimeWindow {
  if (!input || typeof input !== "object") {
    throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field, issue: "fenêtre horaire requise"})
  }
  if (!isIsoDate(input.from) || !isIsoDate(input.to)) {
    throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field, issue: "dates ISO requises"})
  }
  const from = new Date(Date.parse(input.from)).toISOString()
  const to = new Date(Date.parse(input.to)).toISOString()
  if (Date.parse(from) > Date.parse(to)) {
    throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field, issue: "from doit précéder to"})
  }
  return {from, to}
}

function validateStop(input: StopInput, index: number): Omit<Stop, "id" | "routeId" | "sequence" | "status" | "result" | "exception" | "completedAt" | "createdAt" | "updatedAt" | "tenantId"> {
  const field = `stops[${index}]`
  if (!input || typeof input !== "object") {
    throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field, issue: "arrêt attendu"})
  }
  const address = validateAddress(input.address, `${field}.address`)
  const timeWindow = validateTimeWindow(input.timeWindow, `${field}.timeWindow`)
  const weightKg = Number(input.weightKg ?? 0)
  if (!Number.isFinite(weightKg) || weightKg < 0) {
    throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: `${field}.weightKg`, value: input.weightKg})
  }
  if (input.parcels !== undefined && (!Array.isArray(input.parcels) || input.parcels.some(item => typeof item !== "string"))) {
    throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: `${field}.parcels`})
  }
  return {
    shipmentId: input.shipmentId ?? null,
    address,
    timeWindow,
    parcels: input.parcels ? [...new Set(input.parcels.map(String))] : [],
    weightKg: round2(weightKg),
  }
}

function stableHash(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash)
}

function haversineKm(from: {lat: number; lng: number}, to: {lat: number; lng: number}): number {
  const toRad = (value: number) => (value * Math.PI) / 180
  const dLat = toRad(to.lat - from.lat)
  const dLng = toRad(to.lng - from.lng)
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) ** 2
  return round2(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a))))
}

/**
 * Default deterministic distance oracle: haversine when coordinates are
 * available, otherwise a stable score derived from city/postal code. Inject a
 * custom oracle with `routes.setDistanceOracle()` for real routing matrices.
 */
export function defaultDistanceOracle(
  from: {lat?: number; lng?: number; postalCode?: string; city?: string},
  to: {lat?: number; lng?: number; postalCode?: string; city?: string},
): number {
  if (
    typeof from.lat === "number" && typeof from.lng === "number"
    && typeof to.lat === "number" && typeof to.lng === "number"
  ) {
    return haversineKm({lat: from.lat, lng: from.lng}, {lat: to.lat, lng: to.lng})
  }
  const keyFrom = `${from.city ?? ""}|${from.postalCode ?? ""}`
  const keyTo = `${to.city ?? ""}|${to.postalCode ?? ""}`
  if (keyFrom === keyTo) return 0
  return round2(1 + (Math.abs(stableHash(keyFrom) - stableHash(keyTo)) % 40))
}

function addressPoint(address: Address | undefined): {lat?: number; lng?: number; postalCode?: string; city?: string} {
  return {
    ...(address?.lat !== undefined ? {lat: address.lat} : {}),
    ...(address?.lng !== undefined ? {lng: address.lng} : {}),
    ...(address?.postalCode ? {postalCode: address.postalCode} : {}),
    ...(address?.city ? {city: address.city} : {}),
  }
}

export interface RouteOptimizationResult {
  stops: Stop[]
  distanceKm: number
  estimatedMinutes: number
  algorithm: "nearest" | "stable"
}

/** Tournées, arrêts, optimisation déterministe et exceptions. */
export class RouteService {
  private distanceOracle: DistanceOracle | null = null

  constructor(private readonly kernel: KitLogisticsKernel) {}

  setDistanceOracle(oracle: DistanceOracle | null): this {
    this.distanceOracle = oracle
    return this
  }

  private oracle(): DistanceOracle {
    return this.distanceOracle ?? defaultDistanceOracle
  }

  private async requireOwn(id: string, tenant: string | null): Promise<Route> {
    const route = await this.kernel.adapter.routes.findById(id)
    if (!route || (route.tenantId ?? null) !== tenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    }
    return route
  }

  private requireStop(route: Route, stopId: string): Stop {
    const stop = route.stops.find(item => item.id === stopId)
    if (!stop) throw new LogisticsError(LOGISTICS_ERRORS.STOP_NOT_FOUND, {routeId: route.id, stopId})
    return stop
  }

  private capacityCheck(stops: Stop[], constraints: RouteConstraints, vehicleCapacityKg: number, vehicleMaxStops?: number): void {
    const maxStops = Math.min(constraints.maxStops, vehicleMaxStops ?? Number.POSITIVE_INFINITY)
    if (stops.length > maxStops) {
      const splits = Math.ceil(stops.length / Math.max(1, maxStops))
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_CAPACITY, {
        dimension: "stops",
        stops: stops.length,
        maxStops,
        suggestedSplits: splits,
      })
    }
    const weight = round2(stops.reduce((total, stop) => total + stop.weightKg, 0))
    const maxWeight = Math.min(constraints.maxWeightKg, vehicleCapacityKg)
    if (weight > maxWeight) {
      const splits = Math.ceil(weight / Math.max(1, maxWeight))
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_CAPACITY, {
        dimension: "weight",
        weightKg: weight,
        maxWeightKg: maxWeight,
        suggestedSplits: splits,
      })
    }
  }

  private buildStops(inputs: StopInput[], routeId: string, tenant: string | null, now: string): Stop[] {
    return inputs.map((input, index) => {
      const validated = validateStop(input, index)
      return {
        id: input.id ?? crypto.randomUUID(),
        tenantId: tenant,
        routeId,
        sequence: index + 1,
        ...validated,
        status: "pending" as const,
        result: null,
        exception: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      }
    })
  }

  async create(input: RouteInput, ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    if (!input || typeof input !== "object") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "body"})
    }
    const vehicleCapacityKg = Number(input.vehicle?.capacityKg)
    if (!Number.isFinite(vehicleCapacityKg) || vehicleCapacityKg <= 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "vehicle.capacityKg"})
    }
    if (input.vehicle?.maxStops !== undefined && (!Number.isInteger(input.vehicle.maxStops) || input.vehicle.maxStops < 1)) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "vehicle.maxStops"})
    }
    const driverName = String(input.driver?.name ?? "").trim()
    if (!driverName) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "driver.name"})
    const constraintsInput = input.constraints ?? {}
    const maxStops = constraintsInput.maxStops ?? this.kernel.config.routes.maxStops
    const maxWeightKg = constraintsInput.maxWeightKg ?? this.kernel.config.routes.maxWeightKg
    const maxDurationMinutes = constraintsInput.maxDurationMinutes ?? this.kernel.config.routes.maxDurationMinutes
    if (!Number.isInteger(maxStops) || maxStops < 1) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "constraints.maxStops"})
    }
    if (!Number.isFinite(maxWeightKg) || maxWeightKg <= 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "constraints.maxWeightKg"})
    }
    if (!Number.isInteger(maxDurationMinutes) || maxDurationMinutes < 1) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "constraints.maxDurationMinutes"})
    }
    const startAt = constraintsInput.startAt
    if (startAt !== undefined && !isIsoDate(startAt)) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "constraints.startAt"})
    }
    const depotAddress = input.depotAddress
      ? validateAddress(input.depotAddress, "depotAddress")
      : constraintsInput.depotAddress
        ? validateAddress(constraintsInput.depotAddress, "constraints.depotAddress")
        : undefined
    const constraints: RouteConstraints = {
      maxStops,
      maxWeightKg,
      maxDurationMinutes,
      ...(startAt ? {startAt: new Date(Date.parse(startAt)).toISOString()} : {}),
      ...(depotAddress ? {depotAddress} : {}),
    }
    const existing = await this.kernel.adapter.routes.count({tenantId: tenant})
    if (existing >= this.kernel.config.quotas.maxRoutesPerTenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.QUOTA_EXCEEDED, {
        dimension: "routesPerTenant",
        limit: this.kernel.config.quotas.maxRoutesPerTenant,
      })
    }
    const now = this.kernel.iso()
    const id = crypto.randomUUID()
    const stops = this.buildStops(input.stops ?? [], id, tenant, now)
    this.capacityCheck(stops, constraints, vehicleCapacityKg, input.vehicle.maxStops)
    const code = input.code ? normalizeCode(input.code, "code") : `rt-${id.slice(0, 8)}`
    const route = await this.kernel.adapter.routes.create({
      id,
      tenantId: tenant,
      code,
      vehicle: {
        ...(input.vehicle.id ? {id: input.vehicle.id} : {}),
        ...(input.vehicle.plate ? {plate: input.vehicle.plate} : {}),
        capacityKg: vehicleCapacityKg,
        ...(input.vehicle.capacityVolumeM3 !== undefined ? {capacityVolumeM3: input.vehicle.capacityVolumeM3} : {}),
        ...(input.vehicle.maxStops !== undefined ? {maxStops: input.vehicle.maxStops} : {}),
      },
      driver: {
        ...(input.driver.id ? {id: input.driver.id} : {}),
        name: driverName,
        ...(input.driver.phone ? {phone: input.driver.phone} : {}),
      },
      stops,
      constraints,
      status: "draft",
      optimizedAt: null,
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
      cancelledReason: null,
      ...(input.metadata ? {metadata: input.metadata} : {}),
      createdAt: now,
      updatedAt: now,
    })
    await this.kernel.emit("RouteCreated", {
      routeId: route.id,
      code: route.code,
      stopCount: route.stops.length,
      status: route.status,
      driverId: route.driver.id ?? null,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("route", route.id, "route.create", "success", {...ctx, tenantId: tenant}, {
      code: route.code,
      stopCount: route.stops.length,
    })
    await this.kernel.metric("logistics.routes.created")
    return route
  }

  async get(id: string, ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    return this.requireOwn(id, tenant)
  }

  async list(filter: RouteFilter = {}, ctx: OperationContext = {}): Promise<Route[]> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const routes = await this.kernel.adapter.routes.findMany({tenantId: tenant})
    return routes
      .filter(route => {
        if (filter.status && route.status !== filter.status) return false
        if (filter.code && route.code !== normalizeCode(filter.code)) return false
        if (filter.driverId && route.driver.id !== filter.driverId) return false
        return true
      })
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  }

  /**
   * Deterministic optimization. `nearest` scores candidates by late-window
   * penalty, waiting time and oracle distance; `stable` orders by window end then
   * id. Ties are always broken by stop id.
   */
  optimizeStops(route: Route, stops: Stop[]): RouteOptimizationResult {
    const oracle = this.oracle()
    const algorithm = this.kernel.config.routes.optimization
    const startAt = route.constraints.startAt ?? this.kernel.iso()
    const speed = this.kernel.config.routes.averageSpeedKmh
    const depot = addressPoint(route.constraints.depotAddress ?? route.stops[0]?.address)
    if (algorithm === "stable") {
      const ordered = [...stops].sort((left, right) =>
        left.timeWindow.to.localeCompare(right.timeWindow.to)
        || left.timeWindow.from.localeCompare(right.timeWindow.from)
        || left.id.localeCompare(right.id),
      ).map((stop, index) => ({...stop, sequence: index + 1}))
      let time = Date.parse(startAt)
      let distanceKm = 0
      let current = depot
      for (const stop of ordered) {
        const distance = oracle(current, addressPoint(stop.address))
        distanceKm = round2(distanceKm + distance)
        time += (distance / speed) * 60 * 60_000 + STOP_SERVICE_MINUTES * 60_000
        current = addressPoint(stop.address)
      }
      return {
        stops: ordered,
        distanceKm,
        estimatedMinutes: Math.max(0, Math.round((time - Date.parse(startAt)) / 60_000)),
        algorithm,
      }
    }
    const remaining = [...stops]
    const ordered: Stop[] = []
    let current = depot
    let cursorMs = Date.parse(startAt)
    let distanceKm = 0
    while (remaining.length > 0) {
      let bestIndex = 0
      let bestScore = Number.POSITIVE_INFINITY
      let bestArrival = cursorMs
      let bestDistance = 0
      let bestWait = 0
      for (let index = 0; index < remaining.length; index += 1) {
        const stop = remaining[index]
        const distance = oracle(current, addressPoint(stop.address))
        const travelMs = (distance / speed) * 60 * 60_000
        const arrival = cursorMs + travelMs
        const from = Date.parse(stop.timeWindow.from)
        const to = Date.parse(stop.timeWindow.to)
        const waitMinutes = Math.max(0, (from - arrival) / 60_000)
        const lateMinutes = Math.max(0, (arrival - to) / 60_000)
        const score = lateMinutes * 10_000 + waitMinutes * 2 + distance
        if (
          score < bestScore - 1e-9
          || (Math.abs(score - bestScore) <= 1e-9 && stop.id.localeCompare(remaining[bestIndex].id) < 0)
        ) {
          bestIndex = index
          bestScore = score
          bestArrival = arrival
          bestDistance = distance
          bestWait = waitMinutes
        }
      }
      const chosen = remaining.splice(bestIndex, 1)[0]
      ordered.push(chosen)
      distanceKm = round2(distanceKm + bestDistance)
      cursorMs = bestArrival + bestWait * 60_000 + STOP_SERVICE_MINUTES * 60_000
      current = addressPoint(chosen.address)
    }
    const sequenced = ordered.map((stop, index) => ({...stop, sequence: index + 1}))
    return {
      stops: sequenced,
      distanceKm,
      estimatedMinutes: Math.max(0, Math.round((cursorMs - Date.parse(startAt)) / 60_000)),
      algorithm,
    }
  }

  async optimize(id: string, ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(id, tenant)
    if (route.status !== "draft" && route.status !== "planned") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId: id, status: route.status})
    }
    const result = this.optimizeStops(route, route.stops)
    if (result.estimatedMinutes > route.constraints.maxDurationMinutes) {
      const suggestedSplits = Math.ceil(result.estimatedMinutes / route.constraints.maxDurationMinutes)
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_CAPACITY, {
        dimension: "duration",
        estimatedMinutes: result.estimatedMinutes,
        maxDurationMinutes: route.constraints.maxDurationMinutes,
        suggestedSplits,
      })
    }
    const now = this.kernel.iso()
    const updated = await this.kernel.adapter.routes.update(id, {
      stops: result.stops.map(stop => ({...stop, updatedAt: now})),
      status: "planned",
      optimizedAt: now,
      metadata: {
        ...(route.metadata ?? {}),
        optimization: {
          algorithm: result.algorithm,
          distanceKm: result.distanceKm,
          estimatedMinutes: result.estimatedMinutes,
          optimizedAt: now,
        },
      },
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    await this.kernel.audit("route", id, "route.optimize", "success", {...ctx, tenantId: tenant}, {
      algorithm: result.algorithm,
      stopCount: result.stops.length,
      distanceKm: result.distanceKm,
    })
    return updated
  }

  async addStop(id: string, input: StopInput, ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(id, tenant)
    if (route.status !== "draft" && route.status !== "planned") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId: id, status: route.status})
    }
    const now = this.kernel.iso()
    const stops = this.buildStops([input], route.id, tenant, now).map(stop => ({
      ...stop,
      sequence: route.stops.length + 1,
    }))
    const nextStops = [...route.stops, ...stops]
    this.capacityCheck(nextStops, route.constraints, route.vehicle.capacityKg, route.vehicle.maxStops)
    const updated = await this.kernel.adapter.routes.update(id, {stops: nextStops, updatedAt: now})
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    await this.kernel.audit("route", id, "route.stop.add", "success", {...ctx, tenantId: tenant}, {
      stopId: stops[0].id,
    })
    return updated
  }

  async assignParcels(id: string, stopId: string, parcels: string[], ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(id, tenant)
    if (route.status !== "draft" && route.status !== "planned") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId: id, status: route.status})
    }
    this.requireStop(route, stopId)
    if (!Array.isArray(parcels) || parcels.some(item => typeof item !== "string")) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "parcels"})
    }
    const now = this.kernel.iso()
    const stops = route.stops.map(stop => stop.id === stopId
      ? {...stop, parcels: [...new Set(parcels.map(String))], updatedAt: now}
      : stop)
    const updated = await this.kernel.adapter.routes.update(id, {stops, updatedAt: now})
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    await this.kernel.audit("route", id, "route.stop.assign", "success", {...ctx, tenantId: tenant}, {
      stopId,
      parcelCount: parcels.length,
    })
    return updated
  }

  async reorder(id: string, stopIds: string[], ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(id, tenant)
    if (route.status !== "draft" && route.status !== "planned") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId: id, status: route.status})
    }
    if (!Array.isArray(stopIds) || stopIds.length !== route.stops.length) {
      throw new LogisticsError(LOGISTICS_ERRORS.STOP_REORDER_INVALID, {expected: route.stops.length, received: Array.isArray(stopIds) ? stopIds.length : null})
    }
    const unique = new Set(stopIds)
    if (unique.size !== stopIds.length || route.stops.some(stop => !unique.has(stop.id))) {
      throw new LogisticsError(LOGISTICS_ERRORS.STOP_REORDER_INVALID, {reason: "set_mismatch"})
    }
    const now = this.kernel.iso()
    const byId = new Map(route.stops.map(stop => [stop.id, stop]))
    const stops = stopIds.map((stopId, index) => ({
      ...byId.get(stopId)!,
      sequence: index + 1,
      updatedAt: now,
    }))
    const updated = await this.kernel.adapter.routes.update(id, {stops, updatedAt: now})
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    await this.kernel.audit("route", id, "route.reorder", "success", {...ctx, tenantId: tenant}, {stopIds})
    return updated
  }

  async start(id: string, ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    let route = await this.requireOwn(id, tenant)
    if (route.status !== "draft" && route.status !== "planned") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId: id, status: route.status})
    }
    if (route.stops.length === 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {routeId: id, hint: "Au moins un arrêt est requis pour démarrer."})
    }
    if (!route.optimizedAt) {
      route = await this.optimize(id, ctx)
    }
    const now = this.kernel.iso()
    const updated = await this.kernel.adapter.routes.update(id, {
      status: "in_progress",
      startedAt: now,
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    await this.kernel.emit("RouteStarted", {
      routeId: updated.id,
      code: updated.code,
      startedAt: updated.startedAt,
      stopCount: updated.stops.length,
      driverId: updated.driver.id ?? null,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("route", id, "route.start", "success", {...ctx, tenantId: tenant}, {
      stopCount: updated.stops.length,
    })
    return updated
  }

  async completeStop(
    routeId: string,
    stopId: string,
    input: {outcome: StopOutcome; note?: string},
    ctx: OperationContext = {},
  ): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(routeId, tenant)
    if (route.status !== "in_progress") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId, status: route.status})
    }
    const stop = this.requireStop(route, stopId)
    if (stop.status !== "pending") {
      throw new LogisticsError(LOGISTICS_ERRORS.STOP_STATE, {routeId, stopId, status: stop.status})
    }
    if (!OUTCOMES.includes(input?.outcome)) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {field: "outcome", allowed: OUTCOMES})
    }
    const now = this.kernel.iso()
    const stops = route.stops.map(item => item.id === stopId
      ? {
          ...item,
          status: input.outcome === "delivered" ? "completed" as const : "failed" as const,
          result: {
            outcome: input.outcome,
            ...(input.note ? {note: String(input.note).trim()} : {}),
            at: now,
          },
          completedAt: now,
          updatedAt: now,
        }
      : item)
    const updated = await this.kernel.adapter.routes.update(routeId, {stops, updatedAt: now})
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId})
    await this.kernel.audit("route", routeId, "route.stop.complete", "success", {...ctx, tenantId: tenant}, {
      stopId,
      outcome: input.outcome,
      shipmentId: stop.shipmentId ?? null,
    })
    await this.kernel.notify({
      type: "route.stop.completed",
      tenantId: tenant,
      shipmentId: stop.shipmentId ?? null,
      status: input.outcome,
      payload: {routeId, stopId, outcome: input.outcome},
    })
    return updated
  }

  async exception(
    routeId: string,
    stopId: string,
    input: {code: string; reason: string},
    ctx: OperationContext = {},
  ): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(routeId, tenant)
    if (route.status !== "in_progress") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId, status: route.status})
    }
    const stop = this.requireStop(route, stopId)
    if (stop.status !== "pending") {
      throw new LogisticsError(LOGISTICS_ERRORS.STOP_STATE, {routeId, stopId, status: stop.status})
    }
    const code = String(input?.code ?? "").trim()
    const reason = String(input?.reason ?? "").trim()
    if (!code || !reason) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_INVALID, {
        field: !code ? "code" : "reason",
        hint: "Un code et un motif sont requis.",
      })
    }
    const now = this.kernel.iso()
    const stops = route.stops.map(item => item.id === stopId
      ? {
          ...item,
          status: "failed" as const,
          exception: {code, reason, at: now},
          completedAt: now,
          updatedAt: now,
        }
      : item)
    const updated = await this.kernel.adapter.routes.update(routeId, {stops, updatedAt: now})
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId})
    await this.kernel.emit("RouteStopException", {
      routeId,
      stopId,
      shipmentId: stop.shipmentId ?? null,
      code,
      reason,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("route", routeId, "route.stop.exception", "success", {...ctx, tenantId: tenant}, {
      stopId,
      code,
      shipmentId: stop.shipmentId ?? null,
    })
    await this.kernel.triggerWorkflow("route.stop.exception", {
      routeId,
      stopId,
      shipmentId: stop.shipmentId ?? null,
      code,
      reason,
    }, {...ctx, tenantId: tenant})
    await this.kernel.notify({
      type: "route.stop.exception",
      tenantId: tenant,
      shipmentId: stop.shipmentId ?? null,
      status: "failed",
      payload: {routeId, stopId, code, reason},
    })
    return updated
  }

  async complete(id: string, ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(id, tenant)
    if (route.status !== "in_progress") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId: id, status: route.status})
    }
    const pending = route.stops.filter(stop => stop.status === "pending")
    if (pending.length > 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {
        routeId: id,
        pendingStops: pending.map(stop => stop.id),
        hint: "Tous les arrêts doivent être terminés ou en exception.",
      })
    }
    const now = this.kernel.iso()
    const updated = await this.kernel.adapter.routes.update(id, {
      status: "completed",
      completedAt: now,
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    const delivered = updated.stops.filter(stop => stop.status === "completed").length
    await this.kernel.emit("RouteCompleted", {
      routeId: updated.id,
      code: updated.code,
      completedAt: updated.completedAt,
      stopCount: updated.stops.length,
      deliveredStops: delivered,
      failedStops: updated.stops.length - delivered,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("route", id, "route.complete", "success", {...ctx, tenantId: tenant}, {
      stopCount: updated.stops.length,
      deliveredStops: delivered,
    })
    await this.kernel.metric("logistics.routes.completed")
    return updated
  }

  async cancel(id: string, reason: string | undefined, ctx: OperationContext = {}): Promise<Route> {
    this.kernel.assertCapability("routes")
    const tenant = this.kernel.tenantOf(ctx)
    const route = await this.requireOwn(id, tenant)
    if (route.status === "completed" || route.status === "cancelled") {
      throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_STATE, {routeId: id, status: route.status})
    }
    const now = this.kernel.iso()
    const updated = await this.kernel.adapter.routes.update(id, {
      status: "cancelled",
      cancelledAt: now,
      cancelledReason: reason ? String(reason).trim() : null,
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.ROUTE_NOT_FOUND, {routeId: id})
    await this.kernel.audit("route", id, "route.cancel", "success", {...ctx, tenantId: tenant}, {
      reason: updated.cancelledReason,
    })
    return updated
  }
}
