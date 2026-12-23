# Autrilo Automation Product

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
  security/            Identity, RBAC, vault crypto and artifact signing primitives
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

If PostgreSQL port `5432` is already occupied, set matching values in `.env`, for example `POSTGRES_PORT=55432` and `DATABASE_URL=postgresql://autrilo:autrilo@127.0.0.1:55432/autrilo`.

Playwright browser binaries are intentionally installed separately:

```bash
pnpm browser:install
```

## Quality gates

```bash
pnpm check
pnpm build
pnpm security:check
```

`pnpm check` runs formatting verification, linting, strict type checking and unit/integration tests. CI runs the same commands.

## Current scope

R12 adds user registration/login, organization and project RBAC, tenant authorization, an encrypted secret vault, security audit trails, Redis-backed limits and quotas, signed artifact access, project data retention, and automated security/dependency scanning. Email verification, SSO/SAML and backup/disaster recovery are deliberately deferred.

Open `http://127.0.0.1:5173` after `pnpm dev`, create an account, and use the Security tab to manage members, project roles, secrets and retention. See [the R12 security architecture](docs/architecture/r12-security-and-multi-tenancy.md), [the R7 recorder architecture](docs/architecture/r7-complete-recorder.md), and [architecture decisions](docs/adr/).
