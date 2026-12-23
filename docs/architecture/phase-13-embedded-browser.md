# Phase 13 — Embedded recorder browser

## Outcome

R6 begins by moving browser interaction into Recorder Studio. Chromium runs headlessly in an isolated Playwright context and publishes its viewport through a tenant-scoped WebSocket. The UI renders that stream as an interactive browser canvas; mouse, wheel, keyboard, and paste input is sent back through the same connection.

The recorder's existing semantic bridge observes the resulting trusted browser events. Captured actions therefore continue through locator ranking, revisioned draft editing, workflow preview, and workflow creation without introducing a second recording model.

## Transport boundary

The live channel is separate from the durable recorder event channel:

- `/events` carries replayable lifecycle and captured-step events.
- `/live` carries ephemeral viewport frames and browser input.

Frames are JPEG CDP screencast messages. Slow clients apply bounded backpressure: frames are dropped when the socket buffer exceeds two MiB, while lifecycle events remain unaffected. Input is schema validated, capped at 240 messages per second, and dispatched through an ordered per-connection queue.

## Security and isolation

The product does not iframe the target application, so target CSP and `X-Frame-Options` do not weaken or break the integration. Every connection resolves the recorder through organization, project, and application scope before upgrading. Navigation retains the registered-origin policy, binary client messages are rejected, payload size is bounded, and captured values are excluded from transport logs.

Recorder Chromium is headless by default. Live frames are ephemeral and are not added to recorder persistence or artifact storage.

## Observability

Structured connection logs record session correlation, frames sent, frames dropped, and input count. Connection, transport, and input failures have distinct event names without logging keyboard or field values.

## Next boundary

The current local provider keeps Playwright ownership in the API process. The next scaling slice extracts that provider behind a browser-session service while retaining the same recorder and WebSocket contracts. The authoring slice will add element-hover metadata, richer browser controls, reconnect recovery, and production WebRTC transport.
