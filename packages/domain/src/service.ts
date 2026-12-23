import { randomUUID } from "node:crypto";
import { validateWorkflowDefinition, type WorkflowDefinition } from "@autrilo/workflow";

import type {
  ApplicationCursor,
  ApplicationPage,
  ApplicationRegistration,
  AuditEvent,
  Environment,
  EnvironmentPage,
  Organization,
  OrganizationPage,
  Project,
  ProjectPage,
  Workflow,
  WorkflowPage,
  WorkflowPublication,
} from "./entities.js";
import { DomainError } from "./errors.js";
import type {
  ControlPlaneRepository,
  MutationContext,
  WorkflowIdentity,
  WorkflowScope,
} from "./repository.js";

export class ControlPlaneService {
  constructor(private readonly repository: ControlPlaneRepository) {}

  async createOrganization(
    input: { slug: string; name: string },
    context: MutationContext,
  ): Promise<Organization> {
    const organization: Organization = {
      id: randomUUID(),
      slug: normalizeSlug(input.slug),
      name: input.name.trim(),
      createdAt: now(),
    };

    return this.repository.createOrganization({
      organization,
      auditEvent: createAuditEvent({
        organizationId: organization.id,
        projectId: null,
        context,
        action: "organization.created",
        resourceType: "organization",
        resourceId: organization.id,
        data: { slug: organization.slug },
      }),
    });
  }

  async listOrganizations(options: {
    limit: number;
    cursor?: string | undefined;
  }): Promise<OrganizationPage> {
    const cursor = options.cursor ? decodeCursor(options.cursor) : undefined;
    return page(
      await this.repository.listOrganizations({
        limit: options.limit + 1,
        cursor,
      }),
      options.limit,
    );
  }

  async createProject(
    organizationId: string,
    input: { slug: string; name: string },
    context: MutationContext,
  ): Promise<Project> {
    const project: Project = {
      id: randomUUID(),
      organizationId,
      slug: normalizeSlug(input.slug),
      name: input.name.trim(),
      createdAt: now(),
    };

    return this.repository.createProject({
      project,
      auditEvent: createAuditEvent({
        organizationId,
        projectId: project.id,
        context,
        action: "project.created",
        resourceType: "project",
        resourceId: project.id,
        data: { slug: project.slug },
      }),
    });
  }

  async listProjects(
    organizationId: string,
    options: { limit: number; cursor?: string | undefined },
  ): Promise<ProjectPage> {
    const cursor = options.cursor ? decodeCursor(options.cursor) : undefined;
    return page(
      await this.repository.listProjects({
        organizationId,
        limit: options.limit + 1,
        cursor,
      }),
      options.limit,
    );
  }

  async registerApplication(
    scope: { organizationId: string; projectId: string },
    input: {
      slug: string;
      name: string;
      allowedDomains: string[];
      plugin?: { package: string; version: string } | undefined;
    },
    context: MutationContext,
  ): Promise<ApplicationRegistration> {
    const applicationId = randomUUID();
    const createdAt = now();
    const allowedDomains = [...new Set(input.allowedDomains.map(normalizeAllowedDomain))];

    const registration: ApplicationRegistration = {
      application: {
        id: applicationId,
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        slug: normalizeSlug(input.slug),
        name: input.name.trim(),
        draftRevision: 1,
        currentVersion: 1,
        createdAt,
        archivedAt: null,
      },
      version: {
        id: randomUUID(),
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        applicationId,
        version: 1,
        allowedDomains,
        pluginPackage: input.plugin?.package ?? null,
        pluginVersion: input.plugin?.version ?? null,
        createdAt,
      },
    };

    return this.repository.registerApplication({
      ...registration,
      auditEvent: createAuditEvent({
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        context,
        action: "application.registered",
        resourceType: "application",
        resourceId: applicationId,
        data: {
          slug: registration.application.slug,
          version: 1,
          allowedDomains,
        },
      }),
    });
  }

