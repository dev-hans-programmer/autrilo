import { useEffect, useState } from "react";

type ApiState = "checking" | "available" | "unavailable";

const modules = [
  ["Applications", "Register sites and their trusted application packs."],
  ["Workflows", "Author and publish versioned automation definitions."],
  ["Datasets", "Manage reusable JSON, CSV, Excel and API-backed inputs."],
  ["Runs", "Trigger executions and inspect live, historical and artifact data."],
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
            <p className="eyebrow">PHASE 1 FOUNDATION</p>
            <h2>Build once. Automate any web application.</h2>
            <p>
              The control plane, execution worker and observability foundation are now separated and
              ready for the first vertical slice.
            </p>
          </div>
          <div className="phase-badge">01</div>
        </section>

        <section className="module-grid" aria-label="Product modules">
          {modules.map(([title, description], index) => (
            <article key={title}>
              <span>0{index + 1}</span>
              <h3>{title}</h3>
              <p>{description}</p>
              <button type="button" disabled>
                Planned
              </button>
            </article>
          ))}
        </section>
      </main>
    </div>
  );
}
