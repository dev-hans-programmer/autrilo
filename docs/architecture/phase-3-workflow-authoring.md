# Phase 3: Generic workflow authoring

## Scope

Phase 3 adds a storage- and runner-independent workflow language with validated drafts and immutable published versions. It makes workflow authoring available through the control-plane API while keeping browser execution out of the API process.

Queues, run snapshots, Playwright execution and artifacts remain in the next execution phases.

## Architecture

```text
UI / API client
      │ JSON workflow draft
      ▼
Zod transport validation
      │
      ▼
@autrilo/workflow ── structural schema + semantic validation
      │
      ▼
ControlPlaneService ── revision rules + audit intent
      │
      ▼
ControlPlaneRepository
      ├── PostgreSQL transaction + row lock
      └── in-memory test adapter
```

`@autrilo/workflow` is pure TypeScript and Zod. It does not depend on Express, PostgreSQL or Playwright, allowing the API, future UI editor and execution worker to share one definition contract.

## Version 1 workflow language

The first schema supports these browser-neutral steps:

- `goto`
- `click`
- `fill`
- `selectOption`
- `waitFor`
- `assertText`
- `extractText`
- `screenshot`

Locators prefer user-facing semantics (`role`, `label`, `placeholder`, `text`, `testId`) while retaining CSS as an escape hatch. Arbitrary JavaScript and XPath are intentionally excluded from the core language.

Values may reference runtime namespaces such as `{{data.email}}` and `{{secret.password}}`. The definition stores the reference, never the resolved secret.

## Draft and publication lifecycle

```text
Create draft (revision 1)
        │
        ├── update with expectedRevision ──> revision N+1
        │                                  └── stale revision => 409
        ▼
Publish with expectedRevision
        └── immutable WorkflowVersion(version, sourceRevision, definition)
```

PostgreSQL locks the workflow during publication, calculates the next version and writes the immutable snapshot, workflow pointer and audit event in one transaction. The publication pins the current application version so its trusted origins and adapter configuration cannot drift. Publishing an unchanged revision twice is rejected.

## Validation

Transport validation rejects unknown fields, unsupported step kinds and invalid shapes. Semantic validation additionally rejects duplicate step IDs, duplicate extraction outputs, unsafe navigation schemes and static absolute URLs outside the application version's trusted origins. Dynamic URLs are checked again after resolution by the future runner.

This layered design lets a future UI provide field-level feedback while preserving server-side authority.

## API surface

All endpoints are nested under an organization, project and application:

- `POST .../workflows`
- `GET .../workflows`
- `GET .../workflows/:workflowId`
- `PUT .../workflows/:workflowId/draft`
- `POST .../workflows/:workflowId/publish`
- `GET .../workflows/:workflowId/versions/:version`

The OpenAPI document remains available at `GET /api/v1/openapi.json`.

## Observability

- `workflow.validate` spans surround draft validation and persistence.
- `workflow.publish` spans identify tenant, application and workflow scope.
- Audit events persist actor, request ID, source revision and published version.
- Revision conflicts are stable `409 CONFLICT` responses with the current revision.
- PostgreSQL query and transaction timings remain available through auto-instrumentation.

## Exit criteria

- A generic JSON workflow can be created, edited and published without application-specific code.
- Published definitions are immutable and tenant-scoped.
- Concurrent/stale draft edits cannot overwrite newer revisions.
- Runtime and semantic validation return stable, actionable errors.
- Fresh PostgreSQL migrations and production repository behavior are smoke-tested.
- Formatting, linting, type checks, tests, coverage and builds pass.
