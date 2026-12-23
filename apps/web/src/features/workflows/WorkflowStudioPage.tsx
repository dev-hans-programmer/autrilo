import type { Locator, WorkflowDefinition, WorkflowStep } from "@autrilo/contracts";
import { useEffect, useState } from "react";

import { Icon } from "../../components/Icon.js";
import { Button, EmptyState, Field, Modal, PageHeader } from "../../components/Ui.js";
import { StatusBadge } from "../../components/StatusBadge.js";
import { parseJson, slugify } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";
import {
  createStep,
  duplicateStep,
  locatorTypes,
  moveStep,
  removeStep,
  replaceStep,
  stepHasLocator,
  stepLabels,
  stepSummary,
  stepTypes,
} from "./workflow-model.js";

const initialDefinition: WorkflowDefinition = { schemaVersion: 1, steps: [createStep("goto", 0)] };

export function WorkflowStudioPage() {
  const workspace = useWorkspace();
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const [selectedStep, setSelectedStep] = useState(0);
  const [name, setName] = useState("Untitled workflow");
  const [slug, setSlug] = useState("untitled-workflow");
  const [definition, setDefinition] = useState<WorkflowDefinition>(initialDefinition);
  const [raw, setRaw] = useState(JSON.stringify(initialDefinition, null, 2));
  const [mode, setMode] = useState<"visual" | "json">("visual");
  const [addOpen, setAddOpen] = useState(false);
  const selected = workspace.workflows.find((item) => item.id === selectedId);
  const step = definition.steps[selectedStep];

  useEffect(() => {
    if (creating) return;
    const current =
      workspace.workflows.find((item) => item.id === selectedId) ?? workspace.workflows[0];
    if (!current) return;
    setSelectedId(current.id);
    setName(current.name);
    setSlug(current.slug);
    setDefinition(current.draftDefinition);
    setRaw(JSON.stringify(current.draftDefinition, null, 2));
    setSelectedStep(0);
  }, [creating, selectedId, workspace.workflows]);

  function newWorkflow() {
    setCreating(true);
    setSelectedId("");
    setName("Untitled workflow");
    setSlug("untitled-workflow");
    setDefinition(initialDefinition);
    setRaw(JSON.stringify(initialDefinition, null, 2));
    setSelectedStep(0);
  }

  async function save() {
    const nextDefinition =
      mode === "json" ? parseJson<WorkflowDefinition>(raw, "Workflow definition") : definition;
    const saved = await workspace.saveWorkflow(
      { name, slug, definition: nextDefinition },
      selected,
    );
    if (saved) {
      setCreating(false);
      setSelectedId(saved.id);
      setDefinition(saved.draftDefinition);
      setRaw(JSON.stringify(saved.draftDefinition, null, 2));
    }
  }

  function updateStep(next: WorkflowStep) {
    setDefinition((current) => replaceStep(current, selectedStep, next));
  }

  function addStep(type: WorkflowStep["type"]) {
    setDefinition((current) => ({
      ...current,
      steps: [...current.steps, createStep(type, current.steps.length)],
    }));
    setSelectedStep(definition.steps.length);
    setAddOpen(false);
  }

  return (
    <div className="studio-page">
      <PageHeader
        eyebrow="Automation authoring"
        title="Workflow studio"
        description="Build versioned browser workflows from strongly typed, reusable steps."
        actions={
          <>
            <Button icon="plus" onClick={newWorkflow}>
              New workflow
            </Button>
            <Button
              disabled={!selected || Boolean(workspace.busy)}
              onClick={() => selected && workspace.publishWorkflow(selected)}
            >
              Publish
            </Button>
            <Button
              icon="check"
              tone="primary"
              disabled={!workspace.applicationId || Boolean(workspace.busy)}
              onClick={save}
            >
              Save draft
            </Button>
          </>
        }
      />
      {!workspace.applicationId ? (
        <section className="surface">
          <EmptyState
            icon="apps"
            title="Select an application"
            description="Workflows belong to an application and inherit its navigation boundary."
          />
        </section>
      ) : (
        <div className="studio-shell">
          <aside className="studio-library">
            <header>
              <div>
                <span>WORKFLOWS</span>
                <strong>{workspace.workflows.length}</strong>
              </div>
              <button className="icon-button" onClick={newWorkflow} type="button">
                <Icon name="plus" />
              </button>
            </header>
            <div className="library-search">
              <Icon name="search" size={15} />
              <input placeholder="Filter workflows" />
            </div>
            <div className="library-items">
              {workspace.workflows.map((workflow) => (
                <button
                  className={selectedId === workflow.id ? "library-item is-active" : "library-item"}
                  key={workflow.id}
                  onClick={() => {
                    setCreating(false);
                    setSelectedId(workflow.id);
                  }}
                  type="button"
                >
                  <span>
                    <Icon name="workflow" size={16} />
                  </span>
                  <div>
                    <strong>{workflow.name}</strong>
                    <small>
                      {workflow.draftDefinition.steps.length} steps ·{" "}
                      {workflow.currentVersion ? `v${workflow.currentVersion}` : "Draft"}
                    </small>
                  </div>
                </button>
              ))}
            </div>
          </aside>
          <section className="studio-editor">
            <header className="editor-toolbar">
              <div className="workflow-identity">
                <input
                  aria-label="Workflow name"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (!selected) setSlug(slugify(event.target.value));
                  }}
                />
                <span>
                  {selected ? (
                    <>
                      <StatusBadge status={selected.currentVersion ? "published" : "draft"} />{" "}
                      revision {selected.draftRevision}
                    </>
                  ) : (
                    "New draft"
                  )}
                </span>
              </div>
              <div className="view-toggle">
                <button
                  className={mode === "visual" ? "is-active" : ""}
                  onClick={() => {
                    if (mode === "json") {
                      const parsed = parseJson<WorkflowDefinition>(raw, "Workflow definition");
                      setDefinition(parsed);
                    }
                    setMode("visual");
                  }}
                  type="button"
                >
                  Visual
                </button>
                <button
                  className={mode === "json" ? "is-active" : ""}
                  onClick={() => {
                    setRaw(JSON.stringify(definition, null, 2));
                    setMode("json");
                  }}
                  type="button"
                >
                  JSON
                </button>
              </div>
            </header>
            {mode === "json" ? (
              <div className="code-editor">
                <header>
                  <span>workflow.json</span>
                  <small>Schema v1</small>
                </header>
                <textarea
                  spellCheck={false}
                  value={raw}
                  onChange={(event) => setRaw(event.target.value)}
                />
              </div>
            ) : (
              <div className="visual-builder">
                <div className="step-canvas">
                  <div className="canvas-context">
                    <span>
                      <Icon name="workflow" size={14} />
                      Main flow
                    </span>
                    <small>{definition.steps.length} steps</small>
                  </div>
                  {definition.steps.map((item, index) => (
                    <div className="step-node-wrap" key={`${item.id}-${index}`}>
                      {index > 0 && <span className="step-connector" />}
                      <article
                        className={selectedStep === index ? "step-node is-selected" : "step-node"}
                        onClick={() => setSelectedStep(index)}
                      >
                        <span className={`step-node__icon step-node__icon--${item.type}`}>
                          <StepIcon type={item.type} />
                        </span>
                        <div className="step-node__body">
                          <span>STEP {index + 1}</span>
                          <strong>{stepLabels[item.type]}</strong>
                          <small>{stepSummary(item)}</small>
                        </div>
                        <div className="step-node__actions">
                          <button
                            aria-label="Move up"
                            disabled={index === 0}
                            onClick={(event) => {
                              event.stopPropagation();
                              setDefinition((current) => moveStep(current, index, index - 1));
                              setSelectedStep(index - 1);
                            }}
                            type="button"
                          >
                            <Icon name="arrowUp" size={14} />
                          </button>
                          <button
                            aria-label="Move down"
                            disabled={index === definition.steps.length - 1}
                            onClick={(event) => {
                              event.stopPropagation();
                              setDefinition((current) => moveStep(current, index, index + 1));
                              setSelectedStep(index + 1);
                            }}
                            type="button"
                          >
                            <Icon name="arrowDown" size={14} />
                          </button>
                          <button
                            aria-label="Duplicate"
                            onClick={(event) => {
                              event.stopPropagation();
                              setDefinition((current) => duplicateStep(current, index));
                            }}
                            type="button"
                          >
                            <Icon name="copy" size={14} />
                          </button>
                          <button
                            aria-label="Delete"
                            disabled={definition.steps.length === 1}
                            onClick={(event) => {
                              event.stopPropagation();
                              setDefinition((current) => removeStep(current, index));
                              setSelectedStep(Math.max(0, index - 1));
                            }}
                            type="button"
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </div>
                      </article>
                    </div>
                  ))}
                  <button
                    className="add-step-button"
                    onClick={() => setAddOpen(true)}
                    type="button"
                  >
                    <Icon name="plus" size={16} />
                    Add step
                  </button>
                </div>
                <aside className="step-inspector">
                  {step && <StepInspector step={step} onChange={updateStep} />}
                </aside>
              </div>
            )}
          </section>
        </div>
      )}
      {addOpen && (
        <Modal
          title="Add a workflow step"
          description="Choose an operation supported by the current execution engine."
          onClose={() => setAddOpen(false)}
        >
          <div className="step-palette">
            {stepTypes.map((type) => (
              <button key={type} onClick={() => addStep(type)} type="button">
                <span>
                  <StepIcon type={type} />
                </span>
                <div>
                  <strong>{stepLabels[type]}</strong>
                  <small>{stepDescription[type]}</small>
                </div>
                <Icon name="chevron" size={15} />
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function StepInspector({
  step,
  onChange,
}: {
  step: WorkflowStep;
  onChange: (step: WorkflowStep) => void;
}) {
  const change = (field: string, value: unknown) =>
    onChange({ ...step, [field]: value } as WorkflowStep);
  return (
    <>
      <header>
        <div>
          <span>STEP CONFIGURATION</span>
          <h3>{stepLabels[step.type]}</h3>
        </div>
        <Icon name="settings" />
      </header>
      <div className="inspector-form">
        <Field label="Step ID" hint="Stable identifier used in reports">
          <input value={step.id} onChange={(event) => change("id", slugify(event.target.value))} />
        </Field>
        {step.type === "goto" && (
          <>
            <Field label="URL or path">
              <input
                value={step.url}
                onChange={(event) => onChange({ ...step, url: event.target.value })}
              />
            </Field>
            <Field label="Wait until">
              <select
                value={step.waitUntil ?? "domcontentloaded"}
                onChange={(event) =>
                  onChange({
                    ...step,
                    waitUntil: event.target.value as
                      "commit" | "domcontentloaded" | "load" | "networkidle",
                  })
                }
              >
                <option value="commit">Commit</option>
                <option value="domcontentloaded">DOM content loaded</option>
                <option value="load">Page loaded</option>
                <option value="networkidle">Network idle</option>
              </select>
            </Field>
          </>
        )}
        {stepHasLocator(step) && (
          <LocatorEditor
            locator={step.locator}
            onChange={(locator) => onChange({ ...step, locator } as WorkflowStep)}
          />
        )}
        {step.type === "dragAndDrop" && (
          <>
            <LocatorEditor
              locator={step.source}
              onChange={(source) => onChange({ ...step, source })}
            />
            <LocatorEditor
              locator={step.target}
              onChange={(target) => onChange({ ...step, target })}
            />
          </>
        )}
        {(step.type === "fill" || step.type === "selectOption") && (
          <Field
            label="Value"
            hint="Use {{data.field}}, {{env.name}} or {{secret.password}} bindings"
          >
            <input
              value={step.value}
              onChange={(event) => onChange({ ...step, value: event.target.value })}
            />
          </Field>
        )}
        {step.type === "press" && (
          <Field label="Key or shortcut" hint="Examples: Enter, Control+A, Meta+Shift+P">
            <input
              value={step.key}
              onChange={(event) => onChange({ ...step, key: event.target.value })}
            />
          </Field>
        )}
        {step.type === "scroll" && (
          <>
            <Field label="Horizontal pixels">
              <input
                type="number"
                value={step.deltaX}
                onChange={(event) => onChange({ ...step, deltaX: Number(event.target.value) })}
              />
            </Field>
            <Field label="Vertical pixels">
              <input
                type="number"
                value={step.deltaY}
                onChange={(event) => onChange({ ...step, deltaY: Number(event.target.value) })}
              />
            </Field>
          </>
        )}
        {step.type === "uploadFile" && (
          <Field label="Files" hint="One path or {{data.filePath}} binding per line">
            <textarea
              value={step.files.join("\n")}
              onChange={(event) =>
                onChange({ ...step, files: event.target.value.split("\n").filter(Boolean) })
              }
            />
          </Field>
        )}
        {step.type === "download" && (
          <Field label="Save filename as output">
            <input
              value={step.saveAs}
              onChange={(event) => onChange({ ...step, saveAs: event.target.value })}
            />
          </Field>
        )}
        {step.type === "waitForTimeout" && (
          <Field label="Duration (ms)">
            <input
              min={1}
              max={120000}
              type="number"
              value={step.durationMs}
              onChange={(event) => onChange({ ...step, durationMs: Number(event.target.value) })}
            />
          </Field>
        )}
        {step.type === "waitForLoadState" && (
          <Field label="Page state">
            <select
              value={step.state}
              onChange={(event) =>
                onChange({ ...step, state: event.target.value as typeof step.state })
              }
            >
              <option value="domcontentloaded">DOM content loaded</option>
              <option value="load">Page loaded</option>
              <option value="networkidle">Network idle</option>
            </select>
          </Field>
        )}
        {step.type === "waitForUrl" && (
          <Field label="URL or glob">
            <input
              value={step.url}
              onChange={(event) => onChange({ ...step, url: event.target.value })}
            />
          </Field>
        )}
        {step.type === "waitFor" && (
          <Field label="State">
            <select
              value={step.state}
              onChange={(event) =>
                onChange({ ...step, state: event.target.value as typeof step.state })
              }
            >
              <option value="visible">Visible</option>
              <option value="hidden">Hidden</option>
              <option value="attached">Attached</option>
              <option value="detached">Detached</option>
            </select>
          </Field>
        )}
        {step.type === "assertText" && (
          <>
            <Field label="Expected text">
              <input
                value={step.expected}
                onChange={(event) => onChange({ ...step, expected: event.target.value })}
              />
            </Field>
            <Field label="Match">
              <select
                value={step.match ?? "contains"}
                onChange={(event) =>
                  onChange({ ...step, match: event.target.value as "contains" | "equals" })
                }
              >
                <option value="contains">Contains</option>
                <option value="equals">Equals exactly</option>
              </select>
            </Field>
          </>
        )}
        {step.type === "assertVisible" && (
          <Field label="Expected state">
            <select
              value={step.state}
              onChange={(event) =>
                onChange({ ...step, state: event.target.value as "visible" | "hidden" })
              }
            >
              <option value="visible">Visible</option>
              <option value="hidden">Hidden</option>
            </select>
          </Field>
        )}
        {step.type === "assertValue" && (
          <>
            <Field label="Expected value">
              <input
                value={step.expected}
                onChange={(event) => onChange({ ...step, expected: event.target.value })}
              />
            </Field>
            <Field label="Match">
              <select
                value={step.match ?? "contains"}
                onChange={(event) =>
                  onChange({ ...step, match: event.target.value as "contains" | "equals" })
                }
              >
                <option value="contains">Contains</option>
                <option value="equals">Equals</option>
              </select>
            </Field>
          </>
        )}
        {step.type === "extractText" && (
          <Field label="Save output as">
            <input
              value={step.saveAs}
              onChange={(event) => onChange({ ...step, saveAs: event.target.value })}
            />
          </Field>
        )}
        {step.type === "screenshot" && (
          <>
            <Field label="Evidence name">
              <input
                value={step.name}
                onChange={(event) => onChange({ ...step, name: event.target.value })}
              />
            </Field>
            <label className="switch-field">
              <input
                checked={step.fullPage ?? false}
                type="checkbox"
                onChange={(event) => onChange({ ...step, fullPage: event.target.checked })}
              />
              <span />
              <div>
                <strong>Full page capture</strong>
                <small>Include content outside the viewport</small>
              </div>
            </label>
          </>
        )}
        {"timeoutMs" in step && (
          <Field label="Timeout (ms)" hint="100–120,000 milliseconds">
            <input
              min={100}
              max={120000}
              type="number"
              value={step.timeoutMs ?? 30000}
              onChange={(event) => change("timeoutMs", Number(event.target.value))}
            />
          </Field>
        )}
      </div>
    </>
  );
}

function LocatorEditor({
  locator,
  onChange,
}: {
  locator: Locator;
  onChange: (locator: Locator) => void;
}) {
  const setType = (by: Locator["by"]) =>
    onChange(by === "role" ? { by, role: "button" } : { by, value: "" });
  return (
    <div className="locator-group">
      <div className="group-label">
        <span>Element locator</span>
        <small>Prefer user-facing locators</small>
      </div>
      <Field label="Strategy">
        <select
          value={locator.by}
          onChange={(event) => setType(event.target.value as Locator["by"])}
        >
          {locatorTypes.map((type) => (
            <option key={type} value={type}>
              {type === "testId" ? "Test ID" : type[0]?.toUpperCase() + type.slice(1)}
            </option>
          ))}
        </select>
      </Field>
      {locator.by === "role" ? (
        <>
          <Field label="ARIA role">
            <input
              value={locator.role}
              onChange={(event) => onChange({ ...locator, role: event.target.value })}
            />
          </Field>
          <Field label="Accessible name">
            <input
              value={locator.name ?? ""}
              onChange={(event) => onChange({ ...locator, name: event.target.value || undefined })}
            />
          </Field>
          <label className="checkbox-row">
            <input
              checked={locator.exact ?? false}
              type="checkbox"
              onChange={(event) => onChange({ ...locator, exact: event.target.checked })}
            />
            Exact name match
          </label>
        </>
      ) : (
        <Field label={locator.by === "css" ? "CSS selector" : "Locator value"}>
          <input
            value={locator.value}
            onChange={(event) => onChange({ ...locator, value: event.target.value })}
          />
        </Field>
      )}
    </div>
  );
}

function StepIcon({ type }: { type: WorkflowStep["type"] }) {
  const icons = {
    goto: "↗",
    click: "⌖",
    fill: "T",
    selectOption: "≡",
    waitFor: "◷",
    assertText: "✓",
    assertVisible: "◉",
    assertValue: "=",
    extractText: "{}",
    screenshot: "▣",
    hover: "⌁",
    press: "⌨",
    dragAndDrop: "⇄",
    scroll: "↕",
    uploadFile: "⇧",
    download: "⇩",
    waitForTimeout: "◷",
    waitForLoadState: "◉",
    waitForUrl: "↗",
  };
  return <>{icons[type]}</>;
}

const stepDescription: Record<WorkflowStep["type"], string> = {
  goto: "Open a relative path or absolute URL",
  click: "Click a matching element",
  fill: "Enter text into a form control",
  selectOption: "Choose a value from a select",
  waitFor: "Wait for an element state",
  assertText: "Validate visible or attached text",
  assertVisible: "Validate that an element is visible or hidden",
  assertValue: "Validate the current value of a form control",
  extractText: "Store text as an output",
  screenshot: "Capture visual evidence",
  hover: "Move the pointer over an element",
  press: "Send a key or keyboard shortcut",
  dragAndDrop: "Drag one element onto another",
  scroll: "Scroll the page or an element",
  uploadFile: "Set one or more files on an upload input",
  download: "Click and retain a downloaded file as evidence",
  waitForTimeout: "Pause for an explicit duration",
  waitForLoadState: "Synchronize with page loading",
  waitForUrl: "Wait until the current URL matches",
};
