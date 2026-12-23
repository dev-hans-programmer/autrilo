import { Icon, type IconName } from "./Icon.js";
import { useWorkspace } from "../state/WorkspaceContext.js";
import { shortId } from "../lib/format.js";
import { useAuth } from "../state/AuthContext.js";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Field, Modal } from "./Ui.js";
import { slugify } from "../lib/format.js";

export type ProductPage =
  "overview" | "applications" | "recorder" | "workflows" | "datasets" | "runs" | "security";

const navigation: { page: ProductPage; label: string; icon: IconName }[] = [
  { page: "overview", label: "Overview", icon: "home" },
  { page: "applications", label: "Applications", icon: "apps" },
  { page: "recorder", label: "Live recorder", icon: "record" },
  { page: "workflows", label: "Workflows", icon: "workflow" },
  { page: "datasets", label: "Datasets", icon: "data" },
  { page: "runs", label: "Runs & reports", icon: "activity" },
  { page: "security", label: "Security", icon: "settings" },
];

export function AppShell(props: {
  page: ProductPage;
  onNavigate: (page: ProductPage) => void;
  children: React.ReactNode;
}) {
  const workspace = useWorkspace();
  const auth = useAuth();
  const [organizationOpen, setOrganizationOpen] = useState(false);
  const [organizationName, setOrganizationName] = useState("");
  const [organizationSlug, setOrganizationSlug] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const workspaceMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!accountOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountOpen]);

  useEffect(() => {
    if (!workspaceMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!workspaceMenuRef.current?.contains(event.target as Node)) setWorkspaceMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setWorkspaceMenuOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [workspaceMenuOpen]);

  async function createOrganization(event: FormEvent) {
    event.preventDefault();
    const created = await workspace.createOrganization({
      name: organizationName,
      slug: organizationSlug,
    });
    if (!created) return;
    setOrganizationOpen(false);
    setOrganizationName("");
    setOrganizationSlug("");
  }
  return (
    <>
      <div className="product-shell">
        <aside className="product-sidebar">
          <div className="product-brand">
            <span className="product-brand__mark">A</span>
            <div>
              <strong>Autrilo</strong>
              <small>Automation Cloud</small>
            </div>
          </div>

          <div className="workspace-menu" ref={workspaceMenuRef}>
            <button
              aria-expanded={workspaceMenuOpen}
              aria-haspopup="menu"
              className={workspaceMenuOpen ? "workspace-switcher is-open" : "workspace-switcher"}
              onClick={() => {
                setAccountOpen(false);
                setWorkspaceMenuOpen((open) => !open);
              }}
              type="button"
            >
              <span className="workspace-switcher__mark">
                {workspace.selectedOrganization?.name.slice(0, 1).toUpperCase() ?? "W"}
              </span>
              <span className="workspace-switcher__copy">
                <strong>{workspace.selectedOrganization?.name ?? "Set up workspace"}</strong>
                <small>{workspace.selectedProject?.name ?? "No project selected"}</small>
              </span>
              <span className="workspace-switcher__chevron">
                <Icon name="chevron" size={15} />
              </span>
            </button>

            {workspaceMenuOpen && (
              <div aria-label="Organizations" className="workspace-popover" role="menu">
                <div className="workspace-popover__header">
                  <span>Organizations</span>
                  <small>{workspace.organizations.length}</small>
                </div>
                <div className="workspace-popover__list">
                  {workspace.organizations.map((organization) => {
                    const selected = organization.id === workspace.organizationId;
                    return (
                      <button
                        aria-current={selected ? "true" : undefined}
                        className={
                          selected
                            ? "workspace-popover__organization is-selected"
                            : "workspace-popover__organization"
                        }
                        key={organization.id}
                        onClick={() => {
                          workspace.setOrganizationId(organization.id);
                          setWorkspaceMenuOpen(false);
                        }}
                        role="menuitem"
                        type="button"
                      >
                        <span className="workspace-popover__mark">
                          {organization.name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="workspace-popover__name">
                          <strong>{organization.name}</strong>
                          <small>{organization.slug}</small>
                        </span>
                        {selected && <Icon name="check" size={15} />}
                      </button>
                    );
                  })}
                </div>
                <button
                  className="workspace-popover__create"
                  onClick={() => {
                    setWorkspaceMenuOpen(false);
                    setOrganizationOpen(true);
                  }}
                  role="menuitem"
                  type="button"
                >
                  <span>
                    <Icon name="plus" size={15} />
                  </span>
                  <span>
                    <strong>Create organization</strong>
                    <small>Start a new workspace</small>
                  </span>
                </button>
              </div>
            )}
          </div>

          <nav className="product-nav" aria-label="Product navigation">
            <span className="product-nav__label">Workspace</span>
            {navigation.map((item) => (
              <button
                className={
                  props.page === item.page ? "product-nav__item is-active" : "product-nav__item"
                }
                key={item.page}
                onClick={() => props.onNavigate(item.page)}
                type="button"
              >
                <Icon name={item.icon} size={17} />
                {item.label}
                {item.page === "runs" && workspace.runs.length > 0 && (
                  <em>{workspace.runs.length}</em>
                )}
              </button>
            ))}
          </nav>

          <div className="sidebar-section">
            <span className="product-nav__label">Selected application</span>
            <div className="selected-app">
              <span>
                <Icon name="apps" size={16} />
              </span>
              <div>
                <strong>
                  {workspace.selectedApplication?.application.name ?? "None selected"}
                </strong>
                <small>
                  {workspace.selectedApplication?.version.allowedDomains[0] ??
                    "Choose an application"}
                </small>
              </div>
            </div>
          </div>

          <div className="sidebar-status">
            <div>
              <i className={`health health--${workspace.apiState}`} />
              <span>Control plane</span>
            </div>
            <small>{workspace.apiState}</small>
          </div>
        </aside>

        <div className="product-main">
          <header className="product-topbar">
            <div className="scope-crumbs">
              <select
                aria-label="Organization"
                value={workspace.organizationId}
                onChange={(event) => workspace.setOrganizationId(event.target.value)}
              >
                <option value="">Organization</option>
                {workspace.organizations.map((organization) => (
                  <option key={organization.id} value={organization.id}>
                    {organization.name}
                  </option>
                ))}
              </select>
              <Icon name="chevron" size={13} />
              <select
                aria-label="Project"
                disabled={!workspace.organizationId}
                value={workspace.projectId}
                onChange={(event) => workspace.setProjectId(event.target.value)}
              >
                <option value="">Project</option>
                {workspace.projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <Icon name="chevron" size={13} />
              <select
                aria-label="Application"
                disabled={!workspace.projectId}
                value={workspace.applicationId}
                onChange={(event) => workspace.setApplicationId(event.target.value)}
              >
                <option value="">Application</option>
                {workspace.applications.map(({ application }) => (
                  <option key={application.id} value={application.id}>
                    {application.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="topbar-actions">
              <label className="global-search">
                <Icon name="search" size={16} />
                <input aria-label="Search workspace" placeholder="Search workspace" />
                <kbd>⌘ K</kbd>
              </label>
              <button className="quick-run" onClick={() => props.onNavigate("runs")} type="button">
                <Icon name="play" size={15} />
                Run
              </button>
              <div className="account-menu" ref={accountMenuRef}>
                <button
                  aria-expanded={accountOpen}
                  aria-haspopup="menu"
                  aria-label="Open account menu"
                  className={accountOpen ? "avatar is-open" : "avatar"}
                  onClick={() => {
                    setWorkspaceMenuOpen(false);
                    setAccountOpen((open) => !open);
                  }}
                  title={auth.user?.email}
                  type="button"
                >
                  {auth.user?.name.slice(0, 2).toUpperCase() ?? "U"}
                </button>
                {accountOpen && (
                  <div aria-label="Account menu" className="account-popover" role="menu">
                    <div className="account-popover__identity">
                      <span className="account-popover__avatar">
                        {auth.user?.name.slice(0, 2).toUpperCase() ?? "U"}
                      </span>
                      <div>
                        <strong>{auth.user?.name}</strong>
                        <small>{auth.user?.email}</small>
                      </div>
                    </div>
                    <div className="account-popover__actions">
                      <button
                        onClick={() => {
                          setAccountOpen(false);
                          props.onNavigate("security");
                        }}
                        role="menuitem"
                        type="button"
                      >
                        <Icon name="settings" size={16} />
                        Security and access
                      </button>
                      <button
                        className="account-popover__signout"
                        onClick={() => void auth.logout()}
                        role="menuitem"
                        type="button"
                      >
                        Sign out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          {(workspace.error || workspace.notice) && (
            <div
              className={
                workspace.error
                  ? "global-alert global-alert--error"
                  : "global-alert global-alert--success"
              }
            >
              <Icon name={workspace.error ? "x" : "check"} size={16} />
              <span>{workspace.error || workspace.notice}</span>
              <button aria-label="Dismiss" onClick={workspace.clearMessages} type="button">
                <Icon name="x" size={14} />
              </button>
            </div>
          )}

          <div className="page-content">{props.children}</div>

          <footer className="product-footer">
            <span>
              <i className={`health health--${workspace.apiState}`} />
              API {workspace.apiState}
            </span>
            {workspace.observation && (
              <code>
                {workspace.observation.method} {workspace.observation.path} ·{" "}
                {workspace.observation.status || "network"} · {workspace.observation.durationMs}ms ·{" "}
                {shortId(workspace.observation.requestId)}
              </code>
            )}
            <span>v0.15.0</span>
          </footer>
        </div>
      </div>
      {organizationOpen && (
        <Modal
          title="Create organization"
          description="You will become the owner. Next, create its first project."
          onClose={() => setOrganizationOpen(false)}
        >
          <form className="modal-form" onSubmit={createOrganization}>
            <Field label="Organization name">
              <input
                required
                value={organizationName}
                onChange={(event) => {
                  setOrganizationName(event.target.value);
                  setOrganizationSlug(slugify(event.target.value));
                }}
              />
            </Field>
            <Field label="Organization slug">
              <input
                required
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                value={organizationSlug}
                onChange={(event) => setOrganizationSlug(event.target.value)}
              />
            </Field>
            <div className="modal-actions">
              <Button tone="ghost" onClick={() => setOrganizationOpen(false)}>
                Cancel
              </Button>
              <Button disabled={Boolean(workspace.busy)} tone="primary" type="submit">
                {workspace.busy ? "Creating…" : "Create organization"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
