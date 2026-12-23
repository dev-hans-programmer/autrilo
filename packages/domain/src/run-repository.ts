import type { AuditEvent } from "./entities.js";
import type {
  Run,
  RunArtifact,
  RunAttempt,
  RunCreation,
  RunDispatch,
  RunExecutionDetails,
  RunSnapshot,
  RunStepResult,
  RunConfiguration,
} from "./run-entities.js";

export interface RunScope {
  organizationId: string;
  projectId: string;
}

export interface CreateRunRecord {
  run: Run;
  snapshot: RunSnapshot;
  outboxId: string;
  auditEvent: AuditEvent;
}

export interface RunRepository {
  saveRunConfiguration(configuration: RunConfiguration): Promise<RunConfiguration>;
  listRunConfigurations(scope: RunScope & { applicationId: string }): Promise<RunConfiguration[]>;
  createRun(record: CreateRunRecord): Promise<RunCreation>;
  getRun(scope: RunScope & { runId: string }): Promise<RunCreation | null>;
  listRuns(
    scope: RunScope & {
      limit: number;
      cursor?: { createdAt: string; id: string } | undefined;
    },
  ): Promise<Run[]>;
  listPendingRunDispatches(limit: number): Promise<RunDispatch[]>;
  markRunDispatched(input: {
    outboxId: string;
    runId: string;
    queueJobId: string;
    dispatchedAt: string;
  }): Promise<void>;
  markRunDispatchFailed(input: {
    outboxId: string;
    error: string;
    attemptedAt: string;
  }): Promise<void>;
  markRunAccepted(input: {
    runId: string;
    workerId: string;
    acceptedAt: string;
  }): Promise<Run | null>;
  claimRunExecution(input: {
    organizationId: string;
    projectId: string;
    runId: string;
    workerId: string;
    startedAt: string;
    attempts: RunAttempt[];
  }): Promise<RunCreation | null>;
  completeRunAttempt(input: {
    attempt: RunAttempt;
    steps: RunStepResult[];
    artifacts: RunArtifact[];
  }): Promise<void>;
  completeRun(input: {
    runId: string;
    status: "succeeded" | "failed";
    finishedAt: string;
  }): Promise<Run | null>;
  getRunExecution(scope: RunScope & { runId: string }): Promise<RunExecutionDetails | null>;
}

export interface RunDispatchQueue {
  dispatch(input: {
    runId: string;
    organizationId: string;
    projectId: string;
  }): Promise<{ jobId: string }>;
  isReady(): Promise<boolean>;
  close(): Promise<void>;
}
