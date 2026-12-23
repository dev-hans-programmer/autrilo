import { randomUUID } from "node:crypto";

import type { DatasetRow } from "@autrilo/dataset";
import type { RunArtifact, RunAttempt, RunRepository, RunStepResult } from "@autrilo/domain";
import { executeWorkflow, type ExecutionResult, type SecretProvider } from "@autrilo/execution";
import { getTracer, SpanStatusCode } from "@autrilo/observability";
import type { SecurityService } from "@autrilo/security";

import type { ArtifactStore } from "./artifact-store.js";
import type { BrowserSessionFactory } from "./playwright-session.js";

const tracer = getTracer("@autrilo/worker/execution");

export class RunExecutor {
  constructor(
    private readonly repository: RunRepository,
    private readonly browsers: BrowserSessionFactory,
    private readonly artifacts: ArtifactStore,
    private readonly secrets: SecretProvider,
    private readonly workerId: string,
    private readonly screenshotMode: "off" | "failures" | "every-step" = "every-step",
  ) {}

  async execute(scope: {
    runId: string;
    organizationId: string;
    projectId: string;
  }): Promise<"succeeded" | "failed" | "ignored"> {
    const creation = await this.repository.getRun(scope);
    if (!creation) throw new Error(`Run ${scope.runId} was not found`);
    const rows: DatasetRow[] = creation.snapshot.manifest.dataset?.definition.rows ?? [{}];
    const startedAt = new Date().toISOString();
    const attempts = rows.map((_, caseIndex): RunAttempt => ({
      id: randomUUID(),
      runId: scope.runId,
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      caseIndex,
      datasetRowIndex: creation.snapshot.manifest.dataset ? caseIndex : null,
      attemptNumber: 1,
      status: "running",
      workerId: this.workerId,
      outputs: {},
      errorCode: null,
      errorMessage: null,
      startedAt,
      finishedAt: null,
    }));
    const claimed = await this.repository.claimRunExecution({
      ...scope,
      workerId: this.workerId,
      startedAt,
      attempts,
    });
    if (!claimed) return "ignored";

    let runFailed = false;
    for (const [caseIndex, data] of rows.entries()) {
      const attempt = attempts[caseIndex]!;
      const result = await tracer.startActiveSpan("run.attempt", async (span) => {
        span.setAttributes({
          "autrilo.run.id": scope.runId,
          "autrilo.attempt.id": attempt.id,
          "autrilo.case.index": caseIndex,
          "autrilo.worker.id": this.workerId,
        });
        try {
          const session = await this.browsers.create(
            claimed.snapshot.manifest.execution?.browser ?? "chromium",
            claimed.snapshot.manifest.execution?.authState ?? undefined,
          );
          return await executeWorkflow({
            definition: claimed.snapshot.manifest.workflow.definition,
            baseUrl: claimed.snapshot.manifest.environment.baseUrl,
            allowedOrigins: claimed.snapshot.manifest.application.allowedDomains,
            environment: claimed.snapshot.manifest.environment.variables,
            secretReferences: claimed.snapshot.manifest.environment.secretReferences,
            data,
            session,
            secretProvider: this.secrets,
            screenshotMode: this.screenshotMode,
          });
        } catch (error) {
          span.recordException(
            error instanceof Error ? error : new Error("Browser startup failed"),
          );
          span.setStatus({ code: SpanStatusCode.ERROR });
          return infrastructureFailure(error);
        } finally {
          span.end();
        }
      });
      let effectiveResult = result;
      let storedArtifacts: RunArtifact[] = [];
      try {
        storedArtifacts = await this.storeArtifacts(scope, attempt.id, result);
      } catch (error) {
        effectiveResult = {
          ...result,
          status: "failed",
          errorCode: "ARTIFACT_STORE_FAILED",
          errorMessage: (error instanceof Error ? error.message : "Artifact storage failed").slice(
            0,
            2_000,
          ),
        };
      }
      const finishedAt = new Date().toISOString();
      const completedAttempt: RunAttempt = {
        ...attempt,
        status: effectiveResult.status,
        outputs: effectiveResult.outputs,
        errorCode: effectiveResult.errorCode,
        errorMessage: effectiveResult.errorMessage,
        finishedAt,
      };
      await this.repository.completeRunAttempt({
        attempt: completedAttempt,
        steps: effectiveResult.steps.map((step): RunStepResult => ({
          id: randomUUID(),
          attemptId: attempt.id,
          runId: scope.runId,
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          ...step,
        })),
        artifacts: storedArtifacts,
      });
      runFailed ||= effectiveResult.status === "failed";
      recordStepSpans(scope.runId, attempt.id, effectiveResult);
    }

    const status = runFailed ? "failed" : "succeeded";
    await this.repository.completeRun({
      runId: scope.runId,
      status,
      finishedAt: new Date().toISOString(),
    });
    return status;
  }

