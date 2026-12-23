# ADR 0001: TypeScript and Playwright monorepo

- Status: Accepted
- Date: 2026-12-23

## Context

The product needs one type system across its UI, API, workflow contracts and execution workers. It must automate unrelated web applications while keeping application-specific behavior outside the core engine.

## Decision

Use a strict TypeScript pnpm workspace. Use Playwright as the browser adapter inside execution workers. The initial deployables are `web`, `api` and `worker`; shared runtime contracts live in independently versionable workspace packages.

## Consequences

- The UI, API and worker share validated contracts without duplicating request types.
- Browser binaries and browser processes are owned by workers, never by the API.
- Playwright is an execution dependency, not the workflow language.
- A workspace package may not import from an application.
