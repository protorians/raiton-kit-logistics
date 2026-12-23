# Changelog

All notable changes to @raiton/kit-logistics are documented here.

## 0.1.0-beta.2 — 2026-12-23

### Added

- Decorated mountable artifacts (controllers, CQRS handlers, GraphQL resolvers, MCP servers, schedulers and queue processors) with `@Hookable()` so host applications can observe them with `@HookFor` hooks, plus `tests/hookable.test.ts`.

### Changed

- Raised the Raiton target framework range to `6.23.2-beta.51` across the manifest, configuration and documentation.
- Aligned bilingual documentation with English as the default version.

## 0.1.0-beta.1

### Added

- Full logistics kit implementation: capabilities `foundation`, `shipments`, `carriers`, `tracking`,
  `routes`, `warehouse`, `pod`, `eta` with fail-closed dependency validation and alias/3-digit code
  normalization.
- Domain services for shipments and deterministic test labels, carrier contracts/tariffs/providers,
  idempotent tracking timelines, deterministic route optimization and stop lifecycle, warehouse
  locations/stock/movements/counts, signed proof of delivery with verification and disputes, and ETA
  with delay alerts and history.
- ORM-agnostic adapter contract (`KitLogisticsAdapter`) with repositories and serialized
  transaction, in-memory adapter, and persistence model/generator for PostgreSQL, MySQL and SQLite
  with Prisma/Drizzle/TypeORM/Kysely/Sequelize/generic skeletons.
- Typed lifecycle events, audit trail with secret/PII sanitization, opt-in metrics and optional
  hooks for notify, search, storage, workflow, realtime, compliance, vault and metrics.
- Schema-first CQRS contracts and handlers, REST controller with public health and JWT/scoped routes,
  optional GraphQL resolver, MCP tools, agent tools, Studio resources and filtered job descriptors.
- `raiton kit-logistics` CLI (`init`, `seed`, `doctor`, `capabilities`, `generate`, `shipment`,
  `track`) with readable and JSON output, dry-run, force refusal, destructive confirmation and stable
  exit codes.
- Bilingual documentation (English/French), error catalogue, `AGENTS.md`, `llms.txt` and a
  deterministic test suite.

## 0.0.1

### Added

- Initialisation of the @raiton/kit-logistics package and repository.
