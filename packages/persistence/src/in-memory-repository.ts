import type {
  ApplicationRegistration,
  ApplicationVersion,
  AuditEvent,
  ControlPlaneRepository,
  CreateDatasetRecord,
  CreateEnvironmentRecord,
  CreateOrganizationRecord,
  CreateProjectRecord,
  Dataset,
  DatasetIdentity,
  DatasetPublication,
  DatasetScope,
  DatasetVersion,
  Environment,
  Organization,
  Project,
  PublishDatasetRecord,
  PublishWorkflowRecord,
  RegisterApplicationRecord,
  Run,
  RunArtifact,
  RunAttempt,
  RunCreation,
  RunConfiguration,
  RunDispatch,
  RunExecutionDetails,
  RunScope,
  RunSnapshot,
  RunStepResult,
  CreateRunRecord,
  UpdateWorkflowDraftRecord,
  UpdateDatasetDraftRecord,
  Workflow,
  WorkflowIdentity,
  WorkflowPublication,
  WorkflowScope,
  WorkflowVersion,
  CreateWorkflowRecord,
} from "@autrilo/domain";
import { DomainError } from "@autrilo/domain";

export class InMemoryControlPlaneRepository implements ControlPlaneRepository {
  readonly organizations = new Map<string, Organization>();
  readonly projects = new Map<string, Project>();
  readonly applications = new Map<string, ApplicationRegistration>();
  readonly environments = new Map<string, Environment>();
  readonly workflows = new Map<string, Workflow>();
  readonly workflowVersions = new Map<string, WorkflowVersion>();
  readonly datasets = new Map<string, Dataset>();
  readonly datasetVersions = new Map<string, DatasetVersion>();
  readonly runs = new Map<string, Run>();
  readonly runConfigurations = new Map<string, RunConfiguration>();
  readonly runSnapshots = new Map<string, RunSnapshot>();
  readonly runOutbox = new Map<string, InMemoryOutboxEvent>();
  readonly runAttempts = new Map<string, RunAttempt>();
  readonly runStepResults = new Map<string, RunStepResult>();
  readonly runArtifacts = new Map<string, RunArtifact>();
  readonly auditEvents: AuditEvent[] = [];

  async createOrganization(record: CreateOrganizationRecord): Promise<Organization> {
    if ([...this.organizations.values()].some((item) => item.slug === record.organization.slug)) {
      throw new DomainError("CONFLICT", "Organization slug already exists");
    }
    this.organizations.set(record.organization.id, record.organization);
    this.auditEvents.push(record.auditEvent);
    return record.organization;
  }

