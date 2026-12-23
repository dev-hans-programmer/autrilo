# R12 security and multi-tenancy

R12 replaces the temporary actor header with revocable, opaque database sessions. Registration
accepts any syntactically valid email and intentionally leaves `email_verified_at` empty so email
verification can be introduced later without a data migration.

## Request boundary

1. `/auth/register` or `/auth/login` creates a hashed session token and a CSRF token.
2. The session token is sent only as an HttpOnly, SameSite cookie. Production sets `Secure`.
3. Mutations require the matching CSRF cookie and `x-csrf-token` header.
4. The API resolves the user, organization membership, project membership and required permission.
5. Tenant-scoped services and repositories retain organization/project predicates and composite
   foreign keys as a second isolation boundary.
6. Recorder WebSockets verify the same session, same-origin handshake and project permission.

Client-provided actor headers are ignored whenever security is enabled.

## Roles

- Organization: owner, admin, member, auditor.
- Project: admin, editor, runner, viewer.
- Organization owner/admin permissions apply to all projects. Members need an explicit project role.
- The final organization owner cannot be demoted.

## Organizations and invitations

Any signed-in user can create another organization from the organization switcher and becomes its
owner. Organization owners and admins can create single-use invitation links for a syntactically
valid email, an organization role and optional project roles. No email delivery or verification is
required in this release.

The invitation URL carries its token in the browser fragment, and the client exchanges it through a
request body, so reverse-proxy access logs do not receive the secret. Only a SHA-256 token hash is
stored. Links expire after 1–30 days, can be revoked, and can be rotated to invalidate the previous
link. Acceptance locks and revalidates the invitation transactionally before adding memberships.

- A signed-out recipient sees the invited email locked on registration. After registration, they
  are signed in and added to the organization.
- An existing user signs in with the invited email and is added automatically.
- A signed-in user whose normalized email matches is added immediately when opening the link.
- A mismatched account is rejected and must sign in with the invited email.

## Secret vault

Vault values use AES-256-GCM envelope-compatible records with tenant/secret IDs as authenticated
context. Values never appear in list or create responses. Workers resolve a `vault://organization/
project/secret` reference just in time, and run creation rejects references outside the run tenant.
The master key must come from a deployment secret or KMS-injected environment value.

## Artifacts and retention

Artifact reads require permission and a five-minute HMAC-signed URL. Storage keys are tenant-prefixed.
Each project controls run, artifact and audit retention. An hourly job removes expired objects and
then their database records in bounded batches.

## Abuse and assurance

Redis-backed fixed-window limits cover IPs, authentication attempts, organizations and daily run
quotas. Quota defaults are persisted per organization. CI runs dependency audit, lint, type checks,
tests, Gitleaks and CodeQL; Dependabot monitors npm and GitHub Actions dependencies.

SSO/SAML and backup/disaster recovery are deliberately outside R12 as requested.
