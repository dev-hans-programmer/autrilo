# ADR 0004: Versioned JSON workflow language

- Status: Accepted
- Date: 2026-12-23

## Context

The product must author workflows from JSON and eventually a UI, automate unrelated web applications, validate definitions before execution and preserve exactly what each run used.

## Decision

Define the core workflow language as a versioned, discriminated JSON schema in the dependency-free `@autrilo/workflow` package. Keep the initial primitive set small and browser-neutral. Prefer semantic locators, allow CSS as an escape hatch and exclude arbitrary JavaScript from the core language.

Workflows have mutable drafts protected by optimistic revisions. Publication creates an immutable database snapshot with its own sequential version, source revision and pinned application version.

## Consequences

- JSON files, API clients and the future UI share one runtime-validatable contract.
- Workers can execute immutable versions without reading mutable drafts.
- New step kinds require an explicit schema-version compatibility decision.
- Application-specific behavior belongs in future adapters or plugins rather than new core primitives by default.
- Power-user scripting requires a separately sandboxed capability and is not implicitly trusted.
