import crypto from "node:crypto"
import type {KitLogisticsKernel} from "../kernel.ts"
import type {
  InventoryAdjustInput,
  InventoryCountInput,
  InventoryRecord,
  LowStockItem,
  MovementInput,
  MovementType,
  OperationContext,
  PickInput,
  StockFilter,
  StockLevel,
  Warehouse,
  WarehouseInput,
  WarehouseLocation,
  WarehouseLocationInput,
  WarehouseLocationType,
  WarehouseMovement,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"
import {validateAddress} from "./shipments.ts"
import {normalizeCode, round2} from "./support.ts"

const LOCATION_TYPES: WarehouseLocationType[] = ["receiving", "storage", "picking", "shipping", "quarantine"]
const MOVEMENT_TYPES: MovementType[] = ["receive", "putaway", "move", "pick", "pack", "ship", "adjust", "count"]

function validateLocationInput(input: WarehouseLocationInput, index: number): WarehouseLocationInput {
  const field = `locations[${index}]`
  const type = (input?.type ?? "storage") as WarehouseLocationType
  if (!LOCATION_TYPES.includes(type)) {
    throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_INVALID, {field: `${field}.type`, value: input?.type, allowed: LOCATION_TYPES})
  }
  if (input?.capacityUnits !== undefined) {
    const capacity = Number(input.capacityUnits)
    if (!Number.isFinite(capacity) || capacity < 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_INVALID, {field: `${field}.capacityUnits`, value: input.capacityUnits})
    }
  }
  return {
    ...(input?.code ? {code: String(input.code).trim().toUpperCase()} : {}),
    ...(input?.zone ? {zone: String(input.zone).trim()} : {}),
    type,
    ...(input?.capacityUnits !== undefined ? {capacityUnits: Number(input.capacityUnits)} : {}),
  }
}

/** Entrepôts, emplacements, stock et mouvements. */
export class WarehouseService {
  constructor(private readonly kernel: KitLogisticsKernel) {}

