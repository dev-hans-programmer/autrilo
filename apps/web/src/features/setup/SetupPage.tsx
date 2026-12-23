import { useState, type FormEvent } from "react";

import { Button, Field } from "../../components/Ui.js";
import { slugify } from "../../lib/format.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";

export function SetupPage() {
  const workspace = useWorkspace();
  const [organizationName, setOrganizationName] = useState("My workspace");
  const [organizationSlug, setOrganizationSlug] = useState("my-workspace");
  const [projectName, setProjectName] = useState("Web automation");
  const [projectSlug, setProjectSlug] = useState("web-automation");
  const needsOrganization = workspace.organizations.length === 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (needsOrganization) {
      const organization = await workspace.createOrganization({
        name: organizationName,
        slug: organizationSlug,
      });
      if (!organization) return;
    }
    await workspace.createProject({ name: projectName, slug: projectSlug });
  }

  return (
    <div className="setup-screen">
      <section className="setup-copy">
        <span className="product-kicker">AUTRILO AUTOMATION CLOUD</span>
        <h1>Ship reliable browser automation without building the infrastructure.</h1>
        <p>
          Create reusable workflows, manage test data, run against multiple environments, and
          investigate every execution from one control plane.
        </p>
        <div className="setup-features">
          <Feature
            number="01"
            title="Visual workflow studio"
            text="Compose strongly typed browser steps with locators, assertions, variables, and evidence."
          />
          <Feature
            number="02"
            title="Versioned by design"
            text="Draft and publish immutable workflow and dataset versions before execution."
          />
          <Feature
            number="03"
            title="Execution observability"
            text="Trace attempts and steps with durations, outputs, errors, and request correlation."
          />
        </div>
      </section>
      <form className="setup-card" onSubmit={submit}>
        <span className="setup-card__step">Workspace setup</span>
        <h2>Create your first project</h2>
        <p>A project keeps applications, workflows, datasets, and run history together.</p>
        {needsOrganization && (
          <>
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
          </>
        )}
        <Field label="Project name">
          <input
            required
            value={projectName}
            onChange={(event) => {
              setProjectName(event.target.value);
              setProjectSlug(slugify(event.target.value));
            }}
          />
        </Field>
        <Field label="Project slug">
          <input
            required
            pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
            value={projectSlug}
            onChange={(event) => setProjectSlug(event.target.value)}
          />
        </Field>
        <Button disabled={Boolean(workspace.busy)} tone="primary" type="submit">
          {workspace.busy ? "Creating…" : "Create project"}
        </Button>
      </form>
    </div>
  );
}

function Feature(props: { number: string; title: string; text: string }) {
  return (
    <article>
      <span>{props.number}</span>
      <div>
        <strong>{props.title}</strong>
        <p>{props.text}</p>
      </div>
    </article>
  );
}
