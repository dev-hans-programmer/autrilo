# Observability conventions

Observability is part of every feature's definition of done.

## Signals

- Structured logs are JSON and include `service`, `environment`, `severity`, timestamp and active trace identifiers.
- Traces and metrics are exported through OTLP/HTTP to the local collector.
- Product events will be stored durably when user-visible run state is added; diagnostic telemetry is not a substitute for product state.

## Correlation

HTTP responses return `x-request-id`. API spans include `flits.request.id`. Later phases will add `organization_id`, `project_id`, `run_id`, `attempt_id`, `job_id`, `step_id` and `artifact_id` where relevant.

## Safety

The logger redacts common credential, authorization and cookie fields. Secrets must be referenced rather than embedded in workflows, logs or trace attributes. High-cardinality identifiers belong in logs and traces, not metric labels.
