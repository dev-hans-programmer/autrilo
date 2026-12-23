# Phase 8 — Recorder foundation

## Outcome

Autrilo now has a second authoring surface, **Live Recorder**, backed by ephemeral, tenant-scoped Playwright browser sessions. The recorder does not introduce another workflow language. Future captured actions will compile into the same versioned workflow contract used by Workflow Studio and the execution worker.

## Boundaries

```text
Recorder Studio
  ├─ HTTP commands ────────────────┐
  └─ WebSocket lifecycle events ───┤
                                    ▼
                              Recorder API
                                    │
                                    ▼
                         RecorderSessionManager
                          ├─ browser/context lease
                          ├─ origin policy
                          ├─ session TTL/capacity
                          └─ lifecycle event buffer
                                    │
                                    ▼
                         Playwright Chromium window
```

Recorder sessions are deliberately ephemeral. Workflows remain the durable source of truth. A later commit operation will normalize captured events and create or update a normal workflow draft.

## Security model

- Every session is scoped to organization, project, and application identifiers.
- Start URLs and subsequent navigation must match the application version's registered origins.
- URLs containing credentials and non-HTTP protocols are rejected.
- Each session receives a fresh browser context and an enforced expiration time.
- Active session count is bounded by configuration.
- Mutating endpoints require the existing actor identity boundary.

## Observability

- API requests retain request IDs and HTTP spans.
- Session startup has a dedicated `recorder.session.start` span with tenant attributes.
- Lifecycle events are sequenced, timestamped, retained for session reconnect, and streamed over WebSocket.
- WebSocket failures are structured logs containing the recorder session ID.

## Current limitation

R1 uses a locally visible Chromium window. It proves session control and lifecycle behavior without coupling event capture to remote-browser streaming. The next slice adds DOM action instrumentation, semantic locator candidates, and normalized recorded steps.
