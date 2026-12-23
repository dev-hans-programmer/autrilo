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
  RegisterApplicationRecord,
} from "@flits/domain";
import { DomainError } from "@flits/domain";

export class InMemoryControlPlaneRepository implements ControlPlaneRepository {
  readonly organizations = new Map<string, Organization>();
  readonly projects = new Map<string, Project>();
  readonly applications = new Map<string, ApplicationRegistration>();
  readonly environments = new Map<string, Environment>();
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

  async isReady(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {}
}

function compareApplication(
  left: { createdAt: string; id: string },
  right: { createdAt: string; id: string },
): number {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}
