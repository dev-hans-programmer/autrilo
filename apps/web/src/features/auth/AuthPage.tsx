import { useState, type FormEvent } from "react";
import type { InvitationPreview } from "@autrilo/contracts";

import { Button, Field } from "../../components/Ui.js";
import { slugify } from "../../lib/format.js";
import { useAuth } from "../../state/AuthContext.js";

export function AuthPage(props: { invitation?: InvitationPreview; invitationToken?: string }) {
  const auth = useAuth();
  const [mode, setMode] = useState<"login" | "register">(props.invitation ? "register" : "login");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: "",
    email: props.invitation?.email ?? "",
    password: "",
    organizationName: "My workspace",
    organizationSlug: "my-workspace",
    projectName: "Web automation",
    projectSlug: "web-automation",
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (mode === "login") await auth.login(form.email, form.password);
      else if (props.invitation && props.invitationToken) {
        await auth.register({
          name: form.name,
          email: props.invitation.email,
          password: form.password,
          invitationToken: props.invitationToken,
        });
      } else await auth.register(form);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-hero">
        <span className="product-kicker">AUTRILO AUTOMATION CLOUD</span>
        <h1>Secure browser automation for every team.</h1>
        <p>
          Build workflows visually, isolate every project, protect credentials in an encrypted
          vault, and investigate each run from one control plane.
        </p>
        <div className="auth-security-list">
          <span>Tenant-isolated workspaces</span>
          <span>Role-based access</span>
          <span>Encrypted secrets</span>
          <span>Audited operations</span>
        </div>
      </section>
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-card__brand">
          <b>F</b>
          <span>Autrilo</span>
        </div>
        <h2>{mode === "login" ? "Welcome back" : "Create your workspace"}</h2>
        <p>
          {props.invitation
            ? `Join ${props.invitation.organizationName} with the invited email.`
            : mode === "login"
              ? "Sign in to continue to your control plane."
              : "No email verification is required during this stage."}
        </p>
        {mode === "register" && (
          <Field label="Your name">
            <input
              required
              autoComplete="name"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </Field>
        )}
        <Field label="Email">
          <input
            required
            type="email"
            autoComplete="email"
            readOnly={Boolean(props.invitation)}
            value={form.email}
            onChange={(event) => setForm({ ...form, email: event.target.value })}
          />
        </Field>
        <Field label="Password">
          <input
            required
            type="password"
            minLength={mode === "register" ? 12 : 1}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={form.password}
            onChange={(event) => setForm({ ...form, password: event.target.value })}
          />
        </Field>
        {mode === "register" && !props.invitation && (
          <div className="auth-workspace-fields">
            <Field label="Organization">
              <input
                required
                value={form.organizationName}
                onChange={(event) =>
                  setForm({
                    ...form,
                    organizationName: event.target.value,
                    organizationSlug: slugify(event.target.value),
                  })
                }
              />
            </Field>
            <Field label="First project">
              <input
                required
                value={form.projectName}
                onChange={(event) =>
                  setForm({
                    ...form,
                    projectName: event.target.value,
                    projectSlug: slugify(event.target.value),
                  })
                }
              />
            </Field>
          </div>
        )}
        {auth.error && <div className="auth-error">{auth.error}</div>}
        <Button disabled={busy} tone="primary" type="submit">
          {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
        </Button>
        <button
          className="auth-mode"
          type="button"
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login"
            ? props.invitation
              ? "Need an account? Register with this invitation"
              : "New to Autrilo? Create an account"
            : "Already have an account? Sign in"}
        </button>
      </form>
    </main>
  );
}
