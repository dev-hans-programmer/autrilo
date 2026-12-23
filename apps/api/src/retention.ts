import type { SecurityRepository } from "@autrilo/security";

import type { ArtifactContentReader } from "./artifact-reader.js";

export async function enforceRetention(
  repository: SecurityRepository,
  artifacts: ArtifactContentReader,
  batchSize = 500,
): Promise<{ artifactsDeleted: number; runsDeleted: number; auditEventsDeleted: number }> {
  const now = new Date().toISOString();
  const expired = await repository.listExpiredArtifacts(now, batchSize);
  const deleted: string[] = [];
  for (const artifact of expired) {
    await artifacts.remove(artifact.storageKey);
    deleted.push(artifact.id);
  }
  await repository.deleteArtifactRecords(deleted);
  return {
    artifactsDeleted: deleted.length,
    runsDeleted: await repository.purgeExpiredRuns(now, batchSize),
    auditEventsDeleted: await repository.purgeExpiredAuditEvents(now, batchSize),
  };
}
