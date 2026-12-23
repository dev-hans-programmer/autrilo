# ADR 0008: Thin typed control-plane UI

## Context

The product must be driven from a browser while continuing to support API clients and manually authored JSON. Duplicating validation or business rules in React would let behavior drift from the API and make future clients inconsistent.

## Decision

Build the UI as a thin React control plane over the versioned REST API. It imports shared TypeScript transport types and treats server validation and domain services as authoritative. The visual workflow studio generates the same versioned workflow definition accepted by API and JSON clients; its raw JSON mode remains an escape hatch. UI state is scoped by organization, project and application; durable resources are always rediscovered from list APIs.

Every browser request carries a generated request ID and records a small client observation with route, status and duration. Execution polling reads durable run details and stops when the run reaches a terminal state.

## Consequences

- CLI, API and UI workflows use the same backend semantics.
- Browser code remains independent of PostgreSQL, queues and Playwright.
- Visual and JSON authoring remain two views over the same shared contracts; the browser does not invent a second execution model.
- Temporary actor identity and local scope storage are development conveniences, not authentication.
- Client observations provide correlation and latency evidence without introducing a separate browser telemetry backend yet.
