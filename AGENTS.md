# AGENTS.md — @raiton/kit-logistics

## Purpose

Logistics vertical for Raiton: shipments, parcels, carriers, tracking, routes, warehouse, proof of
delivery and ETA. The kit orchestrates the host Raiton runtime (CQRS, events, queues, auth, MCP,
Studio, CLI) and never reimplements them.

## Commands

```bash
bun install
bun run typecheck
bun test tests
bun run source/bin/index.ts kit-logistics doctor --json
```

## Invariants

- Each capability is independently enableable; the dependency graph is fail-closed:
  `carriers`, `tracking`, `routes`, `warehouse` require `shipments`; `pod` and `eta` require
  `tracking` (and therefore `shipments`); `foundation` is implicit. A disabled capability throws
  `LOGISTICS_CAPABILITY_DISABLED` and mounts nothing.
- Configuration and secrets are validated at startup and fail closed
  (`LOGISTICS_CONFIG_INVALID`, `LOGISTICS_CAPABILITY_*`, `LOGISTICS_SECRET_MISSING`,
  `LOGISTICS_ADAPTER_INCOMPLETE`).
- Tenant-scoped reads and writes never cross tenants. In `mode: "multi"` an absent tenant is refused
  with `LOGISTICS_TENANT_REQUIRED`; foreign records return the same not-found refusal. Addresses are
  masked in events/logs and PODs never cross tenants.
- Core is ORM-agnostic: persistence goes through `KitLogisticsAdapter` (repositories + serialized
  transaction). Optional `@raiton/*` peers are never imported statically; use `LogisticsHooks`.
- Every action has one CQRS contract and handler reused by REST, GraphQL, MCP, Studio and CLI.
- Carrier providers are injected; deterministic test labels/tracking never contact a real carrier.
  Disabled carriers refuse shipments and labels with a trace and a deny audit entry.
- Tracking ingestion is idempotent by external event id or carrier+tracking+sequence; inconsistent
  or out-of-sequence events are rejected without corrupting the timeline.
- POD uses vault hook or deterministic HMAC fallback with `LOGISTICS_SIGNING_KEY`; verification
  detects hash and signature tampering; disputes are audited.
- ETA handles missing tracking (`unknown`), failed tracking (`failed`), delivered (`delivered`) and
  delayed (alert + notification) explicitly.
- Public errors carry stable `LOGISTICS_*` codes, HTTP status and French default message.
- No secret, real credential or PII in logs, events, errors, fixtures, snapshots or generated files.
- Metrics are opt-in (`metrics.enabled`).

## Layout

- `source/types.ts` — capabilities, entities, config, adapter, hooks, health, provider contracts.
- `source/errors.ts` — `LOGISTICS_*` catalogue and `LogisticsError`.
- `source/config.ts` — defaults, normalization, validation, secrets, config file, migrations.
- `source/adapters/` — memory adapter and deterministic fake carrier provider.
- `source/services/` — shipments, carriers, tracking, routes, warehouse, pod, eta, support.
- `source/events.ts`, `source/kernel.ts`, `source/plugin.ts` — events, kernel/runtime, plugin, health.
- `source/cqrs/`, `source/http/`, `source/controllers/`, `source/mcp/`, `source/graphql/`,
  `source/agents/`, `source/studio/` — surfaces.
- `source/jobs.ts`, `source/persistence/`, `source/cli/`, `source/commands/`, `source/bin/`,
  `main.console.ts`, `source/decorators.ts`, `source/artifacts.ts`, `source/index.ts`.
- `tests/` — deterministic suite (injected clock/hooks/providers, no network).

## Documentation

Every public document exists in English (`*.md`) and French (`*.fr.md`). `README.md` is the English
reference and `README.fr.md` its faithful translation. `README.en.md` is forbidden. `specs/` and
`.specify/` stay local and untracked.
