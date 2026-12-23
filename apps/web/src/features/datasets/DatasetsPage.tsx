import type { DatasetDefinition, JsonValue } from "@autrilo/contracts";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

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
  const importRef = useRef<HTMLInputElement>(null);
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

  function setDefinition(definition: DatasetDefinition) {
    setJson(JSON.stringify(definition, null, 2));
  }

  async function importDataset(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const content = await file.text();
    const definition = file.name.toLowerCase().endsWith(".csv")
      ? { schemaVersion: 1 as const, rows: parseCsv(content) }
      : parseImportedJson(content);
    setDefinition(definition);
    if (creating || !selected) {
      const base = file.name.replace(/\.(csv|json)$/i, "");
      setName(base || "Imported dataset");
      setSlug(slugify(base || "Imported dataset"));
    }
    setTab("table");
  }

  function updateCell(rowIndex: number, column: string, value: string) {
    if (!parsed) return;
    const rows = parsed.rows.map((row, index) =>
      index === rowIndex ? { ...row, [column]: parseCellValue(value) } : row,
    );
    setDefinition({ ...parsed, rows });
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
            <Button onClick={() => importRef.current?.click()}>Import CSV / JSON</Button>
            <input
              ref={importRef}
              accept=".csv,.json,application/json,text/csv"
              hidden
              type="file"
              onChange={importDataset}
            />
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
                    <button
                      type="button"
                      onClick={() =>
                        setDefinition({
                          ...parsed,
                          rows: [
                            ...parsed.rows,
                            Object.fromEntries(columns.map((column) => [column, ""])),
                          ],
                        })
                      }
                    >
                      + Row
                    </button>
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
                            <td>
                              {index + 1}
                              <button
                                aria-label={`Delete row ${index + 1}`}
                                className="dataset-row-delete"
                                type="button"
                                onClick={() =>
                                  setDefinition({
                                    ...parsed,
                                    rows: parsed.rows.filter((_, rowIndex) => rowIndex !== index),
                                  })
                                }
                              >
                                ×
                              </button>
                            </td>
                            {columns.map((column) => (
                              <td key={column}>
                                <Cell
                                  value={row[column]}
                                  onChange={(value) => updateCell(index, column, value)}
                                />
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

function Cell({
  value,
  onChange,
}: {
  value: JsonValue | undefined;
  onChange: (value: string) => void;
}) {
  const display =
    value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return (
    <input
      aria-label="Dataset cell"
      value={display}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function parseImportedJson(content: string): DatasetDefinition {
  const parsed = JSON.parse(content) as unknown;
  if (Array.isArray(parsed)) return { schemaVersion: 1, rows: parsed as DatasetDefinition["rows"] };
  return parsed as DatasetDefinition;
}

function parseCellValue(value: string): JsonValue {
  const trimmed = value.trim();
  if (trimmed === "") return "";
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed) as JsonValue;
    } catch {
      return value;
    }
  }
  return value;
}

function parseCsv(content: string): DatasetDefinition["rows"] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]!;
    if (character === '"') {
      if (quoted && content[index + 1] === '"') {
        field += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && content[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) records.push(row);
      row = [];
    } else field += character;
  }
  row.push(field);
  if (row.some((cell) => cell.length > 0)) records.push(row);
  const headers = records.shift()?.map((header) => header.trim()) ?? [];
  if (!headers.length || headers.some((header) => !header))
    throw new Error("CSV requires a non-empty header row");
  return records.map((cells) =>
    Object.fromEntries(
      headers.map((header, index) => [header, parseCellValue(cells[index] ?? "")]),
    ),
  );
}
