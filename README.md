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
  observability/       Logging, tracing and metrics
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

Phase 1 provides the runnable repository foundation. It does not yet execute workflows or persist product data. See [the Phase 1 architecture note](docs/architecture/phase-1-foundation.md) and [architecture decisions](docs/adr/).
