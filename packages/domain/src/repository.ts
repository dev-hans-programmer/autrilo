import type {
  ApplicationCursor,
  ApplicationRegistration,
  AuditEvent,
  Environment,
  Organization,
  Project,
} from "./entities.js";

export interface MutationContext {
  actorId: string;
  requestId: string;
}

export interface CreateOrganizationRecord {
  organization: Organization;
  auditEvent: AuditEvent;
}

export interface CreateProjectRecord {
  project: Project;
  auditEvent: AuditEvent;
}

export interface RegisterApplicationRecord extends ApplicationRegistration {
  auditEvent: AuditEvent;
}

export interface CreateEnvironmentRecord {
  environment: Environment;
  auditEvent: AuditEvent;
}

export interface ControlPlaneRepository {
  createOrganization(record: CreateOrganizationRecord): Promise<Organization>;
  createProject(record: CreateProjectRecord): Promise<Project>;
  registerApplication(record: RegisterApplicationRecord): Promise<ApplicationRegistration>;
  createEnvironment(record: CreateEnvironmentRecord): Promise<Environment>;
  getApplication(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
  }): Promise<ApplicationRegistration | null>;
  listApplications(scope: {
    organizationId: string;
    projectId: string;
    limit: number;
    cursor?: ApplicationCursor | undefined;
  }): Promise<ApplicationRegistration[]>;
  isReady(): Promise<boolean>;
  close(): Promise<void>;
}
