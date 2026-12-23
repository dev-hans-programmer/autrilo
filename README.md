# Flits Automation Product

API-first, UI-driven web automation for multiple applications. The product uses TypeScript, Playwright and a strict separation between the control plane and browser execution workers.

## Repository layout

```text
apps/
  api/                 Express control-plane API
  worker/              Playwright execution-plane process
  web/                 React control-plane UI
packages/
  config/              Validated runtime configuration
  contracts/           Shared runtime and transport contracts
  domain/              Storage-agnostic control-plane rules
  observability/       Logging, tracing and metrics
  persistence/         PostgreSQL schema, migrations and repositories
infra/                 Local PostgreSQL, Redis, MinIO and OTLP collector
docs/                  Architecture decisions and operating conventions
```

## Prerequisites

- Node.js 22.14 or newer
- pnpm 12
- Docker with Compose for local dependencies

## Start locally

```bash
cp .env.example .env
pnpm install
pnpm infra:up
pnpm db:migrate
pnpm dev
```

The UI is available at `http://127.0.0.1:5173`, the API at `http://127.0.0.1:3000`, and the worker health endpoint at `http://127.0.0.1:3001/health/live`.

Playwright browser binaries are intentionally installed separately:

```bash
pnpm browser:install
```

## Quality gates

```bash
pnpm check
pnpm build
```

`pnpm check` runs formatting verification, linting, strict type checking and unit/integration tests. CI runs the same commands.

## Current scope

Phase 2 provides a durable, tenant-scoped registry for organizations, projects, applications, immutable application versions and environments. The Express API publishes its contract at `GET /api/v1/openapi.json` and writes mutation audit events transactionally.

Workflow authoring and browser execution are not implemented yet. See [the Phase 2 architecture note](docs/architecture/phase-2-control-plane.md) and [architecture decisions](docs/adr/).
