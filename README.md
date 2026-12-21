# @raiton/kit-logistics — Logistics Kit

**English** | [Français](./README.fr.md)

> Shipments, carriers, tracking, routes, warehouse, proof of delivery and ETA.

**Family**: Domain Kits  
**Target framework**: Raiton `6.22.0-beta.48`  
**Current version**: `0.1.0-beta.1`

## Quick start

```bash
bun add @raiton/kit-logistics raiton
export LOGISTICS_SIGNING_KEY="change-me-in-production"
bun raiton kit-logistics init --capabilities shipments,carriers,tracking,routes,warehouse,pod,eta
bun raiton kit-logistics doctor --json
```

```ts
import {MemoryKitLogisticsAdapter, createKitLogisticsKernel} from "@raiton/kit-logistics"

const kernel = await createKitLogisticsKernel(
  {capabilities: ["shipments", "carriers", "tracking", "pod", "eta"]},
  {
    adapter: new MemoryKitLogisticsAdapter(),
    signingKey: process.env.LOGISTICS_SIGNING_KEY,
  },
)

const shipment = await kernel.shipments.create({
  sender: {line1: "10 rue de l'Expédition", city: "Paris", postalCode: "75010", country: "FR"},
  recipient: {line1: "12 avenue du Marché", city: "Lyon", postalCode: "69002", country: "FR"},
  parcels: [{weightKg: 2, dimensions: {lengthCm: 30, widthCm: 20, heightCm: 15}}],
}, {actorId: "seller-1"})

const labeled = await kernel.shipments.generateLabel(shipment.id, {actorId: "seller-1"})
await kernel.tracking.ingest({
  shipmentId: shipment.id,
  eventId: "evt-1",
  sequence: 1,
  status: "delivered",
  source: "webhook",
}, {actorId: "carrier-webhook"})
```

In a Raiton application, mount the Bolt through the **Artifact Bridge**: `package.json` declares
`"raiton": { "artifacts": "./source/artifacts.ts", "cli": "./main.console.ts" }`. The consumer does
not register routes, jobs or MCP tools by hand.

## Purpose

`@raiton/kit-logistics` assembles a logistics vertical: shipments and parcels, carrier contracts,
idempotent tracking timelines, delivery routes, warehouse inventory and movements, signed proof of
delivery and ETA with delay alerts. It orchestrates Raiton primitives (events, CQRS, jobs, contracts,
MCP, Studio, auth guards) and never reimplements them.

It is **not** a full TMS/WMS, a carrier, a geolocation system, an ERP, or a fork of
`@raiton/search`, `@raiton/notify` or `@raiton/workflow`. Optional peers are consumed only through
injected hooks; the core never imports them statically.

## Capabilities

| Capability | Description | Depends on |
|---|---|---|
| `foundation` | Kernel, validated config, adapter, plugin, health, CLI. | — |
| `shipments` | Shipments, parcels, addresses, options, statuses and deterministic test labels. | foundation |
| `carriers` | Carrier contracts, services, capabilities, tariffs, label/tracking providers and disabled-carrier refusal. | shipments |
| `tracking` | Idempotent tracking events, webhook/import ingestion, ordered timeline and status transitions. | shipments |
| `routes` | Routes, vehicles, drivers, stops, deterministic optimization, stop lifecycle and exceptions. | shipments |
| `warehouse` | Warehouses, locations, stock, receive/putaway/move/pick/pack/ship, counts, adjustments and low stock. | shipments |
| `pod` | Proof of delivery with signature, photo reference, timestamp, HMAC/vault signature, verification and disputes. | tracking |
| `eta` | ETA computation with confidence, promised-window delay detection, alerts, notifications and history. | tracking |

Capabilities may be given by canonical name, alias (`expeditions`, `wms`, `proof`, …) or 3-digit code
(`001`–`008`). `foundation` is implicit. Missing dependencies fail closed with
`LOGISTICS_CAPABILITY_DEPENDENCY`; unknown capabilities raise `LOGISTICS_CAPABILITY_UNKNOWN`. A
disabled capability throws `LOGISTICS_CAPABILITY_DISABLED` and mounts no route, table, command, job
or MCP tool.

## Responsibilities split with Raiton

- **Kit**: domain model, validation, tenant isolation, state machines, deterministic test labels and
  providers, audit trail, capability gating, quotas, adapter contract and health diagnostics.
- **Raiton**: HTTP router, auth guards/scopes, CQRS buses, events, queues/scheduler, configuration,
  container, GraphQL, MCP runtime, Studio and CLI harvesting.
- **Optional peers**: `@raiton/realtime` (tracking/ETA broadcasts), `@raiton/search` (shipment index),
  `@raiton/notify` (status/delay notifications), `@raiton/workflow` (exceptions/disputes/delays),
  `@raiton/storage` (POD photos), `@raiton/compliance` (retention/proof events), `@raiton/vault` (POD
  signatures), `@raiton/auth`, `@raiton/studio`, `@raiton/agents`, `@raiton/ai` — all optional and
  injected through `LogisticsHooks`.

## Configuration

`raiton-kit-logistics.config.json` (or `raiton-logistics.config.json`, or `raiton.config.ts` under
`kitLogistics` / `logistics`) is validated at startup. Defaults include:

- `defaultCarrier: "fake"`, `defaultService: "standard"` (a deterministic fake carrier is registered
  automatically when `carriers` is active).
- `parcels`: max weight 30 kg, max dimensions 120×80×80 cm, 50 parcels per shipment.
- `tracking`: 90-day retention, stale after 24 h, deduplication enabled.
- `eta`: 50 km/h average speed, 15 min handling, confidence 0.7, delay threshold 30 min, optimistic
  0.9 / pessimistic 1.25 windows.
