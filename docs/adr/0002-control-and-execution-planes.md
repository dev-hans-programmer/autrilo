# ADR 0002: Separate control and execution planes

- Status: Accepted
- Date: 2026-12-23

## Decision

The Express API is the control plane. It will validate and persist definitions, create immutable run snapshots and enqueue work. Dedicated workers form the execution plane and will own Playwright, workflow interpretation and artifact capture.

## Invariants

1. The API process never starts a browser.
2. Queue messages contain immutable identifiers, not mutable drafts.
3. Workers tolerate at-least-once delivery.
4. Every request, job, attempt, step and artifact carries correlation identifiers.
5. Telemetry failure must not corrupt run or audit state.
