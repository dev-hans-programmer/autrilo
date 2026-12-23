# Phase 7: UI-driven control plane

## Scope

Phase 7 turns the backend and execution engine into a usable product slice. A user can discover or create a tenant workspace, register an application and environment, author and publish workflow and dataset JSON, trigger a browser run, and inspect its live execution evidence without manually calling the API.

Authentication, visual step builders, draft editing, artifact downloads, conditional steps, scheduling, cancellation and worker retry leases remain later phases.

## Architecture

```text
React control plane
    │
    ├── typed API client ── request ID + duration observation
    │
    ▼
Express routes ── shared contracts ── domain services
    │                                      │
    ▼                                      ▼
PostgreSQL discovery pages          immutable run snapshots
                                           │
                                           ▼
                                     BullMQ + Playwright
```

The browser depends on transport contracts, not domain or persistence packages. Server validation remains authoritative: JSON editors provide flexible authoring while the workflow and dataset schemas reject invalid definitions at the API boundary.

## Discovery APIs

The UI requires durable scope discovery after a refresh. Phase 7 adds cursor-paginated reads for:

- `GET /organizations`
- `GET /organizations/:organizationId/projects`
- `GET /organizations/:organizationId/projects/:projectId/applications/:applicationId/environments`

They use the same stable creation-time and UUID cursor ordering as existing application, workflow, dataset and run lists. Tenant scope is enforced in both in-memory and PostgreSQL adapters.

## UI behavior

The control plane is organized into three focused surfaces:

1. **Workspace** creates and selects organizations, projects, applications and environments.
2. **Author** edits generic workflow and dataset JSON, then publishes immutable versions.
3. **Runs** selects published inputs, triggers an idempotent run, polls its execution state and renders attempts, outputs, step timings, errors and screenshot metadata.

The active organization, project, application and temporary actor are stored locally so refreshes restore context. No secret value is stored in the browser; environment forms accept references only.

## Observability

Every UI request sends a generated `x-request-id`. The API preserves that ID in structured logs and traces. The client emits a bounded observation containing method, path, response status, duration and request ID, and shows the latest observation in the diagnostics footer. API failures display their stable error code and correlated request ID.

The run console polls only the selected non-terminal run. Durable attempt and step records remain the source of truth, so refreshing the page does not lose execution evidence.

## Exit criteria

- Existing organizations, projects and environments can be rediscovered after refresh.
- A new application, environment, workflow and dataset can be created from the UI.
- Workflow and dataset drafts can be published from the UI.
- A published workflow can be triggered and monitored without direct API calls.
- Step durations, outputs, errors and artifact metadata are visible per attempt.
- Client requests expose correlation IDs and latency observations.
- Repository-wide lint, type checking, tests and builds pass.
