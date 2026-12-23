# Phase 5: Durable run orchestration

## Scope

Phase 5 turns published control-plane resources into reproducible run records and delivers them to an execution worker. A worker accepts a run and records ownership; browser execution, step results and artifacts deliberately begin in Phase 6.

## Architecture

```text
UI / API client
      │ POST run + Idempotency-Key
      ▼
RunService ── validate published references and trusted origin
      │
      ▼ one PostgreSQL transaction
runs + run_snapshots + outbox_events + audit_events
                              │
                              ▼ retrying dispatcher
                         BullMQ / Redis
                              │
                              ▼
                      execution worker
                              │
                              ▼
                    run status = accepted
```

PostgreSQL owns product truth. Redis is delivery infrastructure and can be rebuilt from pending outbox records. Queue publication never replaces durable run state.

## Immutable execution snapshot

Each run pins the exact application version, environment revision, workflow publication and optional dataset publication. The manifest embeds the validated workflow definition and dataset rows so execution does not depend on mutable drafts or extra control-plane reads. It also includes trusted origins, plugin identity, non-secret environment values, secret references and dataset content hash. Its canonical SHA-256 hash provides a compact integrity identity.

Secret references are snapshotted, but their values are never persisted in the manifest.

## Idempotency and delivery

`POST .../runs` requires `Idempotency-Key`. Repeating the same key and effective request returns the existing run; using that key for different input returns `409 CONFLICT`.

Run creation, its immutable snapshot, the `run.triggered` audit event and a pending outbox event commit atomically. The dispatcher publishes a stable `run-<uuid>` BullMQ job, then marks the outbox event processed and the run queued. Failed publication is retained with attempt metadata and a retry time. Both this boundary and BullMQ are at-least-once, so worker acceptance is idempotent.

## API surface

- `POST /organizations/:organizationId/projects/:projectId/runs`
- `GET /organizations/:organizationId/projects/:projectId/runs`
- `GET /organizations/:organizationId/projects/:projectId/runs/:runId`

The POST response is `202` for a newly created run and `200` for an idempotent replay. A returned new run may still show `pending`; clients use the status endpoint to observe `queued` and `accepted` transitions.

## Observability

- API readiness checks both PostgreSQL and Redis queue connectivity.
- Worker readiness checks PostgreSQL and BullMQ independently; liveness remains process-only.
- `run.trigger` and `run.accept` spans include tenant and run correlation fields.
- Dispatcher and worker logs expose stable events, run ID, job ID and worker ID.
- Durable status, snapshots, audit events and outbox attempt metadata support post-incident reconstruction.

## Exit criteria

- Run submission is tenant-scoped, idempotent and safe to retry.
- Published definitions and environment identity are frozen before dispatch.
- Database commits cannot silently lose queue work.
- A worker consumes the job and records acceptance idempotently.
- Queue and database readiness are externally visible.
- Fresh PostgreSQL and Redis integration tests and repository-wide quality gates pass.