  async createEnvironment(
    scope: { organizationId: string; projectId: string; applicationId: string },
    input: {
      name: string;
      baseUrl: string;
      variables?: Record<string, string> | undefined;
      secretReferences?: Record<string, string> | undefined;
    },
    context: MutationContext,
  ): Promise<Environment> {
    const timestamp = now();
    const environment: Environment = {
      id: randomUUID(),
      ...scope,
      name: input.name.trim(),
      baseUrl: normalizeBaseUrl(input.baseUrl),
      variables: input.variables ?? {},
      secretReferences: input.secretReferences ?? {},
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    return this.repository.createEnvironment({
      environment,
      auditEvent: createAuditEvent({
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        context,
        action: "environment.created",
        resourceType: "environment",
        resourceId: environment.id,
        data: {
          applicationId: scope.applicationId,
          name: environment.name,
          revision: environment.revision,
        },
      }),
    });
  }

  async listEnvironments(
    scope: { organizationId: string; projectId: string; applicationId: string },
    options: { limit: number; cursor?: string | undefined },
  ): Promise<EnvironmentPage> {
    const cursor = options.cursor ? decodeCursor(options.cursor) : undefined;
    return page(
      await this.repository.listEnvironments({
        ...scope,
        limit: options.limit + 1,
        cursor,
      }),
      options.limit,
    );
  }

  async getApplication(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
  }): Promise<ApplicationRegistration> {
    const registration = await this.repository.getApplication(scope);
    if (!registration) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Application not found");
    }
    return registration;
  }

  async getEnvironment(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    environmentId: string;
  }): Promise<Environment> {
    const environment = await this.repository.getEnvironment(scope);
    if (!environment) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Environment not found");
    }
    return environment;
  }

  async listApplications(
    scope: { organizationId: string; projectId: string },
    options: { limit: number; cursor?: string | undefined },
  ): Promise<ApplicationPage> {
    const cursor = options.cursor ? decodeCursor(options.cursor) : undefined;
    const records = await this.repository.listApplications({
      ...scope,
      limit: options.limit + 1,
      cursor,
    });
    const hasNextPage = records.length > options.limit;
    const items = records.slice(0, options.limit);
    const last = items.at(-1)?.application;

    return {
      items,
      ...(hasNextPage && last
        ? { nextCursor: encodeCursor({ createdAt: last.createdAt, id: last.id }) }
        : {}),
    };
  }

  async createWorkflow(
    scope: WorkflowScope,
    input: { slug: string; name: string; definition: WorkflowDefinition },
    context: MutationContext,
  ): Promise<Workflow> {
    await this.ensureWorkflowAllowed(scope, input.definition);
    const timestamp = now();
    const workflow: Workflow = {
      id: randomUUID(),
      ...scope,
      slug: normalizeSlug(input.slug),
      name: input.name.trim(),
      draftRevision: 1,
      draftDefinition: input.definition,
      currentVersion: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      archivedAt: null,
    };

    return this.repository.createWorkflow({
      workflow,
      auditEvent: createAuditEvent({
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        context,
        action: "workflow.created",
        resourceType: "workflow",
        resourceId: workflow.id,
        data: { applicationId: scope.applicationId, slug: workflow.slug, draftRevision: 1 },
      }),
    });
  }

  async updateWorkflowDraft(
    scope: WorkflowIdentity,
    input: {
      expectedRevision: number;
      name?: string | undefined;
      definition: WorkflowDefinition;
    },
    context: MutationContext,
  ): Promise<Workflow> {
    await this.ensureWorkflowAllowed(scope, input.definition);
    return this.repository.updateWorkflowDraft({
      ...scope,
      expectedRevision: input.expectedRevision,
      name: input.name?.trim(),
      definition: input.definition,
      updatedAt: now(),
      auditEvent: createAuditEvent({
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        context,
        action: "workflow.draft.updated",
        resourceType: "workflow",
        resourceId: scope.workflowId,
        data: { expectedRevision: input.expectedRevision },
      }),
    });
  }

  publishWorkflow(
    scope: WorkflowIdentity,
    input: { expectedRevision: number },
    context: MutationContext,
  ): Promise<WorkflowPublication> {
    const timestamp = now();
    return this.repository.publishWorkflow({
      ...scope,
      expectedRevision: input.expectedRevision,
      versionId: randomUUID(),
      publishedBy: context.actorId,
      createdAt: timestamp,
      auditEvent: createAuditEvent({
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        context,
        action: "workflow.published",
        resourceType: "workflow",
        resourceId: scope.workflowId,
        data: { sourceRevision: input.expectedRevision },
      }),
    });
  }

  async getWorkflow(scope: WorkflowIdentity): Promise<Workflow> {
    const workflow = await this.repository.getWorkflow(scope);
    if (!workflow) throw new DomainError("RESOURCE_NOT_FOUND", "Workflow not found");
    return workflow;
  }

  async getWorkflowVersion(
    scope: WorkflowIdentity & { version: number },
  ): Promise<WorkflowPublication> {
    const publication = await this.repository.getWorkflowVersion(scope);
    if (!publication) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Workflow version not found");
    }
    return publication;
  }

  async listWorkflows(
    scope: WorkflowScope,
    options: { limit: number; cursor?: string | undefined },
  ): Promise<WorkflowPage> {
    const cursor = options.cursor ? decodeCursor(options.cursor) : undefined;
    const records = await this.repository.listWorkflows({
      ...scope,
      limit: options.limit + 1,
      cursor,
    });
    const hasNextPage = records.length > options.limit;
    const items = records.slice(0, options.limit);
    const last = items.at(-1);
    return {
      items,
      ...(hasNextPage && last
        ? { nextCursor: encodeCursor({ createdAt: last.createdAt, id: last.id }) }
        : {}),
    };
  }

  private async ensureWorkflowAllowed(
    scope: WorkflowScope,
    definition: WorkflowDefinition,
  ): Promise<void> {
    const application = await this.repository.getApplication(scope);
    if (!application) throw new DomainError("RESOURCE_NOT_FOUND", "Application not found");
    ensureValidWorkflow(definition, application.version.allowedDomains);
  }

  isReady(): Promise<boolean> {
    return this.repository.isReady();
  }

  close(): Promise<void> {
    return this.repository.close();
  }
}

