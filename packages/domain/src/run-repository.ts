import type { AuditEvent } from "./entities.js";
import type { Run, RunCreation, RunDispatch, RunSnapshot } from "./run-entities.js";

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