- `routes`: 50 stops, 1000 kg, 480 min, `nearest` deterministic optimizer.
- `warehouse`: `RECEIVING`, `STORAGE`, `PICKING`, `SHIPPING` default locations, low-stock threshold 5.
- `quotas`: 5000 shipments and 1000 routes per tenant, 500 tracking events per shipment.
- `persistence`: dialect `postgres`, directory `source/database`, manifest
  `.raiton/kit-logistics-manifest.json`.
- Secrets: `LOGISTICS_SIGNING_KEY` (required for POD HMAC fallback and fail-closed plugin validation)
  and `LOGISTICS_WEBHOOK_SECRET` (optional unless `secrets.requireWebhookSecret` is enabled).

## Surfaces

- **REST**: `LogisticsController` under `/logistics`, public health check, JWT-protected routes with
  scopes `logistics:shipment`, `logistics:track`, `logistics:route`, `logistics:pod`,
  `logistics:write`, `logistics:read`.
- **CQRS**: one command/query contract and handler per action shared by every surface.
- **GraphQL**: optional guarded `LogisticsGraphQLResolver` delegating to the same services.
- **MCP**: `logistics.shipment` (`logistics:shipment`), `logistics.track` (`logistics:track`),
  `logistics.route` (`logistics:route`), `logistics.pod` (`logistics:pod`).
- **Agents**: `LOGISTICS_AGENT_TOOLS` thin adapters without any LLM coupling.
- **Studio**: `LOGISTICS_STUDIO_RESOURCES` generated from the public contracts.
- **CLI**: `raiton kit-logistics init|seed|doctor|capabilities|generate|shipment|track` with readable
  output, `--json`, `--dry-run`, `--force`, destructive confirmation and exit codes `0` success,
  `1` client/refusal, `2` server/config failure.
- **Jobs**: `planKitLogisticsJobs(config)` filters tracking polling, ETA refresh, route optimization,
  warehouse sync, POD retention and delivery notifications by active capability, with deduplication
  keys, retries and DLQ.
- **Persistence**: ORM-agnostic `KitLogisticsAdapter` with repositories + serialized transaction;
  `MemoryKitLogisticsAdapter` for tests/demos; `planPersistence` / `writePersistence` generate
  multi-dialect SQL, table maps and Prisma/Drizzle/TypeORM/Kysely/Sequelize/generic skeletons.

## Implementation delivered

- `source/types.ts` — capabilities, entities, config, adapter, hooks, health and provider contracts.
- `source/errors.ts` — stable `LOGISTICS_*` French catalogue with HTTP status and docs links.
- `source/config.ts` — defaults, capability normalization/dependency validation, bounds, secrets,
  config file load/write, pending migrations.
- `source/adapters/memory.ts`, `source/adapters/carriers.ts` — memory adapter and deterministic fake
  carrier provider / test label generator.
- `source/services/` — shipments, carriers, tracking, routes, warehouse, POD, ETA, sanitization helpers.
- `source/events.ts`, `source/kernel.ts`, `source/plugin.ts` — typed lifecycle events, kernel/runtime,
  hooks, audit, health and idempotent plugin.
- `source/cqrs/`, `source/http/`, `source/controllers/`, `source/mcp/`, `source/graphql/`,
  `source/agents/`, `source/studio/` — schema-first surfaces.
- `source/jobs.ts`, `source/persistence/`, `source/cli/`, `source/commands/`, `source/bin/`,
  `main.console.ts`, `source/decorators.ts`, `source/artifacts.ts`, `source/index.ts`.

## Documentation

- [Error catalogue (English)](./docs/errors.md) — [Catalogue d'erreurs (Français)](./docs/errors.fr.md)
- [Agent guide](./AGENTS.md) — [LLM summary](./llms.txt)
- [Changelog](./CHANGELOG.md)

## Tests

```bash
bun install
bun run typecheck
bun test tests
```

The suite is deterministic: injected clock, memory adapter, injected hooks/providers, no network and
no real secrets. It covers exports/manifest/Artifact Bridge, config/capabilities/dependencies,
adapter fail-closed validation, shipments/labels/cancellation, carriers/tariffs/providers, tracking
idempotence/timeline/transitions, route optimization/lifecycle, warehouse stock/movements,
POD integrity/tamper/dispute, ETA delays/missing tracking, multi-tenant isolation, surfaces, CLI,
jobs and persistence SQL.

## Deployment modes

- **Single-tenant** (`mode: "single"`, default): records store `tenantId: null` or the explicit
  request tenant.
- **Multi-tenant** (`mode: "multi"`): the tenant is always resolved server-side; an absent tenant is
  refused with `LOGISTICS_TENANT_REQUIRED`, and foreign shipments, tracking, routes, warehouses, POD
  and ETA return the same not-found refusal without revealing existence.
- **Persistence**: run `raiton kit-logistics generate --orm <orm> --dialect <dialect>` to produce SQL
  and adapter skeletons; migrations are never applied automatically in production. Health reports
  pending migrations with remediation.
- **Secrets**: `LOGISTICS_SIGNING_KEY` is mandatory when the plugin is enabled; missing secrets fail
  startup closed.

## Principles

- Fail closed: invalid config, missing secrets, unknown capabilities, missing dependencies,
  incomplete adapters, quota overruns and disabled carriers are explicit actionable errors.
- Tenant isolation and PII minimisation: addresses are masked in events/logs, secrets are redacted,
  PODs never cross tenants.
- ORM-agnostic core and no static optional peer imports.
- Every action has one CQRS handler reused by REST, GraphQL, MCP, Studio and CLI.
- Events are typed, UTC-timestamped, attributable to actor/tenant and sanitized.
- Metrics are opt-in (`metrics.enabled`) and cost nothing when disabled.

## License

MIT
