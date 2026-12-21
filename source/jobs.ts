import type {CapabilityId, LogisticsConfig} from "./types.ts"

export interface LogisticsJobDefinition {
  name: string
  queue: string
  capability: CapabilityId
  description: string
  deduplicationKey: string
  idempotent: boolean
  retry: {attempts: number; backoffMs: number}
  dlq: boolean
  timeoutMs: number
  schedule: string | null
}

/**
 * Job descriptors consumed by the host Raiton queue. The kit never implements
 * a queue: it declares names, deduplication keys, retries and DLQ semantics and
 * the host applies its own outbox and retry policy.
 */
export const LOGISTICS_JOBS: readonly LogisticsJobDefinition[] = [
  {
    name: "logistics.tracking.poll",
    queue: "logistics-tracking",
    capability: "tracking",
    description: "Interroge les transporteurs actifs pour récupérer les événements de suivi.",
    deduplicationKey: "logistics:tracking:poll:{carrierCode}:{trackingNumber}",
    idempotent: true,
    retry: {attempts: 5, backoffMs: 30_000},
    dlq: true,
    timeoutMs: 60_000,
    schedule: "*/5 * * * *",
  },
  {
    name: "logistics.eta.refresh",
    queue: "logistics-eta",
    capability: "eta",
    description: "Recalcule l'ETA et détecte les retards des expéditions actives.",
    deduplicationKey: "logistics:eta:refresh:{tenantId}:{shipmentId}",
    idempotent: true,
    retry: {attempts: 3, backoffMs: 60_000},
    dlq: true,
    timeoutMs: 30_000,
    schedule: "*/15 * * * *",
  },
  {
    name: "logistics.route.optimize",
    queue: "logistics-routes",
    capability: "routes",
    description: "Optimise une tournée planifiée selon les fenêtres et capacités déclarées.",
    deduplicationKey: "logistics:route:optimize:{tenantId}:{routeId}",
    idempotent: true,
    retry: {attempts: 3, backoffMs: 30_000},
    dlq: true,
    timeoutMs: 120_000,
    schedule: null,
  },
  {
    name: "logistics.warehouse.sync",
    queue: "logistics-warehouse",
    capability: "warehouse",
    description: "Synchronise les niveaux de stock et signale les ruptures ou stocks négatifs.",
    deduplicationKey: "logistics:warehouse:sync:{tenantId}:{warehouseId}",
    idempotent: true,
    retry: {attempts: 5, backoffMs: 60_000},
    dlq: true,
    timeoutMs: 300_000,
    schedule: "0 * * * *",
  },
  {
    name: "logistics.pod.retention",
    queue: "logistics-pod",
    capability: "pod",
    description: "Applique la politique de rétention et d'expiration des preuves de livraison.",
    deduplicationKey: "logistics:pod:retention:{tenantId}:{date}",
    idempotent: true,
    retry: {attempts: 3, backoffMs: 120_000},
    dlq: true,
    timeoutMs: 300_000,
    schedule: "0 2 * * *",
  },
  {
    name: "logistics.notification.deliver",
    queue: "logistics-notify",
    capability: "tracking",
    description: "Envoie les notifications de statut et de retard via @raiton/notify.",
    deduplicationKey: "logistics:notify:{tenantId}:{shipmentId}:{status}",
    idempotent: true,
    retry: {attempts: 5, backoffMs: 15_000},
    dlq: true,
    timeoutMs: 30_000,
    schedule: null,
  },
]

export interface LogisticsJobPlan {
  jobs: LogisticsJobDefinition[]
  queues: string[]
  outbox: boolean
  dlq: boolean
  deduplication: boolean
}

export function planKitLogisticsJobs(config: Pick<LogisticsConfig, "capabilities">): LogisticsJobPlan {
  const enabled = new Set(config.capabilities)
  const jobs = LOGISTICS_JOBS
    .filter(job => enabled.has(job.capability))
    .map(job => ({...job, retry: {...job.retry}}))
  return {
    jobs,
    queues: [...new Set(jobs.map(job => job.queue))],
    outbox: enabled.has("shipments"),
    dlq: jobs.some(job => job.dlq),
    deduplication: jobs.every(job => Boolean(job.deduplicationKey)),
  }
}
