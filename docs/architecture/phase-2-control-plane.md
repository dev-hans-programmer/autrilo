# Phase 2: Durable control-plane registry

## Scope

Phase 2 establishes the first durable product slice: organizations own projects, and projects own registered applications, immutable application versions and environments. The API can now be driven by a future UI without coupling transport, domain rules or PostgreSQL.

Browser execution, workflow authoring, queues and artifacts remain outside this phase.

## Architecture

```text
HTTP /api/v1
     │
     ▼
Express routes ── Zod transport contracts ── OpenAPI 3.1
     │
     ▼
ControlPlaneService
  IDs, normalization, domain rules, cursor semantics, audit events
     │
     ▼
ControlPlaneRepository
     ├── PostgreSQL + Drizzle (production)
     └── in-memory adapter (fast API tests)
```

The domain package has no Express or database dependency. Routes translate HTTP input into domain calls. Repositories own storage concerns and transaction boundaries.

## Data ownership

```text
Organization
└── Project
    ├── Application
    │   └── ApplicationVersion (published configuration, immutable by API contract)
    └── Environment (revisioned target configuration)
```

Every project-owned row carries both `organization_id` and `project_id`. Composite foreign keys make tenant-scope mismatches invalid in PostgreSQL rather than relying only on application code. Application versions and environments additionally carry `application_id`.

Environment secrets are references such as `vault://...`; raw secret values do not belong in product records.

## Mutation transaction

Each mutation creates its resource and audit event in one database transaction. A successful response therefore means both product state and the durable audit trail committed; a failed audit insert rolls back the resource insert.

The current `x-autrilo-actor-id` header is an explicit temporary identity seam. A later authentication phase will derive the actor from verified credentials without changing the domain or repository contracts.

## API surface

- `POST /api/v1/organizations`
- `POST /api/v1/organizations/:organizationId/projects`
- `POST /api/v1/organizations/:organizationId/projects/:projectId/applications`
- `GET /api/v1/organizations/:organizationId/projects/:projectId/applications`
- `GET /api/v1/organizations/:organizationId/projects/:projectId/applications/:applicationId`
- `POST /api/v1/organizations/:organizationId/projects/:projectId/applications/:applicationId/environments`
- `GET /api/v1/openapi.json`

List traversal uses an opaque cursor instead of offsets, so pagination remains stable as the registry grows.

## Observability

- Every response carries `x-request-id`; callers may supply one for end-to-end correlation.
- Audit records include `actorId` and `requestId` in durable state.
- Application registration creates the domain span `application.register` with organization, project, application and version attributes.
- PostgreSQL operations are captured by the existing Node auto-instrumentation.
- Readiness tests the database through the repository and returns HTTP 503 when unavailable.
- Errors have stable codes and request IDs; unhandled details and stack traces never enter API responses.

## Exit criteria

- Generated, repeatable PostgreSQL migrations define all Phase 2 records and tenant constraints.
- API validation, authentication seam, conflicts, tenant isolation, pagination and audit correlation are tested.
- The production API uses PostgreSQL while tests can replace storage without changing behavior.
- OpenAPI is produced from the runtime Zod contracts.
- Formatting, linting, strict type checking, coverage and production builds pass.
