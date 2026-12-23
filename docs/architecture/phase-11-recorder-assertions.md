# Phase 11 — Visual assertions and context-aware replay

## Outcome

R4 closes the gap between capturing interactions and expressing checks. An active recording can arm an assertion picker in every page and frame. Hovering highlights the candidate element; clicking consumes the browser event and records an assertion without changing the application.

The draft inspector supports three assertion contracts:

- text contains or equals;
- element visible or hidden;
- form value contains or equals.

## Compile preview

`POST /recorder-sessions/:sessionId/preview` compiles an exact optimistic revision without creating a workflow. It returns the runnable workflow definition plus step, assertion, page, and frame counts. Compilation still requires a paused or stopped recorder so the preview cannot race with live capture.

## Page and frame replay

Compiled steps carry an optional execution context containing their recorded `pageId` and frame name/URL. The worker maps deterministic `page-N` aliases to Playwright context page order and resolves frames by stable name first, then URL. Existing workflows without context continue to execute against the initial page.

## Safety and observability

The picker suppresses the selected click, never captures password values, and reuses the ranked locator engine. Picker lifecycle events flow through the sequenced recorder stream. Start, cancel, preview, and commit operations have tenant-correlated spans; captured text and values remain excluded from telemetry.

## Next boundary

R5 should persist recorder drafts and events beyond the API process, introduce remote browser streaming, and move recorder capacity into a separately scalable browser-session service.
