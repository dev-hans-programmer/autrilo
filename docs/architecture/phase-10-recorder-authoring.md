# Phase 10 — Recorder draft authoring

## Outcome

R3 adds the deliberate boundary between transient browser capture and durable automation. A recorder session now owns an editable, revisioned draft. The API compiles that draft into the existing workflow schema and creates a normal workflow draft only when the user explicitly commits it.

```text
Recorded interactions
        │
        ▼
Revisioned recorder draft ── PUT /steps
  ├─ reorder / delete
  ├─ choose ranked locator
  ├─ edit input values
  └─ add text assertions
        │
        ▼
Recorder compiler
  ├─ validates frame/page support
  ├─ normalizes workflow step IDs
  └─ emits WorkflowDefinition v1
        │
        ▼
POST /commit ── ControlPlaneService.createWorkflow
        │
        ▼
Durable workflow draft + audit event
```

## Concurrency and commit behavior

Every automatic capture and manual draft update increments `stepRevision`. Updates and commits require `expectedRevision`; stale clients receive a conflict instead of overwriting newer capture. A session remembers its committed workflow ID, so retrying the same commit returns the previously created workflow rather than creating a duplicate.

Compilation requires the recorder to be paused or stopped. This freezes browser capture while the workflow snapshot is created. Editing a committed recorder draft clears its commit reference, making a later commit an explicit new workflow operation.

## Compiler boundaries

R3 compiles `goto`, `click`, `fill`, `selectOption`, and authored `assertText` steps. It fails with step-level issues for iframe or multi-tab actions because workflow execution is not frame/page-aware yet. Rejecting these drafts is intentional: the product must not claim a workflow is runnable when its execution model cannot reproduce the recording.

## Observability

`draft.updated` and `workflow.committed` use the existing sequenced recorder event stream. The workflow commit has a dedicated `recorder.workflow.commit` span, while workflow creation retains the control plane audit event. Metrics remain low-cardinality and captured values are never written to telemetry.

## Next boundary

R4 should add visual assertion picking directly from the controlled page, richer assertion types, compile previews, and frame/page-aware execution. Durable recorder-session persistence and remote browser streaming remain separate scaling slices.
