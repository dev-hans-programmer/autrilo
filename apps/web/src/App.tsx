import { useEffect, useState } from "react";

type ApiState = "checking" | "available" | "unavailable";

const modules = [
  ["Applications", "Register sites, versions and target environments.", "API ready"],
  ["Workflows", "Author and publish versioned automation definitions.", "API ready"],
  ["Datasets", "Manage reusable, immutable JSON input versions.", "API ready"],
  ["Runs", "Execute immutable workflows and inspect every browser step.", "Engine ready"],
] as const;

export function App() {
  const [apiState, setApiState] = useState<ApiState>("checking");

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/v1/health/ready", { signal: controller.signal })
      .then((response) => {
        setApiState(response.ok ? "available" : "unavailable");
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setApiState("unavailable");
      });

    return () => controller.abort();
  }, []);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand-mark">F</div>
        <div>
          <strong>Flits</strong>
          <span>Automation</span>
        </div>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <p className="eyebrow">CONTROL PLANE</p>
            <h1>Automation workspace</h1>
          </div>
          <div className={`status status--${apiState}`}>
            <span /> API {apiState}
          </div>
        </header>

        <section className="hero">
          <div>
            <p className="eyebrow">PHASE 6 BROWSER EXECUTION</p>
            <h2>Run generic workflows in real browsers.</h2>
            <p>
              Playwright workers now execute every dataset case while preserving attempt, step,
              output and screenshot evidence.
            </p>
          </div>
          <div className="phase-badge">06</div>
        </section>

        <section className="module-grid" aria-label="Product modules">
          {modules.map(([title, description, status], index) => (
            <article key={title}>
              <span>0{index + 1}</span>
              <h3>{title}</h3>
              <p>{description}</p>
              <button type="button" disabled>
                {status}
              </button>
            </article>
          ))}
        </section>
      </main>
    </div>
  );
}
