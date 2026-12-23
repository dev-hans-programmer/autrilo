# Observability conventions

Observability is part of every feature's definition of done.

## Signals

- Structured logs are JSON and include `service`, `environment`, `severity`, timestamp and active trace identifiers.
- Traces and metrics are exported through OTLP/HTTP to the local collector.
- Product events will be stored durably when user-visible run state is added; diagnostic telemetry is not a substitute for product state.

## Correlation

HTTP responses return `x-request-id`. API spans include `autrilo.request.id`. Application registration also records organization, project, application and version identifiers on its domain span. Mutation audit records persist the actor and request correlation ID.

Workflow authoring adds `workflow.validate` and `workflow.publish` spans. Publication audit events record both the source draft revision and generated immutable version, making a published definition traceable back to the request that created it.

Dataset authoring adds `dataset.validate` and `dataset.publish` spans. Published audit records also carry row count, byte size and a canonical content hash so input drift can be distinguished from execution failures.

Run orchestration adds a `run.trigger` API span and a `run.accept` worker span. They carry tenant, run, job and worker identifiers. Structured `run.outbox.*`, `run.accepted`, `run.job.failed` and `run.worker.error` events make the database-to-queue boundary diagnosable. Run IDs and job IDs remain in traces and logs, not metric labels.

Browser execution adds `run.attempt` and reconstructed `run.step` spans carrying run, attempt, case, step, worker and outcome fields. Attempt, step and artifact records retain timings, bounded failure details, output metadata and content checksums. Configurable per-step screenshots provide visual state correlation without changing the measured browser-action duration. Browser readiness is checked independently from PostgreSQL and Redis.

The control-plane UI generates an `x-request-id` for every API call and emits a bounded browser observation containing method, path, response status and duration. The latest observation and correlated failure ID are visible in the UI. Request IDs remain diagnostic dimensions rather than metric labels.

Later phases will add artifact-delivery traces, retention policies and richer browser performance measurements.

## Error and performance diagnosis

- Readiness checks exercise dependencies without mutating state and return a degraded status when unavailable.
- Stable API error codes separate expected validation, authentication, conflict and not-found outcomes from internal failures.
- HTTP and PostgreSQL auto-instrumentation provides request and query timings; domain spans describe important product operations.
- Metric labels must remain low-cardinality. Entity and request IDs belong in traces, logs and audit state.

## Safety

The logger redacts common credential, authorization and cookie fields. Secrets must be referenced rather than embedded in workflows, logs or trace attributes. High-cardinality identifiers belong in logs and traces, not metric labels.
