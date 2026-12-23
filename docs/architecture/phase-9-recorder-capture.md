# Phase 9 — Recorder capture engine

## Outcome

R2 turns the Live Recorder from a browser lifecycle controller into an authoring capture engine. Trusted browser interactions are normalized into the same `goto`, `click`, `fill`, and `selectOption` vocabulary already understood by the workflow runtime.

```text
Page event
   │  trusted click / input / change
   ▼
Playwright init script
   ├─ element semantics + uniqueness measurements
   ├─ page/frame context
   └─ password redaction
   │  validated exposed binding
   ▼
RecorderSessionService
   ├─ input coalescing
   ├─ semantic locator ranking
   ├─ normalized recorded step
   └─ sequenced event buffer
   │  WebSocket + HTTP replay
   ▼
Live Recorder timeline
```

## Locator strategy

The capture engine creates several candidates instead of committing only the generated CSS path. Candidates are ranked in this order when available: explicit test ID, role plus accessible name, form label, stable ID, placeholder, visible text, custom test attributes, and structural CSS. Each candidate carries its source, uniqueness result, score, and rationale. The primary candidate is selected by score and exposed with a high, medium, or low confidence rating.

The element fingerprint is retained independently of the chosen locator so a later healing or locator-review phase has the original tag, role, accessible name, text, selected attributes, and CSS path.

## Capture behavior

- Input events are debounced and equivalent fill/select events are coalesced within 750 ms.
- Password and password-autocomplete values are changed to `{{secret.password}}`; their raw value is never sent through the Playwright binding.
- Paused sessions ignore browser interactions.
- Top-level navigation, including new tabs, retains a stable session-local page ID.
- Frame actions retain frame URL, name, page ID, and whether the action occurred in the main frame.
- Recorded steps are available through `GET /recorder-sessions/:sessionId/steps` and as `action.recorded` WebSocket events.

## Observability

Every emitted recorder event increments `autrilo.recorder.events`, partitioned only by event type, session state, action type, and locator confidence to control metric cardinality. Normalized steps also record `autrilo.recorder.capture.lag`. A structured debug event retains tenant/session correlation, page/frame context, locator source, and capture lag while deliberately excluding input values, element text, and full URLs.

## Deliberate boundary

Recorded steps remain ephemeral with their recorder session in R2. The next slice adds timeline editing, assertion authoring, and an explicit compile/commit operation that creates a durable workflow draft. Remote browser streaming is also outside this slice; R2 continues to use the visible local Chromium window established in R1.
