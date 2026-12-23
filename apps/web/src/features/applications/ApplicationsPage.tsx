import { useState, type FormEvent } from "react";

import { Button, EmptyState, Field, Modal, PageHeader } from "../../components/Ui.js";
import { Icon } from "../../components/Icon.js";
import { formatDate, parseStringMap, slugify, splitLines } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";

export function ApplicationsPage() {
  const workspace = useWorkspace();
  const [modal, setModal] = useState<"application" | "environment" | null>(null);
  const [app, setApp] = useState({ name: "", slug: "", domains: "https://" });
  const [environment, setEnvironment] = useState({
    name: "production",
    baseUrl: "https://",
    variables: "{}",
    secrets: "{}",
  });

  async function submitApplication(event: FormEvent) {
    event.preventDefault();
    const created = await workspace.createApplication({
      name: app.name,
      slug: app.slug,
      allowedDomains: splitLines(app.domains),
    });
    if (created) setModal(null);
  }
  async function submitEnvironment(event: FormEvent) {
    event.preventDefault();
    const created = await workspace.createEnvironment({
      name: environment.name,
      baseUrl: environment.baseUrl,
      variables: parseStringMap(environment.variables, "Variables"),
      secretReferences: parseStringMap(environment.secrets, "Secret references"),
    });
    if (created) setModal(null);
  }

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Applications & environments"
        description="Define the domains your automation may access and the deployment targets it can run against."
        actions={
          <Button
            icon="plus"
            tone="primary"
            disabled={!workspace.projectId}
            onClick={() => setModal("application")}
          >
            Register application
          </Button>
        }
      />
      {workspace.applications.length === 0 ? (
        <section className="surface">
          <EmptyState
            icon="apps"
            title="No applications registered"
            description="Register a web application to establish its allowed domains and automation boundary."
            action={
              <Button icon="plus" tone="primary" onClick={() => setModal("application")}>
                Register application
              </Button>
            }
          />
        </section>
      ) : (
        <div className="application-layout">
          <aside className="surface resource-list">
            <header className="surface-header">
              <div>
                <h2>Applications</h2>
                <p>{workspace.applications.length} registered</p>
              </div>
            </header>
            {workspace.applications.map((item) => (
              <button
                className={
                  workspace.applicationId === item.application.id
                    ? "resource-row is-active"
                    : "resource-row"
                }
                key={item.application.id}
                onClick={() => workspace.setApplicationId(item.application.id)}
                type="button"
              >
                <span className="resource-icon">
                  <Icon name="apps" />
                </span>
                <div>
                  <strong>{item.application.name}</strong>
                  <small>{item.version.allowedDomains[0]}</small>
                </div>
                <span>v{item.application.currentVersion}</span>
              </button>
            ))}
          </aside>
          <main className="application-detail">
            {workspace.selectedApplication && (
              <>
                <section className="surface app-summary">
                  <div className="app-summary__icon">
                    <Icon name="apps" size={24} />
                  </div>
                  <div>
                    <span className="page-eyebrow">Application</span>
                    <h2>{workspace.selectedApplication.application.name}</h2>
                    <p>{workspace.selectedApplication.version.allowedDomains.join(" · ")}</p>
                  </div>
                  <div className="app-summary__meta">
                    <span>
                      Revision{" "}
                      <strong>{workspace.selectedApplication.application.draftRevision}</strong>
                    </span>
                    <span>
                      Version{" "}
                      <strong>{workspace.selectedApplication.application.currentVersion}</strong>
                    </span>
                    <span>
                      Created{" "}
                      <strong>
                        {formatDate(workspace.selectedApplication.application.createdAt)}
                      </strong>
                    </span>
                  </div>
                </section>
                <section className="surface">
                  <header className="surface-header">
                    <div>
                      <h2>Environments</h2>
                      <p>Base URLs and runtime configuration for this application</p>
                    </div>
                    <Button icon="plus" tone="secondary" onClick={() => setModal("environment")}>
                      New environment
                    </Button>
                  </header>
                  {workspace.environments.length === 0 ? (
                    <EmptyState
                      icon="settings"
                      title="No environments"
                      description="Add a target such as staging or production."
                    />
                  ) : (
                    <div className="environment-grid">
                      {workspace.environments.map((item) => (
                        <article className="environment-card" key={item.id}>
                          <header>
                            <span className="environment-dot" />
                            <strong>{item.name}</strong>
                            <button className="icon-button" type="button">
                              <Icon name="more" />
                            </button>
                          </header>
                          <a href={item.baseUrl} rel="noreferrer" target="_blank">
                            {item.baseUrl}
                            <Icon name="external" size={13} />
                          </a>
                          <dl>
                            <div>
                              <dt>Variables</dt>
                              <dd>{Object.keys(item.variables).length}</dd>
                            </div>
                            <div>
                              <dt>Secrets</dt>
                              <dd>{Object.keys(item.secretReferences).length}</dd>
                            </div>
                            <div>
                              <dt>Revision</dt>
                              <dd>{item.revision}</dd>
                            </div>
                          </dl>
                          <small>Updated {formatDate(item.updatedAt)}</small>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </main>
        </div>
      )}
      {modal === "application" && (
        <Modal
          title="Register application"
          description="Set an explicit safety boundary for browser navigation."
          onClose={() => setModal(null)}
        >
          <form className="modal-form" onSubmit={submitApplication}>
            <Field label="Name">
              <input
                required
                value={app.name}
                onChange={(event) => {
                  setApp({ ...app, name: event.target.value, slug: slugify(event.target.value) });
                }}
                placeholder="Customer portal"
              />
            </Field>
            <Field label="Slug">
              <input
                required
                value={app.slug}
                onChange={(event) => setApp({ ...app, slug: event.target.value })}
              />
            </Field>
            <Field label="Allowed domains" hint="One complete URL per line">
              <textarea
                rows={4}
                required
                value={app.domains}
                onChange={(event) => setApp({ ...app, domains: event.target.value })}
              />
            </Field>
            <div className="modal-actions">
              <Button onClick={() => setModal(null)}>Cancel</Button>
              <Button disabled={Boolean(workspace.busy)} tone="primary" type="submit">
                Register application
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "environment" && (
        <Modal
          title="Create environment"
          description={`Configure a target for ${workspace.selectedApplication?.application.name ?? "this application"}.`}
          onClose={() => setModal(null)}
        >
          <form className="modal-form" onSubmit={submitEnvironment}>
            <div className="form-grid">
              <Field label="Name">
                <input
                  required
                  value={environment.name}
                  onChange={(event) => setEnvironment({ ...environment, name: event.target.value })}
                />
              </Field>
              <Field label="Base URL">
                <input
                  required
                  type="url"
                  value={environment.baseUrl}
                  onChange={(event) =>
                    setEnvironment({ ...environment, baseUrl: event.target.value })
                  }
                />
              </Field>
            </div>
            <Field label="Variables" hint='JSON string map, for example {"locale":"en"}'>
              <textarea
                rows={4}
                value={environment.variables}
                onChange={(event) =>
                  setEnvironment({ ...environment, variables: event.target.value })
                }
              />
            </Field>
            <Field label="Secret references" hint="Names only; secret values are never stored here">
              <textarea
                rows={4}
                value={environment.secrets}
                onChange={(event) =>
                  setEnvironment({ ...environment, secrets: event.target.value })
                }
              />
            </Field>
            <div className="modal-actions">
              <Button onClick={() => setModal(null)}>Cancel</Button>
              <Button disabled={Boolean(workspace.busy)} tone="primary" type="submit">
                Create environment
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