function now(): string {
  return new Date().toISOString();
}

function normalizeSlug(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeAllowedDomain(value: string): string {
  const url = parseWebUrl(value, "Allowed domain");
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "Allowed domains must be origins without credentials or paths",
      { value },
    );
  }
  return url.origin;
}

function normalizeBaseUrl(value: string): string {
  const url = parseWebUrl(value, "Base URL");
  if (url.username || url.password || url.search || url.hash) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "Base URL must not contain credentials, a query or a fragment",
    );
  }
  return url.toString().replace(/\/$/, "");
}

function parseWebUrl(value: string, field: string): URL {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("unsupported protocol");
    }
    return url;
  } catch {
    throw new DomainError("VALIDATION_ERROR", `${field} must be a valid HTTP or HTTPS URL`, {
      value,
    });
  }
}

function createAuditEvent(input: {
  organizationId: string;
  projectId: string | null;
  context: MutationContext;
  action: string;
  resourceType: string;
  resourceId: string;
  data: Record<string, unknown>;
}): AuditEvent {
  return {
    id: randomUUID(),
    organizationId: input.organizationId,
    projectId: input.projectId,
    actorId: input.context.actorId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    data: {
      ...input.data,
      requestId: input.context.requestId,
      ...(input.context.ipAddress ? { ipAddress: input.context.ipAddress } : {}),
      ...(input.context.userAgent ? { userAgent: input.context.userAgent } : {}),
    },
    createdAt: now(),
  };
}

function encodeCursor(cursor: ApplicationCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(value: string): ApplicationCursor {
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as Partial<ApplicationCursor>;
    if (
      !parsed.id ||
      !uuidPattern.test(parsed.id) ||
      !parsed.createdAt ||
      Number.isNaN(Date.parse(parsed.createdAt))
    ) {
      throw new Error("invalid cursor");
    }
    return { id: parsed.id, createdAt: parsed.createdAt };
  } catch {
    throw new DomainError("VALIDATION_ERROR", "Cursor is invalid", { field: "cursor" });
  }
}

function page<T extends { createdAt: string; id: string }>(records: T[], limit: number) {
  const hasNextPage = records.length > limit;
  const items = records.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    ...(hasNextPage && last
      ? { nextCursor: encodeCursor({ createdAt: last.createdAt, id: last.id }) }
      : {}),
  };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function ensureValidWorkflow(definition: WorkflowDefinition, allowedOrigins: string[]): void {
  const issues = validateWorkflowDefinition(definition, { allowedOrigins });
  if (issues.length > 0) {
    throw new DomainError("VALIDATION_ERROR", "Workflow definition is invalid", { issues });
  }
}
