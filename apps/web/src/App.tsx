import { useEffect, useState } from "react";
import type { InvitationPreview } from "@autrilo/contracts";

import { AppShell, type ProductPage } from "./components/AppShell.js";
import { ApplicationsPage } from "./features/applications/ApplicationsPage.js";
import { DashboardPage } from "./features/dashboard/DashboardPage.js";
import { DatasetsPage } from "./features/datasets/DatasetsPage.js";
import { RunsPage } from "./features/runs/RunsPage.js";
import { RecorderStudioPage } from "./features/recorder/RecorderStudioPage.js";
import { SetupPage } from "./features/setup/SetupPage.js";
import { SecurityPage } from "./features/security/SecurityPage.js";
import { WorkflowStudioPage } from "./features/workflows/WorkflowStudioPage.js";
import { AuthPage } from "./features/auth/AuthPage.js";
import { AuthProvider, useAuth } from "./state/AuthContext.js";
import { api } from "./api.js";
import { useWorkspace, WorkspaceProvider } from "./state/WorkspaceContext.js";

const pages = new Set<ProductPage>([
  "overview",
  "applications",
  "recorder",
  "workflows",
  "datasets",
  "runs",
  "security",
]);

export function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}

function AuthGate() {
  const auth = useAuth();
  const invitationToken = readInvitationToken();
  const [invitation, setInvitation] = useState<InvitationPreview | null>(null);
  const [invitationError, setInvitationError] = useState("");

  useEffect(() => {
    if (!invitationToken) return;
    let active = true;
    api
      .previewInvitation(invitationToken)
      .then((value) => active && setInvitation(value))
      .catch((cause: unknown) => {
        if (active)
          setInvitationError(cause instanceof Error ? cause.message : "Invalid invitation");
      });
    return () => {
      active = false;
    };
  }, [invitationToken]);

  if (auth.status === "checking") {
    return (
      <div className="app-loading">
        <span className="product-brand__mark">F</span>
        <div className="spinner" />
        <p>Securing your session…</p>
      </div>
    );
  }
  if (invitationToken && !invitation && !invitationError) {
    return <Loading message="Checking invitation…" />;
  }
  if (invitationError || invitation?.status === "revoked" || invitation?.status === "expired") {
    return (
      <div className="app-loading">
        <span className="product-brand__mark">F</span>
        <h2>Invitation unavailable</h2>
        <p>{invitationError || `This invitation has ${invitation?.status}.`}</p>
        <a href="/">Return to sign in</a>
      </div>
    );
  }
  if (auth.status === "anonymous") {
    return (
      <AuthPage
        {...(invitation ? { invitation } : {})}
        {...(invitationToken ? { invitationToken } : {})}
      />
    );
  }
  if (invitationToken && invitation) {
    return <AcceptInvitation token={invitationToken} invitation={invitation} />;
  }
  return (
    <WorkspaceProvider>
      <Product />
    </WorkspaceProvider>
  );
}

function Loading({ message }: { message: string }) {
  return (
    <div className="app-loading">
      <span className="product-brand__mark">F</span>
      <div className="spinner" />
      <p>{message}</p>
    </div>
  );
}

function AcceptInvitation(props: { token: string; invitation: InvitationPreview }) {
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api
      .acceptInvitation(props.token)
      .then(({ organizationId }) => {
        if (!active) return;
        localStorage.setItem("autrilo.organization", organizationId);
        window.location.replace("/");
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Invitation failed");
      });
    return () => {
      active = false;
    };
  }, [props.token]);
  if (error) {
    return (
      <div className="app-loading">
        <span className="product-brand__mark">F</span>
        <h2>Could not join {props.invitation.organizationName}</h2>
        <p>{error}</p>
        <a href="/">Return to your workspace</a>
      </div>
    );
  }
  return <Loading message={`Joining ${props.invitation.organizationName}…`} />;
}

function readInvitationToken(): string {
  if (window.location.pathname !== "/invite") return "";
  return new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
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
        <p>Connecting to Autrilo control plane…</p>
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
    case "security":
      return <SecurityPage />;
  }
}

function readPage(): ProductPage {
  const value = window.location.hash.slice(1) as ProductPage;
  return pages.has(value) ? value : "overview";
}
