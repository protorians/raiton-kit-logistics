/**
 * Studio resources generated from the public logistics contracts.
 *
 * Studio consumes this metadata instead of owning a second admin UI or source
 * of truth. Every action delegates to the same CQRS handler as REST, MCP and
 * the CLI.
 */
export interface LogisticsStudioResource {
  id: string
  name: string
  label: string
  capability: string
  contract: string
  list?: string
  detail?: string
  actions: string[]
  sensitive?: boolean
}

export const LOGISTICS_STUDIO_RESOURCES: readonly LogisticsStudioResource[] = [
  {
    id: "shipments",
    name: "shipments",
    label: "Expéditions",
    capability: "shipments",
    contract: "logistics.shipment.list",
    list: "logistics.shipment.list",
    detail: "logistics.shipment.get",
    actions: ["logistics.shipment.create", "logistics.shipment.label.create", "logistics.shipment.cancel"],
    sensitive: true,
  },
  {
    id: "carriers",
    name: "carriers",
    label: "Transporteurs",
    capability: "carriers",
    contract: "logistics.carrier.list",
    list: "logistics.carrier.list",
    detail: "logistics.carrier.tariff",
    actions: ["logistics.carrier.register", "logistics.carrier.disable"],
  },
  {
    id: "tracking",
    name: "tracking",
    label: "Suivi",
    capability: "tracking",
    contract: "logistics.tracking.timeline",
    list: "logistics.tracking.timeline",
    actions: ["logistics.tracking.ingest", "logistics.tracking.webhook"],
  },
  {
    id: "routes",
    name: "routes",
    label: "Tournées",
    capability: "routes",
    contract: "logistics.route.list",
    list: "logistics.route.list",
    detail: "logistics.route.get",
    actions: [
      "logistics.route.create",
      "logistics.route.optimize",
      "logistics.route.start",
      "logistics.route.stop.complete",
      "logistics.route.stop.exception",
      "logistics.route.complete",
    ],
  },
  {
    id: "warehouses",
    name: "warehouses",
    label: "Entrepôts",
    capability: "warehouse",
    contract: "logistics.warehouse.list",
    list: "logistics.warehouse.list",
    actions: [
      "logistics.warehouse.create",
      "logistics.warehouse.location.create",
      "logistics.warehouse.move",
      "logistics.warehouse.pick",
    ],
  },
  {
    id: "pods",
    name: "pods",
    label: "Preuves de livraison",
    capability: "pod",
    contract: "logistics.pod.verify",
    detail: "logistics.pod.verify",
    actions: ["logistics.pod.capture", "logistics.pod.verify", "logistics.pod.dispute"],
    sensitive: true,
  },
  {
    id: "eta",
    name: "eta",
    label: "ETA",
    capability: "eta",
    contract: "logistics.eta.get",
    detail: "logistics.eta.get",
    actions: ["logistics.eta.update"],
  },
  {
    id: "health",
    name: "health",
    label: "Diagnostic",
    capability: "foundation",
    contract: "logistics.health",
    actions: [],
  },
]
