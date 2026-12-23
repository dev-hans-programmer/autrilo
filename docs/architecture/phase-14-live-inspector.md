# Phase 14 — Live element inspector

## Outcome

R6.4 makes the embedded viewport an authoring surface rather than a passive stream. Back, forward, and reload commands execute in the isolated Playwright page. Inspect mode highlights the element under the streamed pointer and shows its accessible identity, frame context, locator confidence, and selected semantic locator in Recorder Studio.

## One locator model

The page bridge emits the same bounded element snapshot used by recorded clicks. The recorder service runs that snapshot through the existing locator-ranking engine before publishing an ephemeral `element` message. Inspection and workflow compilation therefore cannot disagree because of separate selector logic.

Inspector observations are not recorded steps, do not increment the draft revision, and are not persisted. A subsequent click continues through the normal action capture pipeline.

## Browser commands

The live input contract now includes explicit `back`, `forward`, and `reload` commands. Commands remain schema validated, rate limited, and ordered with pointer and keyboard input. Resulting main-frame navigation is captured through the existing navigation listener and origin policy.

## Security and performance

Inspect mode is opt-in. DOM snapshots remain bounded by the existing field limits and exclude input values. Hover emission is deduplicated by element and delayed briefly to avoid expensive locator analysis during every pointer movement. Disconnecting the final live client disables the injected inspector and releases its CDP screencast.

## Next boundary

The next authoring slice should add reconnect recovery and viewport/device controls, followed by extraction of Playwright ownership into a separately scalable browser-session service with WebRTC transport.