  async listOrganizations(options: {
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<Organization[]> {
    return [...this.organizations.values()]
      .filter((item) => !options.cursor || compareApplication(item, options.cursor) > 0)
      .sort(compareApplication)
      .slice(0, options.limit);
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

  async listProjects(scope: {
    organizationId: string;
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<Project[]> {
    return [...this.projects.values()]
      .filter(
        (item) =>
          item.organizationId === scope.organizationId &&
          (!scope.cursor || compareApplication(item, scope.cursor) > 0),
      )
      .sort(compareApplication)
      .slice(0, scope.limit);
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

  async listEnvironments(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    limit: number;
    cursor?: { createdAt: string; id: string } | undefined;
  }): Promise<Environment[]> {
    return [...this.environments.values()]
      .filter(
        (item) =>
          item.organizationId === scope.organizationId &&
          item.projectId === scope.projectId &&
          item.applicationId === scope.applicationId &&
          (!scope.cursor || compareApplication(item, scope.cursor) > 0),
      )
      .sort(compareApplication)
      .slice(0, scope.limit);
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

  async getApplicationVersion(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    version: number;
  }): Promise<ApplicationVersion | null> {
    const registration = await this.getApplication(scope);
    return registration?.version.version === scope.version ? registration.version : null;
  }

  async getEnvironment(scope: {
    organizationId: string;
    projectId: string;
    applicationId: string;
    environmentId: string;
  }): Promise<Environment | null> {
    const environment = this.environments.get(scope.environmentId);
    return environment &&
      environment.organizationId === scope.organizationId &&
      environment.projectId === scope.projectId &&
      environment.applicationId === scope.applicationId
      ? environment
      : null;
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

  async createDataset(record: CreateDatasetRecord): Promise<Dataset> {
    const project = this.projects.get(record.dataset.projectId);
    if (!project || project.organizationId !== record.dataset.organizationId) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Project not found");
    }
    if (
      [...this.datasets.values()].some(
        (item) => item.projectId === record.dataset.projectId && item.slug === record.dataset.slug,
      )
    ) {
      throw new DomainError("CONFLICT", "Dataset slug already exists in this project");
    }
    this.datasets.set(record.dataset.id, record.dataset);
    this.auditEvents.push(record.auditEvent);
    return record.dataset;
  }

  async updateDatasetDraft(record: UpdateDatasetDraftRecord): Promise<Dataset> {
    const dataset = this.scopedDataset(record);
    if (!dataset) throw new DomainError("RESOURCE_NOT_FOUND", "Dataset not found");
    if (dataset.draftRevision !== record.expectedRevision) {
      throw datasetRevisionConflict(dataset.draftRevision);
    }
    const updated: Dataset = {
      ...dataset,
      name: record.name ?? dataset.name,
      draftDefinition: record.definition,
      draftRevision: dataset.draftRevision + 1,
      updatedAt: record.updatedAt,
    };
    this.datasets.set(updated.id, updated);
    this.auditEvents.push(record.auditEvent);
    return updated;
  }

  async publishDataset(record: PublishDatasetRecord): Promise<DatasetPublication> {
    const dataset = this.scopedDataset(record);
    if (!dataset) throw new DomainError("RESOURCE_NOT_FOUND", "Dataset not found");
    if (dataset.draftRevision !== record.expectedRevision) {
      throw datasetRevisionConflict(dataset.draftRevision);
    }
    const current = dataset.currentVersion
      ? this.datasetVersions.get(versionKey(dataset.id, dataset.currentVersion))
      : undefined;
    if (current?.sourceRevision === record.expectedRevision) {
      throw new DomainError("CONFLICT", "This dataset draft is already published", {
        currentVersion: current.version,
        sourceRevision: current.sourceRevision,
      });
    }
    const versionNumber = (dataset.currentVersion ?? 0) + 1;
    const version: DatasetVersion = {
      id: record.versionId,
      organizationId: dataset.organizationId,
      projectId: dataset.projectId,
      datasetId: dataset.id,
      version: versionNumber,
      sourceRevision: dataset.draftRevision,
      definition: dataset.draftDefinition,
      contentHash: record.contentHash,
      rowCount: record.rowCount,
      byteSize: record.byteSize,
      publishedBy: record.publishedBy,
      createdAt: record.createdAt,
    };
    const updated = { ...dataset, currentVersion: versionNumber, updatedAt: record.createdAt };
    this.datasets.set(updated.id, updated);
    this.datasetVersions.set(versionKey(updated.id, versionNumber), version);
    this.auditEvents.push({
      ...record.auditEvent,
      data: { ...record.auditEvent.data, version: versionNumber, contentHash: record.contentHash },
    });
    return { dataset: updated, version };
  }

  async getDataset(scope: DatasetIdentity): Promise<Dataset | null> {
    return this.scopedDataset(scope) ?? null;
  }

  async getDatasetVersion(
    scope: DatasetIdentity & { version: number },
  ): Promise<DatasetPublication | null> {
    const dataset = this.scopedDataset(scope);
    const version = this.datasetVersions.get(versionKey(scope.datasetId, scope.version));
    return dataset && version ? { dataset, version } : null;
  }

  async listDatasets(
    scope: DatasetScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Dataset[]> {
    return [...this.datasets.values()]
      .filter(
        (dataset) =>
          dataset.organizationId === scope.organizationId &&
          dataset.projectId === scope.projectId &&
          dataset.archivedAt === null &&
          (!scope.cursor || compareApplication(dataset, scope.cursor) > 0),
      )
      .sort(compareApplication)
      .slice(0, scope.limit);
  }

  async createRun(record: CreateRunRecord): Promise<RunCreation> {
    const existing = [...this.runs.values()].find(
      (run) =>
        run.projectId === record.run.projectId && run.idempotencyKey === record.run.idempotencyKey,
    );
    if (existing) {
      if (existing.requestHash !== record.run.requestHash) {
        throw new DomainError("CONFLICT", "Idempotency key was already used for another request");
      }
      return {
        run: existing,
        snapshot: this.runSnapshots.get(existing.id)!,
        created: false,
      };
    }
    const project = this.projects.get(record.run.projectId);
    if (!project || project.organizationId !== record.run.organizationId) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Project not found");
    }
    this.runs.set(record.run.id, record.run);
    this.runSnapshots.set(record.run.id, record.snapshot);
    this.runOutbox.set(record.outboxId, {
      id: record.outboxId,
      organizationId: record.run.organizationId,
      projectId: record.run.projectId,
      runId: record.run.id,
      status: "pending",
      attempts: 0,
      availableAt: record.run.createdAt,
      lastError: null,
    });
    this.auditEvents.push(record.auditEvent);
    return { run: record.run, snapshot: record.snapshot, created: true };
  }

  async saveRunConfiguration(configuration: RunConfiguration): Promise<RunConfiguration> {
    const existing = [...this.runConfigurations.values()].find(
      (item) =>
        item.applicationId === configuration.applicationId && item.name === configuration.name,
    );
    const saved = existing
      ? { ...configuration, id: existing.id, createdAt: existing.createdAt }
      : configuration;
    this.runConfigurations.set(saved.id, saved);
    return saved;
  }

  async listRunConfigurations(
    scope: RunScope & { applicationId: string },
  ): Promise<RunConfiguration[]> {
    return [...this.runConfigurations.values()]
      .filter(
        (item) =>
          item.organizationId === scope.organizationId &&
          item.projectId === scope.projectId &&
          item.applicationId === scope.applicationId,
      )
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  async getRun(scope: RunScope & { runId: string }): Promise<RunCreation | null> {
    const run = this.runs.get(scope.runId);
    if (!run || run.organizationId !== scope.organizationId || run.projectId !== scope.projectId) {
      return null;
    }
    return { run, snapshot: this.runSnapshots.get(run.id)!, created: false };
  }

  async listRuns(
    scope: RunScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Run[]> {
    return [...this.runs.values()]
      .filter(
        (run) =>
          run.organizationId === scope.organizationId &&
          run.projectId === scope.projectId &&
          (!scope.cursor || compareApplication(run, scope.cursor) > 0),
      )
      .sort(compareApplication)
      .slice(0, scope.limit);
  }

  async listPendingRunDispatches(limit: number): Promise<RunDispatch[]> {
    const timestamp = new Date().toISOString();
    return [...this.runOutbox.values()]
      .filter((event) => event.status === "pending" && event.availableAt <= timestamp)
      .slice(0, limit)
      .map((event) => ({
        outboxId: event.id,
        runId: event.runId,
        organizationId: event.organizationId,
        projectId: event.projectId,
        attempt: event.attempts + 1,
      }));
  }

  async markRunDispatched(input: {
    outboxId: string;
    runId: string;
    queueJobId: string;
    dispatchedAt: string;
  }): Promise<void> {
    const outbox = this.runOutbox.get(input.outboxId);
    if (outbox) this.runOutbox.set(input.outboxId, { ...outbox, status: "processed" });
    const run = this.runs.get(input.runId);
    if (run) {
      this.runs.set(run.id, {
        ...run,
        queueJobId: input.queueJobId,
        ...(run.status === "pending" ? { status: "queued", queuedAt: input.dispatchedAt } : {}),
      });
    }
  }

  async markRunDispatchFailed(input: {
    outboxId: string;
    error: string;
    attemptedAt: string;
  }): Promise<void> {
    const event = this.runOutbox.get(input.outboxId);
    if (!event) return;
    const attempts = event.attempts + 1;
    this.runOutbox.set(event.id, {
      ...event,
      attempts,
      lastError: input.error,
      availableAt: new Date(Date.parse(input.attemptedAt) + retryDelay(attempts)).toISOString(),
    });
  }

  async markRunAccepted(input: {
    runId: string;
    workerId: string;
    acceptedAt: string;
  }): Promise<Run | null> {
    const run = this.runs.get(input.runId);
    if (!run) return null;
    if (run.status === "pending" || run.status === "queued") {
      const updated: Run = {
        ...run,
        status: "accepted",
        workerId: input.workerId,
        acceptedAt: input.acceptedAt,
      };
      this.runs.set(run.id, updated);
      return updated;
    }
    return run;
  }

  async claimRunExecution(input: {
    organizationId: string;
    projectId: string;
    runId: string;
    workerId: string;
    startedAt: string;
    attempts: RunAttempt[];
  }): Promise<RunCreation | null> {
    const run = this.runs.get(input.runId);
    if (
      !run ||
      run.organizationId !== input.organizationId ||
      run.projectId !== input.projectId ||
      run.status !== "accepted"
    ) {
      return null;
    }
    this.runs.set(run.id, {
      ...run,
      status: "running",
      workerId: input.workerId,
      startedAt: input.startedAt,
    });
    for (const attempt of input.attempts) this.runAttempts.set(attempt.id, attempt);
    return {
      run: this.runs.get(run.id)!,
      snapshot: this.runSnapshots.get(run.id)!,
      created: false,
    };
  }

  async completeRunAttempt(input: {
    attempt: RunAttempt;
    steps: RunStepResult[];
    artifacts: RunArtifact[];
  }): Promise<void> {
    if (!this.runAttempts.has(input.attempt.id)) {
      throw new DomainError("RESOURCE_NOT_FOUND", "Run attempt not found");
    }
    this.runAttempts.set(input.attempt.id, input.attempt);
    for (const step of input.steps) this.runStepResults.set(step.id, step);
    for (const artifact of input.artifacts) this.runArtifacts.set(artifact.id, artifact);
  }

  async completeRun(input: {
    runId: string;
    status: "succeeded" | "failed";
    finishedAt: string;
  }): Promise<Run | null> {
    const run = this.runs.get(input.runId);
    if (!run) return null;
    if (run.status !== "running") return run;
    const updated: Run = {
      ...run,
      status: input.status,
      finishedAt: input.finishedAt,
    };
    this.runs.set(run.id, updated);
    return updated;
  }

  async getRunExecution(scope: RunScope & { runId: string }): Promise<RunExecutionDetails | null> {
    const run = this.runs.get(scope.runId);
    if (!run || run.organizationId !== scope.organizationId || run.projectId !== scope.projectId) {
      return null;
    }
    const attempts = [...this.runAttempts.values()]
      .filter((attempt) => attempt.runId === run.id)
      .sort((left, right) => left.caseIndex - right.caseIndex)
      .map((attempt) => ({
        ...attempt,
        steps: [...this.runStepResults.values()]
          .filter((step) => step.attemptId === attempt.id)
          .sort((left, right) => left.stepIndex - right.stepIndex),
        artifacts: [...this.runArtifacts.values()].filter(
          (artifact) => artifact.attemptId === attempt.id,
        ),
      }));
    return { runId: run.id, status: run.status, attempts };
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

  private scopedDataset(scope: DatasetIdentity): Dataset | undefined {
    const dataset = this.datasets.get(scope.datasetId);
    return dataset &&
      dataset.organizationId === scope.organizationId &&
      dataset.projectId === scope.projectId
      ? dataset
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

function datasetRevisionConflict(currentRevision: number): DomainError {
  return new DomainError("CONFLICT", "Dataset draft revision is stale", { currentRevision });
}

interface InMemoryOutboxEvent {
  id: string;
  organizationId: string;
  projectId: string;
  runId: string;
  status: "pending" | "processed";
  attempts: number;
  availableAt: string;
  lastError: string | null;
}

function retryDelay(attempts: number): number {
  return Math.min(60_000, 1_000 * 2 ** Math.min(attempts - 1, 6));
}
