# ADR 0006: Transactional outbox for run dispatch

- Status: Accepted
- Date: 2026-12-23

## Context

Run creation must persist product state in PostgreSQL and publish work to Redis. A direct database-write-then-queue-publish sequence can lose a run when the process fails between those operations. Queue delivery can also repeat after uncertain acknowledgements.

## Decision

Commit the run, immutable snapshot, audit event and pending outbox event in one PostgreSQL transaction. A retrying dispatcher publishes a stable BullMQ job ID derived from the run UUID, then marks the outbox event processed. Consumers treat delivery as at-least-once and apply status changes idempotently.

Require a project-scoped idempotency key for run submission. The same key and request returns the original run; different input with the same key is rejected.

## Consequences

- Redis outages delay dispatch without losing accepted user intent.
- PostgreSQL remains the authoritative source of run state.
- Duplicate delivery is expected and safe rather than assumed impossible.
- Outbox state and attempts add operational data and cleanup responsibilities.
- Browser execution can evolve independently behind the stable run job contract.
