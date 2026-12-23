import type { DatasetDefinition, JsonValue } from "@flits/contracts";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "../../components/Icon.js";
import { StatusBadge } from "../../components/StatusBadge.js";
import { Button, EmptyState, PageHeader } from "../../components/Ui.js";
import { parseJson, slugify } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";

const emptyDefinition: DatasetDefinition = {
  schemaVersion: 1,
  rows: [{ query: "Playwright tutorial", expected: "Playwright" }],
};

export function DatasetsPage() {
  const workspace = useWorkspace();
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("Untitled dataset");
  const [slug, setSlug] = useState("untitled-dataset");
  const [json, setJson] = useState(JSON.stringify(emptyDefinition, null, 2));
  const [tab, setTab] = useState<"table" | "json">("table");
  const selected = workspace.datasets.find((item) => item.id === selectedId);
  const parsed = useMemo(() => {
    try {
      return parseJson<DatasetDefinition>(json, "Dataset");
    } catch {
      return null;
    }
  }, [json]);
  const columns = useMemo(
    () => Array.from(new Set(parsed?.rows.flatMap((row) => Object.keys(row)) ?? [])),
    [parsed],
  );

  useEffect(() => {
    if (creating) return;
    const current =
      workspace.datasets.find((item) => item.id === selectedId) ?? workspace.datasets[0];
    if (!current) return;
    setSelectedId(current.id);
    setName(current.name);
    setSlug(current.slug);
    setJson(JSON.stringify(current.draftDefinition, null, 2));
  }, [creating, selectedId, workspace.datasets]);

  function createNew() {
    setCreating(true);
    setSelectedId("");
    setName("Untitled dataset");
    setSlug("untitled-dataset");
    setJson(JSON.stringify(emptyDefinition, null, 2));
  }
  async function save() {
    const definition = parseJson<DatasetDefinition>(json, "Dataset definition");
    const saved = await workspace.saveDataset({ name, slug, definition }, selected);
    if (saved) {
      setCreating(false);
      setSelectedId(saved.id);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Test data"
        title="Datasets"
        description="Create reusable, versioned input rows and bind them to workflow executions."
        actions={
          <>
            <Button icon="plus" onClick={createNew}>
              New dataset
            </Button>
            <Button
              disabled={!selected || Boolean(workspace.busy)}
              onClick={() => selected && workspace.publishDataset(selected)}
            >
              Publish
            </Button>
            <Button
              icon="check"
              tone="primary"
              disabled={!workspace.projectId || Boolean(workspace.busy)}
              onClick={save}
            >
              Save draft
            </Button>
          </>
        }
      />
      <div className="dataset-layout">
        <aside className="surface dataset-list">
          <header className="surface-header">
            <div>
              <h2>Data sources</h2>
              <p>{workspace.datasets.length} datasets</p>
            </div>
          </header>
          {workspace.datasets.length === 0 ? (
            <EmptyState
              icon="data"
              title="No saved datasets"
              description="Create a draft to reuse data across runs."
            />
          ) : (
            workspace.datasets.map((dataset) => (
              <button
                className={selectedId === dataset.id ? "dataset-row is-active" : "dataset-row"}
                key={dataset.id}
                onClick={() => {
                  setCreating(false);
                  setSelectedId(dataset.id);
                }}
                type="button"
              >
                <span>
                  <Icon name="data" size={17} />
                </span>
                <div>
                  <strong>{dataset.name}</strong>
                  <small>{dataset.draftDefinition.rows.length} rows</small>
                </div>
                {dataset.currentVersion && <em>v{dataset.currentVersion}</em>}
              </button>
            ))
          )}
        </aside>
        <section className="surface dataset-editor">
          <header className="dataset-toolbar">
            <div className="workflow-identity">
              <input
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
                className={tab === "table" ? "is-active" : ""}
                onClick={() => setTab("table")}
                type="button"
              >
                Table preview
              </button>
              <button
                className={tab === "json" ? "is-active" : ""}
                onClick={() => setTab("json")}
                type="button"
              >
                JSON editor
              </button>
            </div>
          </header>
          {tab === "json" ? (
            <div className="code-editor code-editor--dataset">
              <header>
                <span>dataset.json</span>
                <small>{parsed ? `${parsed.rows.length} valid rows` : "Invalid JSON"}</small>
              </header>
              <textarea
                spellCheck={false}
                value={json}
                onChange={(event) => setJson(event.target.value)}
              />
            </div>
          ) : (
            <div className="data-preview">
              {parsed ? (
                <>
                  <div className="preview-summary">
                    <span>
                      <strong>{parsed.rows.length}</strong> rows
                    </span>
                    <span>
                      <strong>{columns.length}</strong> columns
                    </span>
                    <span>
                      Variables use <code>{"{{data.column}}"}</code>
                    </span>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>#</th>
                          {columns.map((column) => (
                            <th key={column}>{column}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {parsed.rows.map((row, index) => (
                          <tr key={index}>
                            <td>{index + 1}</td>
                            {columns.map((column) => (
                              <td key={column}>
                                <Cell value={row[column]} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <EmptyState
                  icon="x"
                  title="Dataset is not valid JSON"
                  description="Switch to JSON editor and correct the syntax to preview the rows."
                />
              )}
            </div>
          )}
          <footer className="editor-status">
            <span>
              <i className={parsed ? "is-valid" : ""} />
              {parsed ? "Definition is valid JSON" : "Definition has syntax errors"}
            </span>
            <span>Schema version 1</span>
          </footer>
        </section>
      </div>
    </>
  );
}

function Cell({ value }: { value: JsonValue | undefined }) {
  if (value === undefined) return <span className="null-value">—</span>;
  if (typeof value === "object") return <code>{JSON.stringify(value)}</code>;
  return <>{String(value)}</>;
}
