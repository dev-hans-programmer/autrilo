# ADR 0003: PostgreSQL repositories and transactional audit

- Status: Accepted
- Date: 2026-12-23

## Context

The control plane needs durable, tenant-safe state while remaining testable and independent of a particular HTTP or storage library. User-visible audit history must not disagree with the mutations it describes.

## Decision

Use PostgreSQL as the source of truth, Drizzle for typed schema and migrations, and `node-postgres` pooling underneath it. Domain services depend on a repository interface. The PostgreSQL adapter and an in-memory test adapter implement that interface.

Resource changes and their audit events commit in the same transaction. Tenant ancestry is repeated on owned tables and protected with composite foreign keys.

## Consequences

- Domain logic can be tested without infrastructure.
- Storage adapters can evolve without leaking query concepts into routes.
- Audit consistency has a clear atomic boundary.
- Schema evolution requires committed generated migrations.
- The in-memory adapter is not a substitute for migration and PostgreSQL smoke tests.
