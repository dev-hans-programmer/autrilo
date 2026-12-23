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
  recorder/            Ephemeral Playwright recorder sessions and origin policy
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

Phase 9 adds the R2 recorder capture engine. A user can launch an isolated Chromium window and see clicks, fills, selections, and navigations become normalized steps in real time. Each element action includes ranked semantic locator candidates, confidence, an element fingerprint, and its page/frame context. Password values are redacted before they leave the browser page.

Open `http://127.0.0.1:5173/#recorder` after `pnpm dev`. Set `RECORDER_BROWSER_HEADLESS=false` to use the visible local recorder window. See [the R2 capture architecture note](docs/architecture/phase-9-recorder-capture.md), [the recorder foundation](docs/architecture/phase-8-recorder-foundation.md), and [architecture decisions](docs/adr/).
