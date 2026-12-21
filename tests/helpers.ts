import "reflect-metadata"
import {MemoryKitLogisticsAdapter} from "../source/adapters/memory.ts"
import {createKitLogisticsKernel, KitLogisticsKernel, KitLogisticsRuntime, setKitLogisticsAdapter} from "../source/kernel.ts"
import {CAPABILITIES, type Address, type LogisticsConfigInput, type LogisticsHooks, type OperationContext, type ParcelInput} from "../source/types.ts"

process.env.LOGISTICS_SIGNING_KEY = "test-logistics-signing-key"
process.env.LOGISTICS_WEBHOOK_SECRET = "test-logistics-webhook-secret"

export const ALL_CAPABILITIES = [...CAPABILITIES] as const

export interface TestClock {
  value: number
  now: () => number
  advance: (seconds: number) => void
}

export function createClock(start = Date.parse("2026-01-01T00:00:00.000Z")): TestClock {
  const clock: TestClock = {
    value: start,
    now: () => clock.value,
    advance: (seconds: number) => {
      clock.value += seconds * 1000
    },
  }
  return clock
}

export function context(overrides: OperationContext = {}): OperationContext {
  return {
    actorId: "actor-1",
    tenantId: null,
    correlationId: "corr-1",
    ...overrides,
  }
}

export function address(overrides: Partial<Address> = {}): Address {
  return {
    line1: "10 rue de l'Expédition",
    city: "Paris",
    postalCode: "75010",
    country: "FR",
    contactName: "Dépôt Test",
    email: "depot@example.test",
    ...overrides,
  }
}

export function parcel(weightKg = 2, overrides: Partial<ParcelInput> = {}): ParcelInput {
  return {
    weightKg,
    dimensions: {lengthCm: 30, widthCm: 20, heightCm: 15},
    description: "Colis test",
    ...overrides,
  }
}

export interface Harness {
  kernel: KitLogisticsKernel
  adapter: MemoryKitLogisticsAdapter
  clock: TestClock
}

export async function setupKernel(options: {
  config?: LogisticsConfigInput
  adapter?: MemoryKitLogisticsAdapter
  clock?: TestClock
  hooks?: LogisticsHooks
  signingKey?: string
  env?: Record<string, string | undefined>
  validateSecrets?: boolean
  workdir?: string
} = {}): Promise<Harness> {
  KitLogisticsRuntime.reset()
  setKitLogisticsAdapter(null)
  const adapter = options.adapter ?? new MemoryKitLogisticsAdapter()
  const clock = options.clock ?? createClock()
  const kernel = await createKitLogisticsKernel({
    capabilities: [...ALL_CAPABILITIES],
    ...options.config,
  }, {
    adapter,
    now: clock.now,
    hooks: options.hooks,
    signingKey: options.signingKey ?? process.env.LOGISTICS_SIGNING_KEY,
    env: options.env ?? process.env,
    validateSecrets: options.validateSecrets,
    workdir: options.workdir,
  })
  KitLogisticsRuntime.use(kernel)
  return {kernel, adapter, clock}
}

export async function createLabeledShipment(harness: Harness, overrides: Partial<Parameters<KitLogisticsKernel["shipments"]["create"]>[0]> = {}, ctx = context()) {
  const shipment = await harness.kernel.shipments.create({
    sender: address(),
    recipient: address({line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002", contactName: "Client Test", lat: 45.764, lng: 4.8357}),
    parcels: [parcel()],
    ...overrides,
  }, ctx)
  return harness.kernel.shipments.generateLabel(shipment.id, ctx)
}

export function clean(): void {
  KitLogisticsRuntime.reset()
  setKitLogisticsAdapter(null)
}
