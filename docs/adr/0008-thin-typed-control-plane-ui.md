# ADR 0008: Thin typed control-plane UI

## Context

The product must be driven from a browser while continuing to support API clients and manually authored JSON. Duplicating validation or business rules in React would let behavior drift from the API and make future clients inconsistent.

## Decision

Build the UI as a thin React control plane over the versioned REST API. It imports shared TypeScript transport types, keeps workflow and dataset definitions as JSON, and treats server validation and domain services as authoritative. UI state is scoped by organization, project and application; durable resources are always rediscovered from list APIs.

Every browser request carries a generated request ID and records a small client observation with route, status and duration. Execution polling reads durable run details and stops when the run reaches a terminal state.

## Consequences

- CLI, API and UI workflows use the same backend semantics.
- Browser code remains independent of PostgreSQL, queues and Playwright.
- The initial editor is JSON-first; a visual builder can later generate the same contracts.
- Temporary actor identity and local scope storage are development conveniences, not authentication.
- Client observations provide correlation and latency evidence without introducing a separate browser telemetry backend yet.
