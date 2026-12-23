import {CAPABILITIES} from "../types.ts"
import type {
  AuditRecord,
  BaseRecord,
  CapabilityId,
  Carrier,
  Eta,
  InventoryRecord,
  KitLogisticsAdapter,
  ProofOfDelivery,
  Repository,
  RepositoryData,
  RepositoryQuery,
  Route,
  Shipment,
  TrackingEvent,
  Warehouse,
  WarehouseMovement,
} from "../types.ts"
import {LOGISTICS_ERRORS, LogisticsError} from "../errors.ts"

function clone<T>(value: T): T {
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function matches<T extends BaseRecord>(record: T, where?: Partial<T>): boolean {
  if (!where) return true
  for (const [key, expected] of Object.entries(where)) {
    if (expected === undefined) continue
    const actual = (record as any)[key]
    if (expected && typeof expected === "object") {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) return false
    } else if (actual !== expected) return false
  }
  return true
}

function compareRecords<T extends BaseRecord>(left: T, right: T, orderBy?: string): number {
  if (!orderBy) return 0
  const a = (left as any)[orderBy]
  const b = (right as any)[orderBy]
  if (a === b) return 0
  if (a === undefined || a === null) return -1
  if (b === undefined || b === null) return 1
  return a > b ? 1 : -1
}

export class MemoryRepository<T extends BaseRecord> implements Repository<T> {
  private readonly records = new Map<string, T>()

  async findById(id: string): Promise<T | null> {
    const record = this.records.get(id)
    return record ? clone(record) : null
  }

  async findOne(where: Partial<T>): Promise<T | null> {
    for (const record of this.records.values()) {
      if (matches(record, where)) return clone(record)
    }
    return null
  }

  async findMany(where?: Partial<T>, query: RepositoryQuery = {}): Promise<T[]> {
    let items = [...this.records.values()].filter(record => matches(record, where))
    if (query.orderBy) {
      const direction = query.order === "desc" ? -1 : 1
      items = items.sort((left, right) => direction * compareRecords(left, right, query.orderBy))
    }
    const offset = Math.max(0, query.offset ?? 0)
    const limit = query.limit === undefined ? items.length : Math.max(0, query.limit)
    return items.slice(offset, offset + limit).map(clone)
  }

  async count(where?: Partial<T>): Promise<number> {
    return [...this.records.values()].filter(record => matches(record, where)).length
  }

  async create(data: RepositoryData<T>): Promise<T> {
    const now = new Date().toISOString()
    const record = {
      ...clone(data),
      id: data.id ?? crypto.randomUUID(),
      createdAt: data.createdAt ?? now,
      updatedAt: data.updatedAt ?? now,
    } as T
    this.records.set(record.id, record)
    return clone(record)
  }

  async update(id: string, patch: Partial<T>): Promise<T | null> {
    const current = this.records.get(id)
    if (!current) return null
    const next = {
      ...current,
      ...clone(patch),
      id,
      createdAt: current.createdAt,
      updatedAt: (patch as any).updatedAt ?? new Date().toISOString(),
    } as T
    this.records.set(id, next)
    return clone(next)
  }

  async delete(id: string): Promise<boolean> {
    return this.records.delete(id)
  }

  async clear(): Promise<void> {
    this.records.clear()
  }

  snapshot(): Map<string, T> {
    return new Map([...this.records].map(([id, record]) => [id, clone(record)]))
  }

  restore(snapshot: Map<string, T>): void {
    this.records.clear()
    for (const [id, record] of snapshot) this.records.set(id, clone(record))
  }
}

/**
 * Dependency-free, tenant-aware adapter for tests, demos and agent evaluations.
 * Every repository follows the same CRUD semantics as generated ORM adapters.
 */
export class MemoryKitLogisticsAdapter implements KitLogisticsAdapter {
  readonly name = "memory"
  readonly version = "0.1.0-beta.2"
  readonly capabilities: CapabilityId[] = [...CAPABILITIES]

  readonly shipments = new MemoryRepository<Shipment>()
  readonly carriers = new MemoryRepository<Carrier>()
  readonly tracking = new MemoryRepository<TrackingEvent>()
  readonly routes = new MemoryRepository<Route>()
  readonly warehouses = new MemoryRepository<Warehouse>()
  readonly inventory = new MemoryRepository<InventoryRecord>()
  readonly movements = new MemoryRepository<WarehouseMovement>()
  readonly pods = new MemoryRepository<ProofOfDelivery>()
  readonly etas = new MemoryRepository<Eta>()
  readonly audits = new MemoryRepository<AuditRecord>()

  private queue: Promise<unknown> = Promise.resolve()

  /**
   * Serialized transaction: concurrent callbacks run one at a time and every
   * repository is restored from its snapshot if the callback throws.
   */
  async transaction<T>(fn: (adapter: KitLogisticsAdapter) => Promise<T>): Promise<T> {
    const repositories = this.repositories()
    const run = async (): Promise<T> => {
      const snapshots = repositories.map(repository => repository.snapshot())
      try {
        return await fn(this)
      } catch (error) {
        repositories.forEach((repository, index) => repository.restore(snapshots[index]))
        throw error
      }
    }
    const next = this.queue.then(run, run)
    this.queue = next.then(() => undefined, () => undefined)
    return next
  }

  private repositories(): Array<MemoryRepository<any>> {
    return [
      this.shipments, this.carriers, this.tracking, this.routes, this.warehouses,
      this.inventory, this.movements, this.pods, this.etas, this.audits,
    ]
  }
}

const COLLECTIONS = [
  "shipments",
  "carriers",
  "tracking",
  "routes",
  "warehouses",
  "inventory",
  "movements",
  "pods",
  "etas",
  "audits",
] as const

const REPOSITORY_METHODS = [
  "findById", "findOne", "findMany", "count", "create", "update", "delete",
] as const

/**
 * Fail-closed adapter validation: an incomplete adapter is refused before the
 * first request and every missing operation is named.
 */
export function validateKitLogisticsAdapter(adapter: unknown): asserts adapter is KitLogisticsAdapter {
  if (!adapter || typeof adapter !== "object") {
    throw new LogisticsError(LOGISTICS_ERRORS.ADAPTER_MISSING, {
      hint: "Fournissez un adaptateur via kitLogistics.adapter, setKitLogisticsAdapter() ou MemoryKitLogisticsAdapter.",
    })
  }
  const candidate = adapter as Record<string, any>
  const missing: string[] = []
  if (typeof candidate.name !== "string" || !candidate.name) missing.push("name")
  if (typeof candidate.version !== "string" || !candidate.version) missing.push("version")
  if (!Array.isArray(candidate.capabilities)) missing.push("capabilities")
  if (typeof candidate.transaction !== "function") missing.push("transaction")
  for (const collection of COLLECTIONS) {
    const repository = candidate[collection]
    if (!repository || typeof repository !== "object") {
      for (const method of REPOSITORY_METHODS) missing.push(`${collection}.${method}`)
      continue
    }
    for (const method of REPOSITORY_METHODS) {
      if (typeof repository[method] !== "function") missing.push(`${collection}.${method}`)
    }
  }
  if (missing.length) {
    throw new LogisticsError(LOGISTICS_ERRORS.ADAPTER_INCOMPLETE, {
      adapter: typeof candidate.name === "string" ? candidate.name : "unknown",
      missing,
      hint: `Implémentez les opérations manquantes: ${missing.join(", ")}.`,
    })
  }
}