  private async storeArtifacts(
    scope: { runId: string; organizationId: string; projectId: string },
    attemptId: string,
    result: ExecutionResult,
  ): Promise<RunArtifact[]> {
    const records: RunArtifact[] = [];
    for (const artifact of result.artifacts) {
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      const stored = await this.artifacts.put({
        ...scope,
        attemptId,
        artifactId: id,
        extension: artifact.kind === "screenshot" ? "png" : fileExtension(artifact.name),
        bytes: artifact.bytes,
      });
      records.push({
        id,
        attemptId,
        ...scope,
        stepId: artifact.stepId,
        name: artifact.name,
        kind: artifact.kind,
        contentType: artifact.contentType,
        ...stored,
        createdAt,
      });
    }
    return records;
  }
}

function fileExtension(name: string): string {
  const extension = name.includes(".") ? (name.toLowerCase().split(".").at(-1) ?? "bin") : "bin";
  return /^[a-z0-9]{1,10}$/.test(extension) ? extension : "bin";
}

export class EnvironmentSecretProvider implements SecretProvider {
  constructor(
    private readonly environment: NodeJS.ProcessEnv = process.env,
    private readonly vault?: Pick<SecurityService, "resolveSecret">,
  ) {}

  async resolve(reference: string, name: string): Promise<string> {
    if (reference.startsWith("vault://")) {
      if (!this.vault) throw new Error(`Secret vault for '${name}' is not configured`);
      return this.vault.resolveSecret(reference);
    }
    if (!reference.startsWith("env://")) {
      throw new Error(`Secret provider for '${name}' is not configured`);
    }
    const variable = reference.slice("env://".length);
    if (!/^[A-Z][A-Z0-9_]*$/.test(variable))
      throw new Error(`Secret reference '${name}' is invalid`);
    const value = this.environment[variable];
    if (value === undefined) throw new Error(`Secret '${name}' is unavailable`);
    return value;
  }
}

function infrastructureFailure(error: unknown): ExecutionResult {
  return {
    status: "failed",
    outputs: {},
    steps: [],
    artifacts: [],
    errorCode: "BROWSER_START_FAILED",
    errorMessage: (error instanceof Error ? error.message : "Browser startup failed").slice(
      0,
      2_000,
    ),
  };
}

function recordStepSpans(runId: string, attemptId: string, result: ExecutionResult): void {
  for (const step of result.steps) {
    const span = tracer.startSpan("run.step", {
      startTime: new Date(step.startedAt),
      attributes: {
        "autrilo.run.id": runId,
        "autrilo.attempt.id": attemptId,
        "autrilo.step.id": step.stepId,
        "autrilo.step.index": step.stepIndex,
        "autrilo.step.type": step.stepType,
        "autrilo.step.status": step.status,
      },
    });
    if (step.status === "failed") span.setStatus({ code: SpanStatusCode.ERROR });
    span.end(new Date(step.finishedAt));
  }
}
