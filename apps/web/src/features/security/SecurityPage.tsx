import type {
  Member,
  InvitationMetadata,
  RetentionPolicy,
  SecurityAuditEvent,
  VaultSecretMetadata,
} from "@autrilo/contracts";
import { useEffect, useState, type FormEvent } from "react";

import { api } from "../../api.js";
import { Button, Field, Modal, PageHeader } from "../../components/Ui.js";
import { formatDate } from "../../lib/format.js";
import { useAuth } from "../../state/AuthContext.js";
import { useWorkspace } from "../../state/WorkspaceContext.js";

type Tab = "members" | "secrets" | "audit" | "retention";

export function SecurityPage() {
  const auth = useAuth();
  const workspace = useWorkspace();
  const [tab, setTab] = useState<Tab>("members");
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<InvitationMetadata[]>([]);
  const [secrets, setSecrets] = useState<VaultSecretMetadata[]>([]);
  const [events, setEvents] = useState<SecurityAuditEvent[]>([]);
  const [retention, setRetention] = useState<RetentionPolicy | null>(null);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState<Member["organizationRole"]>("member");
  const [inviteProjectRole, setInviteProjectRole] = useState<
    "admin" | "editor" | "runner" | "viewer"
  >("viewer");
  const [inviteUrl, setInviteUrl] = useState("");
  const [secretName, setSecretName] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [message, setMessage] = useState("");
  const [memberToRemove, setMemberToRemove] = useState<Member | null>(null);
  const [removingMember, setRemovingMember] = useState(false);
  const scopeReady = Boolean(workspace.organizationId && workspace.projectId);

  async function refresh() {
    if (!workspace.organizationId || !workspace.projectId) return;
    const [memberResult, invitationResult, secretResult, eventResult, retentionResult] =
      await Promise.allSettled([
        api.listMembers(workspace.organizationId),
        api.listInvitations(workspace.organizationId),
        api.listSecrets(workspace.organizationId, workspace.projectId),
        api.listAuditEvents(workspace.organizationId, workspace.projectId),
        api.getRetention(workspace.organizationId, workspace.projectId),
      ]);
    setMembers(memberResult.status === "fulfilled" ? memberResult.value.items : []);
    setInvitations(invitationResult.status === "fulfilled" ? invitationResult.value.items : []);
    setSecrets(secretResult.status === "fulfilled" ? secretResult.value.items : []);
    setEvents(eventResult.status === "fulfilled" ? eventResult.value.items : []);
    setRetention(retentionResult.status === "fulfilled" ? retentionResult.value : null);
  }

  useEffect(() => {
    void refresh();
  }, [workspace.organizationId, workspace.projectId]);

  async function createInvitation(event: FormEvent) {
    event.preventDefault();
    if (!workspace.organizationId || !workspace.projectId) return;
    const created = await api.createInvitation(workspace.organizationId, {
      email: memberEmail,
      organizationRole: memberRole,
      projectRoles: [{ projectId: workspace.projectId, role: inviteProjectRole }],
      expiresInDays: 7,
    });
    await copyInvitation(created.token);
    setMemberEmail("");
    setMessage("Invitation created and copied. The link expires in seven days.");
    await refresh();
  }

  async function copyInvitation(token: string) {
    const url = `${window.location.origin}/invite#token=${encodeURIComponent(token)}`;
    setInviteUrl(url);
    await navigator.clipboard?.writeText(url).catch(() => undefined);
  }

  async function rotateInvitation(invitationId: string) {
    if (!workspace.organizationId) return;
    const rotated = await api.rotateInvitation(workspace.organizationId, invitationId);
    await copyInvitation(rotated.token);
    setMessage("A replacement invitation link was copied. The previous link no longer works.");
    await refresh();
  }

  async function removeMember() {
    if (!workspace.organizationId || !memberToRemove) return;
    setRemovingMember(true);
    try {
      await api.removeOrganizationMember(workspace.organizationId, memberToRemove.userId);
      setMessage(`${memberToRemove.name} no longer has access to this organization.`);
      setMemberToRemove(null);
      await refresh();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not remove this member.");
    } finally {
      setRemovingMember(false);
    }
  }

  async function createSecret(event: FormEvent) {
    event.preventDefault();
    if (!workspace.organizationId || !workspace.projectId) return;
    const created = await api.createSecret(
      workspace.organizationId,
      workspace.projectId,
      secretName,
      secretValue,
    );
    setSecretName("");
    setSecretValue("");
    setMessage(`Secret created. Bind it with {{secret.${created.name}}}.`);
    await refresh();
  }

  async function saveRetention(event: FormEvent) {
    event.preventDefault();
    if (!workspace.organizationId || !workspace.projectId || !retention) return;
    setRetention(
      await api.updateRetention(workspace.organizationId, workspace.projectId, retention),
    );
    setMessage("Retention policy saved.");
  }

  return (
    <>
      <div className="security-page">
        <PageHeader
          eyebrow="R12 · SECURITY"
          title="Access and data security"
          description="Manage members, encrypted credentials, audit history and project retention."
        />
        {message && <div className="security-notice">{message}</div>}
        <nav className="security-tabs">
          {(["members", "secrets", "audit", "retention"] as const).map((item) => (
            <button
              className={tab === item ? "is-active" : ""}
              key={item}
              onClick={() => setTab(item)}
              type="button"
            >
              {item}
            </button>
          ))}
        </nav>
        {!scopeReady ? (
          <p>Select an organization and project.</p>
        ) : tab === "members" ? (
          <section className="security-grid">
            <div className="security-panel security-panel--wide">
              <h2>Organization members</h2>
              <div className="security-table">
                {members.map((member) => {
                  const projectRole = member.projectRoles.find(
                    (item) => item.projectId === workspace.projectId,
                  )?.role;
                  return (
                    <div
                      className="security-table__row security-table__row--member"
                      key={member.userId}
                    >
                      <div>
                        <strong>{member.name}</strong>
                        <small>{member.email}</small>
                      </div>
                      <select
                        value={member.organizationRole}
                        onChange={(event) =>
                          void api
                            .setOrganizationRole(
                              workspace.organizationId,
                              member.userId,
                              event.target.value as Member["organizationRole"],
                            )
                            .then(refresh)
                        }
                      >
                        <option value="owner">Owner</option>
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                        <option value="auditor">Auditor</option>
                      </select>
                      <select
                        value={projectRole ?? ""}
                        onChange={(event) =>
                          void api
                            .setProjectRole(
                              workspace.organizationId,
                              workspace.projectId,
                              member.userId,
                              event.target.value as "admin" | "editor" | "runner" | "viewer",
                            )
                            .then(refresh)
                        }
                      >
                        <option value="">No project access</option>
                        <option value="admin">Project admin</option>
                        <option value="editor">Editor</option>
                        <option value="runner">Runner</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      <div className="member-actions">
                        {auth.user?.id === member.userId ? (
                          <span>Current user</span>
                        ) : (
                          <button type="button" onClick={() => setMemberToRemove(member)}>
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              <h2 className="security-subheading">Invitation links</h2>
              <div className="security-table">
                {invitations.length === 0 ? (
                  <p className="security-empty">No invitations created yet.</p>
                ) : (
                  invitations.map((invitation) => {
                    const status = invitation.revokedAt
                      ? "revoked"
                      : invitation.acceptedAt
                        ? "accepted"
                        : Date.parse(invitation.expiresAt) <= Date.now()
                          ? "expired"
                          : "pending";
                    return (
                      <div className="security-table__row" key={invitation.id}>
                        <div>
                          <strong>{invitation.email}</strong>
                          <small>Expires {formatDate(invitation.expiresAt)}</small>
                        </div>
                        <span>{status}</span>
                        <div className="invitation-actions">
                          {status !== "accepted" && (
                            <button
                              type="button"
                              onClick={() => void rotateInvitation(invitation.id)}
                            >
                              Copy new link
                            </button>
                          )}
                          {status === "pending" && (
                            <button
                              type="button"
                              onClick={() =>
                                void api
                                  .revokeInvitation(workspace.organizationId, invitation.id)
                                  .then(refresh)
                              }
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
            <form className="security-panel" onSubmit={createInvitation}>
              <h2>Invite user</h2>
              <p>
                Create a single-use link to share manually. The invited email is locked during
                registration.
              </p>
              <Field label="Email">
                <input
                  required
                  type="email"
                  value={memberEmail}
                  onChange={(event) => setMemberEmail(event.target.value)}
                />
              </Field>
              <Field label="Organization role">
                <select
                  value={memberRole}
                  onChange={(event) =>
                    setMemberRole(event.target.value as Member["organizationRole"])
                  }
                >
                  <option value="member">Member</option>
                  <option value="auditor">Auditor</option>
                  <option value="admin">Admin</option>
                  <option value="owner">Owner</option>
                </select>
              </Field>
              <Field label="Selected project role">
                <select
                  value={inviteProjectRole}
                  onChange={(event) =>
                    setInviteProjectRole(event.target.value as typeof inviteProjectRole)
                  }
                >
                  <option value="viewer">Viewer</option>
                  <option value="runner">Runner</option>
                  <option value="editor">Editor</option>
                  <option value="admin">Project admin</option>
                </select>
              </Field>
              <Button tone="primary" type="submit">
                Create & copy link
              </Button>
              {inviteUrl && (
                <div className="invite-link-result">
                  <small>Latest link</small>
                  <input readOnly value={inviteUrl} onFocus={(event) => event.target.select()} />
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard?.writeText(inviteUrl)}
                  >
                    Copy
                  </button>
                </div>
              )}
            </form>
          </section>
        ) : tab === "secrets" ? (
          <section className="security-grid">
            <div className="security-panel security-panel--wide">
              <h2>Encrypted vault</h2>
              <div className="security-table">
                {secrets.map((secret) => (
                  <div className="security-table__row" key={secret.id}>
                    <div>
                      <strong>{secret.name}</strong>
                      <small>{secret.reference}</small>
                    </div>
                    <span>v{secret.keyVersion}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void api
                          .deleteSecret(workspace.organizationId, workspace.projectId, secret.id)
                          .then(refresh)
                      }
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <form className="security-panel" onSubmit={createSecret}>
              <h2>Create secret</h2>
              <p>The value is encrypted before persistence and is never returned by the API.</p>
              <Field label="Name">
                <input
                  required
                  pattern="[A-Za-z][A-Za-z0-9_.-]*"
                  value={secretName}
                  onChange={(event) => setSecretName(event.target.value)}
                />
              </Field>
              <Field label="Secret value">
                <input
                  required
                  type="password"
                  value={secretValue}
                  onChange={(event) => setSecretValue(event.target.value)}
                />
              </Field>
              <Button tone="primary" type="submit">
                Encrypt and save
              </Button>
            </form>
          </section>
        ) : tab === "audit" ? (
          <section className="security-panel">
            <h2>Security audit trail</h2>
            <div className="security-table">
              {events.map((item) => (
                <div className="security-table__row security-table__row--audit" key={item.id}>
                  <time>{formatDate(item.createdAt)}</time>
                  <div>
                    <strong>{item.action}</strong>
                    <small>
                      {item.resourceType} · {item.resourceId ?? "system"}
                    </small>
                  </div>
                  <span>{item.outcome}</span>
                  <code>{item.requestId.slice(0, 8)}</code>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <form className="security-panel retention-form" onSubmit={saveRetention}>
            <h2>Data retention</h2>
            <p>
              The hourly cleanup job deletes expired artifacts first, then terminal run records.
            </p>
            {retention && (
              <>
                <Field label="Run history (days)">
                  <input
                    min="1"
                    max="3650"
                    type="number"
                    value={retention.runDays}
                    onChange={(event) =>
                      setRetention({ ...retention, runDays: Number(event.target.value) })
                    }
                  />
                </Field>
                <Field label="Artifacts (days)">
                  <input
                    min="1"
                    max="3650"
                    type="number"
                    value={retention.artifactDays}
                    onChange={(event) =>
                      setRetention({ ...retention, artifactDays: Number(event.target.value) })
                    }
                  />
                </Field>
                <Field label="Audit events (days)" hint="Minimum 90 days">
                  <input
                    min="90"
                    max="3650"
                    type="number"
                    value={retention.auditDays}
                    onChange={(event) =>
                      setRetention({ ...retention, auditDays: Number(event.target.value) })
                    }
                  />
                </Field>
                <Button tone="primary" type="submit">
                  Save policy
                </Button>
              </>
            )}
          </form>
        )}
      </div>
      {memberToRemove && (
        <Modal
          title="Remove organization member?"
          description="This action revokes organization and project access immediately."
          onClose={() => !removingMember && setMemberToRemove(null)}
        >
          <div className="member-removal-confirmation">
            <p>
              <strong>{memberToRemove.name}</strong> ({memberToRemove.email}) will be removed from
              this organization. Their account and access to other organizations will remain
              unchanged.
            </p>
            <div className="modal-actions">
              <Button
                disabled={removingMember}
                tone="ghost"
                onClick={() => setMemberToRemove(null)}
              >
                Cancel
              </Button>
              <Button disabled={removingMember} tone="danger" onClick={() => void removeMember()}>
                {removingMember ? "Removing…" : "Remove member"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
