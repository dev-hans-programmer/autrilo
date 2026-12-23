# Phase 12 — Durable recorder recovery

## Outcome

R5 moves recorder drafts out of API-process memory. PostgreSQL stores a validated recorder aggregate containing tenant scope, lifecycle state, optimistic revision, allowed origins, recorded steps, sequenced events, active frame context, and expiry time.

## Write model

Every published recorder event schedules an ordered upsert of the complete aggregate. The in-process queue preserves event ordering and keeps browser interaction responsive. Persistence failures are emitted as structured `recorder.persistence.failed` logs with session correlation and never include captured values.

The database retains indexed status, revision, scope, and expiry columns next to the JSON snapshot. These columns support operational queries and cleanup without duplicating the aggregate's behavioral ownership.

## Recovery behavior

At API startup, expired rows are removed and unexpired aggregates are validated before hydration. Stopped, failed, and completed drafts retain their state and remain available through the existing APIs.

A browser process cannot be reconstructed safely after an API restart. Therefore a recovered `starting`, `recording`, `paused`, or `stopping` session becomes `failed` with an interruption reason and a sequenced `session.failed` event. Its captured draft remains editable and committable.

## Concurrency and shutdown

The recorder's existing optimistic `stepRevision` remains the write-conflict boundary. Graceful shutdown closes browsers, records their terminal lifecycle event, flushes the persistence queue, and only then closes PostgreSQL.

## Next boundary

R6 should extract browser ownership into a separately scalable session service and stream its viewport to the authoring UI. The API will retain tenant policy, draft ownership, and workflow compilation while the browser service owns Playwright processes and capacity.