  private async requireOwn(id: string, tenant: string | null): Promise<Warehouse> {
    const warehouse = await this.kernel.adapter.warehouses.findById(id)
    if (!warehouse || (warehouse.tenantId ?? null) !== tenant) {
      throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_NOT_FOUND, {warehouseId: id})
    }
    return warehouse
  }

  private resolveLocation(warehouse: Warehouse, reference: string | undefined, field: string): WarehouseLocation {
    const raw = String(reference ?? "").trim()
    if (!raw) {
      throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_LOCATION_NOT_FOUND, {warehouseId: warehouse.id, field})
    }
    const upper = raw.toUpperCase()
    const location = warehouse.locations.find(item => item.id === raw || item.code.toUpperCase() === upper)
    if (!location) {
      throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_LOCATION_NOT_FOUND, {
        warehouseId: warehouse.id,
        field,
        location: raw,
      })
    }
    return location
  }

  private defaultLocation(warehouse: Warehouse, type: WarehouseLocationType): WarehouseLocation | null {
    return warehouse.locations.find(location => location.type === type) ?? warehouse.locations[0] ?? null
  }

  private movementType(input: MovementInput): MovementType {
    const type = (input.type ?? "move") as MovementType
    if (!MOVEMENT_TYPES.includes(type)) {
      throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "type", value: input.type, allowed: MOVEMENT_TYPES})
    }
    return type
  }

  private validateQuantity(quantity: unknown, field = "quantity", allowZero = false): number {
    const value = Number(quantity)
    if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 0)) {
      throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field, value: quantity})
    }
    return round2(value)
  }

  async create(input: WarehouseInput, ctx: OperationContext = {}): Promise<Warehouse> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    if (!input || typeof input !== "object") {
      throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_INVALID, {field: "body"})
    }
    const name = String(input.name ?? "").trim()
    if (!name) throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_INVALID, {field: "name"})
    const address = validateAddress(input.address, "address")
    const sourceLocations: WarehouseLocationInput[] = input.locations && input.locations.length > 0
      ? input.locations.map((location, index) => validateLocationInput(location, index))
      : this.kernel.config.warehouse.defaultLocations.map((location, index) => validateLocationInput(location, index))
    const now = this.kernel.iso()
    const seen = new Set<string>()
    const locations: WarehouseLocation[] = sourceLocations.map((location, index) => {
      const code = String(location.code ?? `${(location.type ?? "storage").toUpperCase()}-${index + 1}`).toUpperCase()
      if (seen.has(code)) {
        throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_INVALID, {field: `locations[${index}].code`, value: code, hint: "Code dupliqué."})
      }
      seen.add(code)
      return {
        id: crypto.randomUUID(),
        code,
        ...(location.zone ? {zone: location.zone} : {}),
        type: location.type ?? "storage",
        ...(location.capacityUnits !== undefined ? {capacityUnits: location.capacityUnits} : {}),
      }
    })
    const id = crypto.randomUUID()
    const code = input.code ? normalizeCode(input.code, "code") : `wh-${id.slice(0, 8)}`
    const warehouse = await this.kernel.adapter.warehouses.create({
      id,
      tenantId: tenant,
      code,
      name,
      address,
      locations,
      status: "active",
      ...(input.metadata ? {metadata: input.metadata} : {}),
      createdAt: now,
      updatedAt: now,
    })
    await this.kernel.audit("warehouse", warehouse.id, "warehouse.create", "success", {...ctx, tenantId: tenant}, {
      code: warehouse.code,
      locationCount: warehouse.locations.length,
    })
    return warehouse
  }

  async get(id: string, ctx: OperationContext = {}): Promise<Warehouse> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    return this.requireOwn(id, tenant)
  }

  async list(ctx: OperationContext = {}): Promise<Warehouse[]> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouses = await this.kernel.adapter.warehouses.findMany({tenantId: tenant})
    return warehouses.sort((left, right) => left.code.localeCompare(right.code) || left.id.localeCompare(right.id))
  }

  async addLocation(warehouseId: string, input: WarehouseLocationInput, ctx: OperationContext = {}): Promise<Warehouse> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouse = await this.requireOwn(warehouseId, tenant)
    const validated = validateLocationInput(input ?? {}, 0)
    const code = String(validated.code ?? `${(validated.type ?? "storage").toUpperCase()}-${warehouse.locations.length + 1}`).toUpperCase()
    if (!code) throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_INVALID, {field: "code"})
    if (warehouse.locations.some(location => location.code.toUpperCase() === code)) {
      throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_LOCATION_CONFLICT, {warehouseId, code})
    }
    const now = this.kernel.iso()
    const location: WarehouseLocation = {
      id: crypto.randomUUID(),
      code,
      ...(validated.zone ? {zone: validated.zone} : {}),
      type: validated.type ?? "storage",
      ...(validated.capacityUnits !== undefined ? {capacityUnits: validated.capacityUnits} : {}),
    }
    const updated = await this.kernel.adapter.warehouses.update(warehouseId, {
      locations: [...warehouse.locations, location],
      updatedAt: now,
    })
    if (!updated) throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_NOT_FOUND, {warehouseId})
    await this.kernel.audit("warehouse", warehouseId, "warehouse.location.create", "success", {...ctx, tenantId: tenant}, {
      locationId: location.id,
      code,
    })
    return updated
  }

  async locations(warehouseId: string, ctx: OperationContext = {}): Promise<WarehouseLocation[]> {
    const warehouse = await this.get(warehouseId, ctx)
    return warehouse.locations
  }

  private async findInventory(warehouseId: string, locationId: string, sku: string): Promise<InventoryRecord | null> {
    return this.kernel.adapter.inventory.findOne({warehouseId, locationId, sku})
  }

  private async setQuantity(
    warehouse: Warehouse,
    locationId: string,
    sku: string,
    nextQuantity: number,
    tenant: string | null,
    now: string,
  ): Promise<InventoryRecord> {
    const existing = await this.findInventory(warehouse.id, locationId, sku)
    if (!existing) {
      return this.kernel.adapter.inventory.create({
        id: crypto.randomUUID(),
        tenantId: tenant,
        warehouseId: warehouse.id,
        locationId,
        sku,
        quantity: round2(nextQuantity),
        reserved: 0,
        createdAt: now,
        updatedAt: now,
      })
    }
    const updated = await this.kernel.adapter.inventory.update(existing.id, {
      quantity: round2(nextQuantity),
      updatedAt: now,
    })
    return updated ?? existing
  }

  private async quantityAt(warehouseId: string, locationId: string, sku: string): Promise<number> {
    const existing = await this.findInventory(warehouseId, locationId, sku)
    return existing?.quantity ?? 0
  }

  private immediatelyInsufficient(sku: string, requested: number, available: number, locationId?: string): never {
    throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_INSUFFICIENT_STOCK, {
      sku,
      requested,
      available,
      ...(locationId ? {locationId} : {}),
      hint: "Réapprovisionnez ou réduisez la quantité demandée.",
    })
  }

  private async createMovement(
    warehouse: Warehouse,
    input: {
      type: MovementType
      sku: string
      quantity: number
      fromLocationId?: string | null
      toLocationId?: string | null
      shipmentId?: string | null
      reference?: string | null
      reason?: string | null
      occurredAt?: string
    },
    tenant: string | null,
    ctx: OperationContext,
    now: string,
  ): Promise<WarehouseMovement> {
    const movement = await this.kernel.adapter.movements.create({
      id: crypto.randomUUID(),
      tenantId: tenant,
      warehouseId: warehouse.id,
      type: input.type,
      sku: input.sku,
      quantity: input.quantity,
      fromLocationId: input.fromLocationId ?? null,
      toLocationId: input.toLocationId ?? null,
      shipmentId: input.shipmentId ?? null,
      reference: input.reference ?? null,
      reason: input.reason ?? null,
      actorId: ctx.actorId ?? null,
      occurredAt: input.occurredAt ?? now,
      createdAt: now,
      updatedAt: now,
    })
    await this.kernel.emit("WarehouseMovementRecorded", {
      movementId: movement.id,
      warehouseId: movement.warehouseId,
      type: movement.type,
      sku: movement.sku,
      quantity: movement.quantity,
      fromLocationId: movement.fromLocationId,
      toLocationId: movement.toLocationId,
      shipmentId: movement.shipmentId,
    }, {...ctx, tenantId: tenant})
    await this.kernel.audit("warehouse", movement.warehouseId, `warehouse.movement.${movement.type}`, "success", {...ctx, tenantId: tenant}, {
      movementId: movement.id,
      sku: movement.sku,
      quantity: movement.quantity,
      fromLocationId: movement.fromLocationId,
      toLocationId: movement.toLocationId,
    })
    await this.kernel.metric("logistics.warehouse.movements")
    return movement
  }

  async recordMovement(warehouseId: string, input: MovementInput, ctx: OperationContext = {}): Promise<WarehouseMovement> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouse = await this.requireOwn(warehouseId, tenant)
    if (!input || typeof input !== "object") {
      throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "body"})
    }
    const sku = String(input.sku ?? "").trim()
    if (!sku) throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "sku"})
    const type = this.movementType(input)
    if (type === "count" || type === "adjust") {
      throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {
        field: "type",
        hint: "Utilisez warehouse.count() ou warehouse.adjust() pour l'inventaire.",
      })
    }
    const quantity = this.validateQuantity(input.quantity)
    const now = this.kernel.iso()
    const occurredAt = input.occurredAt
    if (occurredAt !== undefined && !Number.isFinite(Date.parse(occurredAt))) {
      throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "occurredAt"})
    }
    let fromLocationId: string | null = null
    let toLocationId: string | null = null

    if (type === "receive") {
      const targetRef = input.toLocationId ?? input.fromLocationId
      const target = targetRef
        ? this.resolveLocation(warehouse, targetRef, "toLocationId")
        : this.defaultLocation(warehouse, "receiving")
      if (!target) throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_LOCATION_NOT_FOUND, {warehouseId})
      toLocationId = target.id
      const current = await this.quantityAt(warehouse.id, target.id, sku)
      await this.setQuantity(warehouse, target.id, sku, current + quantity, tenant, now)
    } else if (type === "putaway" || type === "move") {
      if (!input.fromLocationId) {
        throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "fromLocationId"})
      }
      const from = this.resolveLocation(warehouse, input.fromLocationId, "fromLocationId")
      const to = input.toLocationId
        ? this.resolveLocation(warehouse, input.toLocationId, "toLocationId")
        : this.defaultLocation(warehouse, "storage") ?? from
      if (from.id === to.id) {
        throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {
          field: "toLocationId",
          hint: "L'emplacement source et destination doivent différer.",
        })
      }
      const available = await this.quantityAt(warehouse.id, from.id, sku)
      if (available < quantity) this.immediatelyInsufficient(sku, quantity, available, from.id)
      await this.setQuantity(warehouse, from.id, sku, available - quantity, tenant, now)
      const targetQuantity = await this.quantityAt(warehouse.id, to.id, sku)
      await this.setQuantity(warehouse, to.id, sku, targetQuantity + quantity, tenant, now)
      fromLocationId = from.id
      toLocationId = to.id
    } else if (type === "pick" || type === "ship") {
      const requested = input.fromLocationId
      let source: WarehouseLocation | null = null
      if (requested) {
        source = this.resolveLocation(warehouse, requested, "fromLocationId")
        const available = await this.quantityAt(warehouse.id, source.id, sku)
        if (available < quantity) this.immediatelyInsufficient(sku, quantity, available, source.id)
      } else {
        const records = await this.kernel.adapter.inventory.findMany({warehouseId: warehouse.id, sku})
        const ordered = records.sort((left, right) => left.locationId.localeCompare(right.locationId))
        const match = ordered.find(record => record.quantity >= quantity)
        if (!match) {
          const available = round2(ordered.reduce((total, record) => total + record.quantity, 0))
          this.immediatelyInsufficient(sku, quantity, available)
        }
        source = warehouse.locations.find(location => location.id === match!.locationId) ?? null
        if (!source) {
          throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_LOCATION_NOT_FOUND, {
            warehouseId: warehouse.id,
            field: "fromLocationId",
          })
        }
      }
      const available = await this.quantityAt(warehouse.id, source.id, sku)
      await this.setQuantity(warehouse, source.id, sku, available - quantity, tenant, now)
      fromLocationId = source.id
    } else if (type === "pack") {
      if (input.fromLocationId) fromLocationId = this.resolveLocation(warehouse, input.fromLocationId, "fromLocationId").id
      if (input.toLocationId) toLocationId = this.resolveLocation(warehouse, input.toLocationId, "toLocationId").id
    }

    return this.createMovement(warehouse, {
      type,
      sku,
      quantity,
      fromLocationId,
      toLocationId,
      shipmentId: input.shipmentId ?? null,
      reference: input.reference ?? null,
      reason: input.reason ?? null,
      occurredAt: input.occurredAt,
    }, tenant, ctx, now)
  }

  async receive(
    warehouseId: string,
    input: {sku: string; quantity: number; toLocationId?: string; locationId?: string; reference?: string; shipmentId?: string},
    ctx: OperationContext = {},
  ): Promise<WarehouseMovement> {
    return this.recordMovement(warehouseId, {
      ...input,
      type: "receive",
      toLocationId: input.toLocationId ?? input.locationId,
    }, ctx)
  }

  async putaway(
    warehouseId: string,
    input: {sku: string; quantity: number; fromLocationId: string; toLocationId?: string; reference?: string},
    ctx: OperationContext = {},
  ): Promise<WarehouseMovement> {
    return this.recordMovement(warehouseId, {...input, type: "putaway"}, ctx)
  }

  async move(
    warehouseId: string,
    input: {sku: string; quantity: number; fromLocationId: string; toLocationId: string; reference?: string; shipmentId?: string},
    ctx: OperationContext = {},
  ): Promise<WarehouseMovement> {
    return this.recordMovement(warehouseId, {...input, type: "move"}, ctx)
  }

  async pick(warehouseId: string, input: PickInput, ctx: OperationContext = {}): Promise<WarehouseMovement> {
    return this.recordMovement(warehouseId, {
      ...input,
      type: "pick",
      fromLocationId: input.fromLocationId ?? input.locationId,
    }, ctx)
  }

  async pack(
    warehouseId: string,
    input: {sku: string; quantity: number; fromLocationId?: string; toLocationId?: string; shipmentId?: string; reference?: string},
    ctx: OperationContext = {},
  ): Promise<WarehouseMovement> {
    return this.recordMovement(warehouseId, {...input, type: "pack"}, ctx)
  }

  async ship(
    warehouseId: string,
    input: {sku: string; quantity: number; fromLocationId?: string; locationId?: string; shipmentId?: string; reference?: string},
    ctx: OperationContext = {},
  ): Promise<WarehouseMovement> {
    return this.recordMovement(warehouseId, {
      ...input,
      type: "ship",
      fromLocationId: input.fromLocationId ?? input.locationId,
    }, ctx)
  }

  async count(warehouseId: string, input: InventoryCountInput, ctx: OperationContext = {}): Promise<WarehouseMovement> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouse = await this.requireOwn(warehouseId, tenant)
    const sku = String(input?.sku ?? "").trim()
    if (!sku) throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "sku"})
    const countedQuantity = round2(Number(input.countedQuantity))
    if (!Number.isFinite(countedQuantity) || countedQuantity < 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "countedQuantity", value: input.countedQuantity})
    }
    const location = input.locationId
      ? this.resolveLocation(warehouse, input.locationId, "locationId")
      : this.defaultLocation(warehouse, "storage") ?? warehouse.locations[0]
    if (!location) throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_LOCATION_NOT_FOUND, {warehouseId})
    const now = this.kernel.iso()
    await this.setQuantity(warehouse, location.id, sku, countedQuantity, tenant, now)
    return this.createMovement(warehouse, {
      type: "count",
      sku,
      quantity: countedQuantity,
      fromLocationId: location.id,
      toLocationId: location.id,
      reason: input.reason ?? null,
    }, tenant, ctx, now)
  }

  async adjust(warehouseId: string, input: InventoryAdjustInput, ctx: OperationContext = {}): Promise<WarehouseMovement> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouse = await this.requireOwn(warehouseId, tenant)
    const sku = String(input?.sku ?? "").trim()
    if (!sku) throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "sku"})
    const delta = Number(input.delta)
    if (!Number.isFinite(delta) || delta === 0) {
      throw new LogisticsError(LOGISTICS_ERRORS.MOVEMENT_INVALID, {field: "delta", value: input.delta})
    }
    const location = input.locationId
      ? this.resolveLocation(warehouse, input.locationId, "locationId")
      : this.defaultLocation(warehouse, "storage") ?? warehouse.locations[0]
    if (!location) throw new LogisticsError(LOGISTICS_ERRORS.WAREHOUSE_LOCATION_NOT_FOUND, {warehouseId})
    const current = await this.quantityAt(warehouse.id, location.id, sku)
    const next = round2(current + delta)
    if (next < 0) this.immediatelyInsufficient(sku, Math.abs(delta), current, location.id)
    const now = this.kernel.iso()
    await this.setQuantity(warehouse, location.id, sku, next, tenant, now)
    return this.createMovement(warehouse, {
      type: "adjust",
      sku,
      quantity: round2(delta),
      fromLocationId: location.id,
      toLocationId: location.id,
      reason: input.reason ?? null,
    }, tenant, ctx, now)
  }

  async stock(warehouseId: string, filter: Omit<StockFilter, "warehouseId"> = {}, ctx: OperationContext = {}): Promise<InventoryRecord[]> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouse = await this.requireOwn(warehouseId, tenant)
    const threshold = filter.threshold ?? this.kernel.config.warehouse.lowStockThreshold
    const records = await this.kernel.adapter.inventory.findMany({warehouseId: warehouse.id})
    return records
      .filter(record => {
        if (filter.sku && record.sku !== filter.sku) return false
        if (filter.locationId && record.locationId !== filter.locationId) return false
        if (filter.lowOnly && record.quantity >= threshold) return false
        return true
      })
      .sort((left, right) => left.sku.localeCompare(right.sku) || left.locationId.localeCompare(right.locationId))
  }

  async levels(warehouseId: string, ctx: OperationContext = {}): Promise<StockLevel[]> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouse = await this.requireOwn(warehouseId, tenant)
    const records = await this.kernel.adapter.inventory.findMany({warehouseId: warehouse.id})
    const totals = new Map<string, {quantity: number; reserved: number}>()
    for (const record of records) {
      const current = totals.get(record.sku) ?? {quantity: 0, reserved: 0}
      current.quantity = round2(current.quantity + record.quantity)
      current.reserved = round2(current.reserved + record.reserved)
      totals.set(record.sku, current)
    }
    return [...totals.entries()]
      .map(([sku, total]) => ({warehouseId: warehouse.id, sku, quantity: total.quantity, reserved: total.reserved}))
      .sort((left, right) => left.sku.localeCompare(right.sku))
  }

  async lowStock(
    warehouseId: string | undefined = undefined,
    threshold?: number,
    ctx: OperationContext = {},
  ): Promise<LowStockItem[]> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const limit = threshold ?? this.kernel.config.warehouse.lowStockThreshold
    const warehouses = warehouseId
      ? [await this.requireOwn(warehouseId, tenant)]
      : (await this.kernel.adapter.warehouses.findMany({tenantId: tenant})).sort((a, b) => a.id.localeCompare(b.id))
    const items: LowStockItem[] = []
    for (const warehouse of warehouses) {
      const records = await this.kernel.adapter.inventory.findMany({warehouseId: warehouse.id})
      const totals = new Map<string, number>()
      for (const record of records) {
        totals.set(record.sku, round2((totals.get(record.sku) ?? 0) + record.quantity))
      }
      for (const [sku, quantity] of [...totals.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        if (quantity < limit) items.push({warehouseId: warehouse.id, sku, quantity, threshold: limit, locationId: null})
      }
    }
    return items
  }

  async movements(
    warehouseId: string,
    filter: {sku?: string; type?: MovementType; shipmentId?: string} = {},
    ctx: OperationContext = {},
  ): Promise<WarehouseMovement[]> {
    this.kernel.assertCapability("warehouse")
    const tenant = this.kernel.tenantOf(ctx)
    const warehouse = await this.requireOwn(warehouseId, tenant)
    const movements = await this.kernel.adapter.movements.findMany({warehouseId: warehouse.id})
    return movements
      .filter(movement => {
        if (filter.sku && movement.sku !== filter.sku) return false
        if (filter.type && movement.type !== filter.type) return false
        if (filter.shipmentId && movement.shipmentId !== filter.shipmentId) return false
        return true
      })
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  }
}
