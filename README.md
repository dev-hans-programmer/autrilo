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
  dataset/             Versioned JSON dataset schema and validation
  domain/              Storage-agnostic control-plane rules
  execution/           Browser-independent workflow interpreter
  observability/       Logging, tracing and metrics
  persistence/         PostgreSQL schema, migrations and repositories
  queue/               BullMQ run dispatch adapter and worker contract
  recorder/            Durable embedded Playwright sessions, live view and origin policy
  workflow/            Generic versioned workflow language and validation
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

If PostgreSQL port `5432` is already occupied, set matching values in `.env`, for example `POSTGRES_PORT=55432` and `DATABASE_URL=postgresql://flits:flits@127.0.0.1:55432/flits`.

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

Phase 13 starts R6 with an embedded browser surface. Headless Chromium streams CDP screencast frames into Recorder Studio, while validated and ordered pointer and keyboard input is relayed back to the isolated browser. The existing semantic capture pipeline turns those interactions into editable steps that can be saved as a workflow.

Open `http://127.0.0.1:5173/#recorder` after `pnpm dev` to operate the browser directly inside the studio. See [the R6 embedded-browser architecture note](docs/architecture/phase-13-embedded-browser.md), [the R5 persistence boundary](docs/architecture/phase-12-recorder-persistence.md), and [architecture decisions](docs/adr/).
