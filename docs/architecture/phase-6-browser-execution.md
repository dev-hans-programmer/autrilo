# Phase 6: Observable browser execution

## Scope

Phase 6 executes immutable run snapshots in Chromium through Playwright. It persists one attempt per dataset row, every step result, extracted outputs and screenshot artifacts. Automatic evidence can be configured as `every-step`, `failures` or `off`; explicit screenshot steps remain independent of that setting. Scheduling, cancellation, retries with leases and remote browser grids remain later phases.

## Architecture

```text
BullMQ job
    │
    ▼
RunExecutor ── atomically claim run + create case attempts
    │
    ├── @autrilo/execution
    │      generic interpreter, templates, assertions, origin policy
    │
    ├── PlaywrightSessionFactory
    │      Chromium context per dataset case
    │
    ├── ArtifactStore
    │      S3-compatible MinIO adapter; filesystem test fallback
    │
    └── PostgreSQL
           run_attempts + run_step_results + run_artifacts
```

The execution package depends only on workflow and dataset contracts. It has no Playwright, PostgreSQL, Redis or Express dependency. Browser choice, storage and secret resolution are worker adapters.

## Case and lifecycle model

Each dataset row becomes a zero-based case with an isolated browser context and attempt record. Runs without a dataset execute once with an empty data object. A worker atomically transitions an accepted run to `running` while creating all attempts; duplicate deliveries cannot claim it again.

All cases execute even when another case fails. The run succeeds only when every case succeeds. Expected workflow/browser failures become durable failed attempts and complete the queue job; infrastructure exceptions are reported to BullMQ after a best-effort terminal transition.

## Workflow semantics

The engine supports all schema-version-1 steps: navigation, click, fill, option selection, waits, text assertions, text extraction and screenshots. Values and locator text support `data`, `env`, `output` and `secret` templates. Navigation targets are resolved against the snapshotted base URL and checked against the snapshotted origin allowlist after interpolation.

The default secret adapter accepts `env://VARIABLE_NAME` references. Secret values are used in memory and are never included in step outputs, logs, spans or persisted errors.

## Artifacts

Screenshot bytes flow through an `ArtifactStore` port. The default S3-compatible adapter writes to the configured MinIO bucket using tenant/run/attempt keys. PostgreSQL stores only the relative object key, byte size, MIME type and SHA-256 checksum. A filesystem adapter remains available for isolated development and tests with `ARTIFACT_STORE=filesystem`.

## API surface

`GET /organizations/:organizationId/projects/:projectId/runs/:runId/execution` returns the current run status and ordered attempts containing step results and artifact metadata. Tenant-scoped artifact content is streamed inline through `/runs/:runId/artifacts/:artifactId/content` without exposing object-storage credentials.

## Observability and safety

- Worker readiness reports database, queue, browser and artifact storage independently.
- Attempt and step spans carry correlation IDs and durations.
- Durable step records preserve status, timing and bounded error classifications.
- A fresh browser context isolates cookies and storage between dataset cases.
- Runtime navigation checks protect templated URLs from escaping registered origins.
- Artifact paths are generated from UUIDs and constrained beneath their configured root.

## Exit criteria

- Every version-1 workflow step executes through a browser-independent interpreter.
- Dataset rows produce isolated, durable attempts.
- Runs reach succeeded or failed with inspectable steps and outputs.
- Screenshot metadata and integrity hashes are persisted.
- Duplicate queue delivery cannot execute a terminal run again.
- Real PostgreSQL, Redis and Chromium smoke tests pass with repository-wide quality gates.
