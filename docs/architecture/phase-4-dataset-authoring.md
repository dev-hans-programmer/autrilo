# Phase 4: Versioned dataset authoring

## Scope

Phase 4 adds reusable inline JSON datasets to the control plane. Dataset drafts can be created from JSON files or a future UI, revised safely and published as immutable versions for later run snapshots.

This phase deliberately handles small structured inputs. CSV, Excel, generated/API-backed datasets and large object-storage payloads require separate import adapters in later phases.

## Architecture

```text
JSON / future grid editor
          │
          ▼
Transport schema validation
          │
          ▼
@autrilo/dataset ── shape, limits, consistency and metadata
          │
          ▼
DatasetService ── revisions, canonical hash and audit intent
          │
          ▼
DatasetRepository
     ├── PostgreSQL transaction + row lock
     └── in-memory test adapter
```

The `@autrilo/dataset` package has no API, database or runner dependency. It can be shared with a future UI grid/editor and import preview.

## Definition format

```json
{
  "schemaVersion": 1,
  "rows": [
    { "query": "playwright tutorial", "locale": "en-IN" },
    { "query": "typescript tutorial", "locale": "en-US" }
  ]
}
```

Values may contain JSON strings, finite numbers, booleans, nulls, arrays and objects. Every row must expose the same top-level fields. Drafts may be empty; published versions must contain at least one row.

Inline definitions are capped at 10,000 rows, 1 MB encoded JSON and ten nested value levels. These are product guardrails, not PostgreSQL limits.

## Publication integrity

Publication locks the dataset row, verifies the expected draft revision and creates an immutable version containing:

- sequential dataset version;
- source draft revision;
- canonical SHA-256 content hash;
- row count and encoded byte size;
- publishing actor and timestamp;
- complete validated definition.

The dataset pointer, immutable version and audit event commit in one transaction. Re-publishing an unchanged revision is rejected.

Secrets must not be stored in dataset values. Workflows reference secret namespaces such as `{{secret.password}}`; resolution belongs to the execution plane.

## API surface

All endpoints are scoped by organization and project:

- `POST .../datasets`
- `GET .../datasets`
- `GET .../datasets/:datasetId`
- `PUT .../datasets/:datasetId/draft`
- `POST .../datasets/:datasetId/publish`
- `GET .../datasets/:datasetId/versions/:version`

## Observability

- `dataset.validate` spans cover draft validation and persistence.
- `dataset.publish` spans identify organization, project and dataset.
- Audit records contain request ID, source revision, published version, row count, byte size and content hash.
- Revision conflicts return stable `409 CONFLICT` responses with the current revision.
- Database timings remain visible through PostgreSQL auto-instrumentation.

## Exit criteria

- JSON datasets can be created, revised, listed and published through versioned APIs.
- Published data is immutable, hash-addressable and tenant-scoped.
- Empty, inconsistent, oversized and deeply nested publications are rejected.
- Stale edits cannot overwrite newer drafts.
- Fresh migrations and the production repository pass PostgreSQL smoke tests.
- Repository-wide formatting, linting, typing, tests, coverage and builds pass.
