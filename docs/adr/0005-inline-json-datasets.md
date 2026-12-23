# ADR 0005: Inline JSON datasets with immutable versions

- Status: Accepted
- Date: 2026-12-23

## Context

Runs need reproducible input data, while users need to author JSON manually now and through a UI later. Storing unbounded files in PostgreSQL would mix metadata and artifact concerns and make API requests unsafe.

## Decision

Introduce a versioned `@autrilo/dataset` contract for small inline JSON row sets. Enforce consistent top-level fields, bounded row count, payload size and nesting. Drafts use optimistic revisions; publication stores an immutable snapshot, canonical SHA-256 hash and summary metadata.

Keep inline definitions in PostgreSQL. Future CSV, Excel and large inputs will use import adapters and object storage while preserving the same dataset/version identity model.

## Consequences

- JSON files and the future grid UI share one validation contract.
- Run creation can pin a content hash and immutable dataset version.
- Large file ingestion is explicitly outside this API path.
- Secret values remain references owned by the execution-time secret provider.
