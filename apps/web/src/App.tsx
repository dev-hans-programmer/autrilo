import { useEffect, useState } from "react";

import { AppShell, type ProductPage } from "./components/AppShell.js";
import { ApplicationsPage } from "./features/applications/ApplicationsPage.js";
import { DashboardPage } from "./features/dashboard/DashboardPage.js";
import { DatasetsPage } from "./features/datasets/DatasetsPage.js";
import { RunsPage } from "./features/runs/RunsPage.js";
import { RecorderStudioPage } from "./features/recorder/RecorderStudioPage.js";
import { SetupPage } from "./features/setup/SetupPage.js";
import { WorkflowStudioPage } from "./features/workflows/WorkflowStudioPage.js";
import { useWorkspace, WorkspaceProvider } from "./state/WorkspaceContext.js";

const pages = new Set<ProductPage>([
  "overview",
  "applications",
  "recorder",
  "workflows",
  "datasets",
  "runs",
]);

export function App() {
  return (
    <WorkspaceProvider>
      <Product />
    </WorkspaceProvider>
  );
}

function Product() {
  const workspace = useWorkspace();
  const [page, setPage] = useState<ProductPage>(readPage);

  useEffect(() => {
    const onHashChange = () => setPage(readPage());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  function navigate(next: ProductPage) {
    window.location.hash = next;
    setPage(next);
  }

  if (workspace.apiState === "checking" && workspace.organizations.length === 0) {
    return (
      <div className="app-loading">
        <span className="product-brand__mark">F</span>
        <div className="spinner" />
        <p>Connecting to Flits control plane…</p>
      </div>
    );
  }

  if (
    workspace.organizations.length === 0 ||
    (workspace.organizationId && workspace.projects.length === 0)
  ) {
    return <SetupPage />;
  }

  return (
    <AppShell page={page} onNavigate={navigate}>
      {renderPage(page, navigate)}
    </AppShell>
  );
}

function renderPage(page: ProductPage, navigate: (page: ProductPage) => void) {
  switch (page) {
    case "overview":
      return <DashboardPage onNavigate={navigate} />;
    case "applications":
      return <ApplicationsPage />;
    case "workflows":
      return <WorkflowStudioPage />;
    case "recorder":
      return <RecorderStudioPage onOpenWorkflows={() => navigate("workflows")} />;
    case "datasets":
      return <DatasetsPage />;
    case "runs":
      return <RunsPage />;
  }
}

function readPage(): ProductPage {
  const value = window.location.hash.slice(1) as ProductPage;
  return pages.has(value) ? value : "overview";
}
