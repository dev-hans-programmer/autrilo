# ADR 0007: Browser-independent workflow interpreter

- Status: Accepted
- Date: 2026-12-23

## Context

The product uses Playwright today but the workflow language, persistence and API should not become coupled to one browser library. Tests also need deterministic execution without launching a browser.

## Decision

Place workflow interpretation, template resolution, assertions and runtime origin enforcement in `@autrilo/execution`. Define a narrow browser-session port for navigation, locators, input, text and screenshots. Keep the Playwright adapter inside the worker.

Represent each dataset row as an isolated run attempt. Persist attempt, step and artifact metadata in PostgreSQL. Send artifact bytes through a storage port and resolve secrets through a provider port.

## Consequences

- Engine behavior is testable without browsers or infrastructure.
- Playwright remains replaceable and cannot leak into workflow contracts.
- Browser contexts isolate dataset cases at a modest startup cost.
- Additional storage and secret providers can be added without engine changes.
- Crash recovery still requires an explicit worker lease and retry policy in a later phase.
