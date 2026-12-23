import type {
  ApplicationRegistration,
  AuditEvent,
  ControlPlaneRepository,
  CreateEnvironmentRecord,
  CreateOrganizationRecord,
  CreateProjectRecord,
  Environment,
  Organization,
  Project,
  PublishWorkflowRecord,
  RegisterApplicationRecord,
  UpdateWorkflowDraftRecord,
  Workflow,
  WorkflowIdentity,
  WorkflowPublication,
  WorkflowScope,
  WorkflowVersion,
  CreateWorkflowRecord,
} from "@flits/domain";
import { DomainError } from "@flits/domain";

export class InMemoryControlPlaneRepository implements ControlPlaneRepository {
  readonly organizations = new Map<string, Organization>();
  readonly projects = new Map<string, Project>();
  readonly applications = new Map<string, ApplicationRegistration>();
  readonly environments = new Map<string, Environment>();
  readonly workflows = new Map<string, Workflow>();
  readonly workflowVersions = new Map<string, WorkflowVersion>();
  readonly auditEvents: AuditEvent[] = [];

  async createOrganization(record: CreateOrganizationRecord): Promise<Organization> {
    if ([...this.organizations.values()].some((item) => item.slug === record.organization.slug)) {
      throw new DomainError("CONFLICT", "Organization slug already exists");
    }
    this.organizations.set(record.organization.id, record.organization);
    this.auditEvents.push(record.auditEvent);
    return record.organization;
  }

