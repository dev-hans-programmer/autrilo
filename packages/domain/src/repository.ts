import type {
  ApplicationCursor,
  ApplicationRegistration,
  ApplicationVersion,
  AuditEvent,
  Environment,
  Organization,
  Project,
  Workflow,
  WorkflowPublication,
} from "./entities.js";
import type { WorkflowDefinition } from "@autrilo/workflow";

export interface MutationContext {
  actorId: string;
  requestId: string;
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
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

export interface WorkflowScope {
  organizationId: string;
  projectId: string;
  applicationId: string;
}

export interface WorkflowIdentity extends WorkflowScope {
  workflowId: string;
}

export interface CreateWorkflowRecord {
  workflow: Workflow;
  auditEvent: AuditEvent;
}

export interface UpdateWorkflowDraftRecord extends WorkflowIdentity {
  expectedRevision: number;
  name?: string | undefined;
  definition: WorkflowDefinition;
  updatedAt: string;
  auditEvent: AuditEvent;
}

export interface PublishWorkflowRecord extends WorkflowIdentity {
  expectedRevision: number;
  versionId: string;
  publishedBy: string;
  createdAt: string;
  auditEvent: AuditEvent;
}

export interface ControlPlaneRepository {
  createOrganization(record: CreateOrganizationRecord): Promise<Organization>;
  listOrganizations(options: {
    limit: number;
    cursor?: ApplicationCursor | undefined;
  }): Promise<Organization[]>;
  createProject(record: CreateProjectRecord): Promise<Project>;
  listProjects(scope: {
    organizationId: string;
    limit: number;
    cursor?: ApplicationCursor | undefined;
  }): Promise<Project[]>;
  registerApplication(record: RegisterApplicationRecord): Promise<ApplicationRegistration>;
  createEnvironment(record: CreateEnvironmentRecord): Promise<Environment>;
  listEnvironments(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    limit: number;
    cursor?: ApplicationCursor | undefined;
  }): Promise<Environment[]>;
  getApplication(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
  }): Promise<ApplicationRegistration | null>;
  getApplicationVersion(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    version: number;
  }): Promise<ApplicationVersion | null>;
  getEnvironment(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    environmentId: string;
  }): Promise<Environment | null>;
  listApplications(scope: {
    organizationId: string;
    projectId: string;
    limit: number;
    cursor?: ApplicationCursor | undefined;
  }): Promise<ApplicationRegistration[]>;
  createWorkflow(record: CreateWorkflowRecord): Promise<Workflow>;
  updateWorkflowDraft(record: UpdateWorkflowDraftRecord): Promise<Workflow>;
  publishWorkflow(record: PublishWorkflowRecord): Promise<WorkflowPublication>;
  getWorkflow(scope: WorkflowIdentity): Promise<Workflow | null>;
  getWorkflowVersion(
    scope: WorkflowIdentity & { version: number },
  ): Promise<WorkflowPublication | null>;
  listWorkflows(
    scope: WorkflowScope & {
      limit: number;
      cursor?: ApplicationCursor | undefined;
    },
  ): Promise<Workflow[]>;
  isReady(): Promise<boolean>;
  close(): Promise<void>;
}
