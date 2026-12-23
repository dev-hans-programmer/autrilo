export type OrganizationRole = "owner" | "admin" | "member" | "auditor";
export type ProjectRole = "admin" | "editor" | "runner" | "viewer";
export type Permission =
  | "organization:manage"
  | "organization:audit"
  | "project:manage"
  | "project:view"
  | "automation:edit"
  | "run:execute"
  | "secret:manage"
  | "artifact:read"
  | "retention:manage";

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  status: "active" | "disabled";
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PublicUser = Omit<User, "passwordHash">;

export interface Session {
  id: string;
  userId: string;
  tokenHash: string;
  csrfHash: string;
  expiresAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface Principal {
  user: PublicUser;
  sessionId: string;
  sessionExpiresAt: string;
}

export interface OrganizationMembership {
  organizationId: string;
  userId: string;
  role: OrganizationRole;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMembership {
  organizationId: string;
  projectId: string;
  userId: string;
  role: ProjectRole;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationInvitation {
  id: string;
  organizationId: string;
  email: string;
  tokenHash: string;
  organizationRole: OrganizationRole;
  projectRoles: Array<{ projectId: string; role: ProjectRole }>;
  expiresAt: string;
  acceptedAt: string | null;
  acceptedBy: string | null;
  revokedAt: string | null;
  createdBy: string;
  createdAt: string;
}

export type InvitationMetadata = Omit<OrganizationInvitation, "tokenHash">;

export interface InvitationPreview {
  organizationId: string;
  organizationName: string;
  email: string;
  organizationRole: OrganizationRole;
  projectRoles: Array<{ projectId: string; projectName: string; role: ProjectRole }>;
  expiresAt: string;
  status: "pending" | "accepted" | "revoked" | "expired";
}

export interface SecurityOrganization {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  role: OrganizationRole;
}

export interface MemberView {
  userId: string;
  email: string;
  name: string;
  organizationRole: OrganizationRole;
  projectRoles: Array<{ projectId: string; role: ProjectRole }>;
}

export interface VaultSecret {
  id: string;
  organizationId: string;
  projectId: string;
  name: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface VaultSecretMetadata extends Omit<VaultSecret, "ciphertext" | "iv" | "authTag"> {
  reference: string;
}

export interface SecurityAuditEvent {
  id: string;
  organizationId: string | null;
  projectId: string | null;
  actorId: string | null;
  action: string;
  outcome: "success" | "failure";
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface RetentionPolicy {
  organizationId: string;
  projectId: string;
  runDays: number;
  artifactDays: number;
  auditDays: number;
  updatedBy: string;
  updatedAt: string;
}

export interface OrganizationQuota {
  organizationId: string;
  requestsPerMinute: number;
  runsPerDay: number;
  concurrentRuns: number;
  storageBytes: number;
  updatedAt: string;
}

export interface RegistrationRecord {
  user: User;
  session: Session;
  organization: { id: string; slug: string; name: string; createdAt: string };
  project: { id: string; organizationId: string; slug: string; name: string; createdAt: string };
  auditEvent: SecurityAuditEvent;
}

export interface InvitedRegistrationRecord {
  user: User;
  session: Session;
  invitationTokenHash: string;
  auditEvent: SecurityAuditEvent;
}

export interface SecurityRepository {
  appendSecurityAudit(event: SecurityAuditEvent): Promise<void>;
  register(record: RegistrationRecord): Promise<void>;
  registerWithInvitation(record: InvitedRegistrationRecord): Promise<string>;
  findUserByEmail(email: string): Promise<User | null>;
  createSession(session: Session, auditEvent: SecurityAuditEvent): Promise<void>;
  findSession(tokenHash: string): Promise<{ session: Session; user: User } | null>;
  findSessionById(sessionId: string): Promise<Session | null>;
  touchSession(sessionId: string, seenAt: string): Promise<void>;
  revokeSession(sessionId: string, at: string, auditEvent: SecurityAuditEvent): Promise<void>;
  listUserOrganizations(userId: string): Promise<SecurityOrganization[]>;
  listAccessibleProjectIds(organizationId: string, userId: string): Promise<string[] | null>;
  addOrganizationOwner(organizationId: string, userId: string, at: string): Promise<void>;
  getOrganizationMembership(
    organizationId: string,
    userId: string,
  ): Promise<OrganizationMembership | null>;
  countOrganizationOwners(organizationId: string): Promise<number>;
  createInvitation(
    invitation: OrganizationInvitation,
    auditEvent: SecurityAuditEvent,
  ): Promise<OrganizationInvitation>;
  getInvitationByTokenHash(tokenHash: string): Promise<OrganizationInvitation | null>;
  getInvitationPreview(tokenHash: string): Promise<InvitationPreview | null>;
  listInvitations(organizationId: string): Promise<OrganizationInvitation[]>;
  rotateInvitation(
    organizationId: string,
    invitationId: string,
    tokenHash: string,
    expiresAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void>;
  revokeInvitation(
    organizationId: string,
    invitationId: string,
    revokedAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void>;
  acceptInvitation(
    tokenHash: string,
    userId: string,
    email: string,
    acceptedAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<string>;
  getProjectMembership(
    organizationId: string,
    projectId: string,
    userId: string,
  ): Promise<ProjectMembership | null>;
  projectExists(organizationId: string, projectId: string): Promise<boolean>;
  listMembers(organizationId: string): Promise<MemberView[]>;
  upsertOrganizationMembership(
    membership: OrganizationMembership,
    auditEvent: SecurityAuditEvent,
  ): Promise<void>;
  removeOrganizationMembership(
    organizationId: string,
    userId: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void>;
  upsertProjectMembership(
    membership: ProjectMembership,
    auditEvent: SecurityAuditEvent,
  ): Promise<void>;
  removeProjectMembership(
    organizationId: string,
    projectId: string,
    userId: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void>;
  putSecret(secret: VaultSecret, auditEvent: SecurityAuditEvent): Promise<VaultSecret>;
  getSecretById(
    organizationId: string,
    projectId: string,
    secretId: string,
  ): Promise<VaultSecret | null>;
  listSecrets(organizationId: string, projectId: string): Promise<VaultSecret[]>;
  deleteSecret(
    organizationId: string,
    projectId: string,
    secretId: string,
    deletedAt: string,
    auditEvent: SecurityAuditEvent,
  ): Promise<void>;
  listAuditEvents(
    organizationId: string,
    projectId: string | undefined,
    limit: number,
  ): Promise<SecurityAuditEvent[]>;
  getRetentionPolicy(organizationId: string, projectId: string): Promise<RetentionPolicy | null>;
  putRetentionPolicy(
    policy: RetentionPolicy,
    auditEvent: SecurityAuditEvent,
  ): Promise<RetentionPolicy>;
  getOrganizationQuota(organizationId: string): Promise<OrganizationQuota | null>;
  listExpiredArtifacts(
    now: string,
    limit: number,
  ): Promise<Array<{ id: string; storageKey: string }>>;
  deleteArtifactRecords(ids: string[]): Promise<void>;
  purgeExpiredRuns(now: string, limit: number): Promise<number>;
  purgeExpiredAuditEvents(now: string, limit: number): Promise<number>;
}