  async createProject(record: CreateProjectRecord): Promise<Project> {
    if (!this.organizations.has(record.project.organizationId)) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Organization not found");
    }
    if (
      [...this.projects.values()].some(
        (item) =>
          item.organizationId === record.project.organizationId &&
          item.slug === record.project.slug,
      )
    ) {
      throw new DomainError("CONFLICT", "Project slug already exists in this organization");
    }
    this.projects.set(record.project.id, record.project);
    this.auditEvents.push(record.auditEvent);
    return record.project;
  }

  async registerApplication(record: RegisterApplicationRecord): Promise<ApplicationRegistration> {
    const project = this.projects.get(record.application.projectId);
    if (!project || project.organizationId !== record.application.organizationId) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Project not found");
    }
    if (
      [...this.applications.values()].some(
        (item) =>
          item.application.projectId === record.application.projectId &&
          item.application.slug === record.application.slug,
      )
    ) {
      throw new DomainError("CONFLICT", "Application slug already exists in this project");
    }
    const registration = { application: record.application, version: record.version };
    this.applications.set(record.application.id, registration);
    this.auditEvents.push(record.auditEvent);
    return registration;
  }

  async createEnvironment(record: CreateEnvironmentRecord): Promise<Environment> {
    const registration = this.applications.get(record.environment.applicationId);
    if (
      !registration ||
      registration.application.organizationId !== record.environment.organizationId ||
      registration.application.projectId !== record.environment.projectId
    ) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Application not found");
    }
    if (
      [...this.environments.values()].some(
        (item) =>
          item.applicationId === record.environment.applicationId &&
          item.name === record.environment.name,
      )
    ) {
      throw new DomainError("CONFLICT", "Environment name already exists for this application");
    }
    this.environments.set(record.environment.id, record.environment);
    this.auditEvents.push(record.auditEvent);
    return record.environment;
  }

  async getApplication(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
  }): Promise<ApplicationRegistration | null> {
    const registration = this.applications.get(scope.applicationId);
    if (
      !registration ||
      registration.application.organizationId !== scope.organizationId ||
      registration.application.projectId !== scope.projectId
    ) {
      return null;
    }
    return registration;
  }

  async listApplications(scope: {
    organizationId: string;
    projectId: string;
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<ApplicationRegistration[]> {
    return [...this.applications.values()]
      .filter(
        ({ application }) =>
          application.organizationId === scope.organizationId &&
          application.projectId === scope.projectId &&
          application.archivedAt === null &&
          (!scope.cursor || compareApplication(application, scope.cursor) > 0),
      )
      .sort((left, right) => compareApplication(left.application, right.application))
      .slice(0, scope.limit);
  }

  async createWorkflow(record: CreateWorkflowRecord): Promise<Workflow> {
    const application = this.applications.get(record.workflow.applicationId)?.application;
    if (
      !application ||
      application.organizationId !== record.workflow.organizationId ||
      application.projectId !== record.workflow.projectId
    ) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Application not found");
    }
    if (
      [...this.workflows.values()].some(
        (item) =>
          item.applicationId === record.workflow.applicationId &&
          item.slug === record.workflow.slug,
      )
    ) {
      throw new DomainError("CONFLICT", "Workflow slug already exists for this application");
    }
    this.workflows.set(record.workflow.id, record.workflow);
    this.auditEvents.push(record.auditEvent);
    return record.workflow;
  }

  async updateWorkflowDraft(record: UpdateWorkflowDraftRecord): Promise<Workflow> {
    const workflow = this.scopedWorkflow(record);
    if (!workflow) throw new DomainError("RESOURCE_NOT_FOUND", "Workflow not found");
    if (workflow.draftRevision !== record.expectedRevision) {
      throw revisionConflict(workflow.draftRevision);
    }
    const updated: Workflow = {
      ...workflow,
      name: record.name ?? workflow.name,
      draftDefinition: record.definition,
      draftRevision: workflow.draftRevision + 1,
      updatedAt: record.updatedAt,
    };
    this.workflows.set(updated.id, updated);
    this.auditEvents.push(record.auditEvent);
    return updated;
  }

  async publishWorkflow(record: PublishWorkflowRecord): Promise<WorkflowPublication> {
    const workflow = this.scopedWorkflow(record);
    if (!workflow) throw new DomainError("RESOURCE_NOT_FOUND", "Workflow not found");
    if (workflow.draftRevision !== record.expectedRevision) {
      throw revisionConflict(workflow.draftRevision);
    }
    const current = workflow.currentVersion
      ? this.workflowVersions.get(versionKey(workflow.id, workflow.currentVersion))
      : undefined;
    if (current?.sourceRevision === record.expectedRevision) {
      throw new DomainError("CONFLICT", "This workflow draft is already published", {
        currentVersion: current.version,
        sourceRevision: current.sourceRevision,
      });
    }
    const versionNumber = (workflow.currentVersion ?? 0) + 1;
    const version: WorkflowVersion = {
      id: record.versionId,
      organizationId: workflow.organizationId,
      projectId: workflow.projectId,
      applicationId: workflow.applicationId,
      workflowId: workflow.id,
      applicationVersion: this.applications.get(workflow.applicationId)!.application.currentVersion,
      version: versionNumber,
      sourceRevision: workflow.draftRevision,
      definition: workflow.draftDefinition,
      publishedBy: record.publishedBy,
      createdAt: record.createdAt,
    };
    const updated = { ...workflow, currentVersion: versionNumber, updatedAt: record.createdAt };
    this.workflows.set(updated.id, updated);
    this.workflowVersions.set(versionKey(updated.id, versionNumber), version);
    this.auditEvents.push({
      ...record.auditEvent,
      data: { ...record.auditEvent.data, version: versionNumber },
    });
    return { workflow: updated, version };
  }

  async getWorkflow(scope: WorkflowIdentity): Promise<Workflow | null> {
    return this.scopedWorkflow(scope) ?? null;
  }

  async getWorkflowVersion(
    scope: WorkflowIdentity & { version: number },
  ): Promise<WorkflowPublication | null> {
    const workflow = this.scopedWorkflow(scope);
    const version = this.workflowVersions.get(versionKey(scope.workflowId, scope.version));
    return workflow && version ? { workflow, version } : null;
  }

  async listWorkflows(
    scope: WorkflowScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Workflow[]> {
    return [...this.workflows.values()]
      .filter(
        (workflow) =>
          workflow.organizationId === scope.organizationId &&
          workflow.projectId === scope.projectId &&
          workflow.applicationId === scope.applicationId &&
          workflow.archivedAt === null &&
          (!scope.cursor || compareApplication(workflow, scope.cursor) > 0),
      )
      .sort(compareApplication)
      .slice(0, scope.limit);
  }

  async isReady(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {}

  private scopedWorkflow(scope: WorkflowIdentity): Workflow | undefined {
    const workflow = this.workflows.get(scope.workflowId);
    return workflow &&
      workflow.organizationId === scope.organizationId &&
      workflow.projectId === scope.projectId &&
      workflow.applicationId === scope.applicationId
      ? workflow
      : undefined;
  }
}

function compareApplication(
  left: { createdAt: string; id: string },
  right: { createdAt: string; id: string },
): number {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}

function versionKey(workflowId: string, version: number): string {
  return `${workflowId}:${version}`;
}

function revisionConflict(currentRevision: number): DomainError {
  return new DomainError("CONFLICT", "Workflow draft revision is stale", { currentRevision });
}
