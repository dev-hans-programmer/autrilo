# Phase 1: Repository foundation

## Scope

Phase 1 creates a production-shaped skeleton without implementing workflow execution. It establishes deployable boundaries, dependency direction, runtime configuration, health contracts, structured logging, OpenTelemetry export, local infrastructure and automated quality gates.

## Dependency direction

```text
apps/web ────────────────┐
apps/api ────────────────┼──> packages/contracts
apps/worker ─────────────┘
      │
      ├──> packages/config
      └──> packages/observability
```

Applications may depend on packages. Packages must never depend on applications. The API and worker must not import from each other.

## Runtime boundaries

- `apps/web`: UI-driven control plane shell.
- `apps/api`: Express HTTP API and orchestration boundary.
- `apps/worker`: execution-plane process; Playwright is installed here only.
- `packages/contracts`: runtime-validated transport and domain contracts.
- `packages/config`: fail-fast environment parsing.
- `packages/observability`: correlated JSON logs, traces and metrics.
- `infra`: local PostgreSQL, Redis, object storage and OTLP collector.

## Phase 1 exit criteria

- A clean checkout installs with one lockfile.
- Formatting, linting, type checking, tests and builds pass.
- API and worker expose contract-valid liveness endpoints.
- Web UI reports API availability.
- API and worker emit structured logs, traces and metrics.
- Local infrastructure is reproducible with Docker Compose.
- CI runs the same quality gates used locally.

Workflow persistence, BullMQ orchestration, Playwright execution and artifact storage begin in later vertical-slice phases.
