import {
  createDatasetRequestSchema,
  datasetListQuerySchema,
  identifierSchema,
  publishDatasetRequestSchema,
  updateDatasetDraftRequestSchema,
} from "@autrilo/contracts";
import type { DatasetIdentity, DatasetScope, DatasetService } from "@autrilo/domain";
import { getTracer, SpanStatusCode } from "@autrilo/observability";
import { Router, type Request } from "express";
import { z } from "zod";

import { mutationContext } from "./control-plane.js";

const tracer = getTracer("@autrilo/api/datasets");
const versionSchema = z.coerce.number().int().positive();

export function createDatasetRouter(service: DatasetService): Router {
  const router = Router();
  const collection = "/organizations/:organizationId/projects/:projectId/datasets";

  router.post(collection, async (request, response) => {
    const scope = datasetScope(request);
    const input = createDatasetRequestSchema.parse(request.body);
    const dataset = await observed("dataset.validate", scope, () =>
      service.createDataset(scope, input, mutationContext(request)),
    );
    response.status(201).json(dataset);
  });

  router.get(collection, async (request, response) => {
    const scope = datasetScope(request);
    const query = datasetListQuerySchema.parse(request.query);
    response
      .status(200)
      .json(await service.listDatasets(scope, { limit: query.limit, cursor: query.cursor }));
  });

  router.get(`${collection}/:datasetId`, async (request, response) => {
    response.status(200).json(await service.getDataset(datasetIdentity(request)));
  });

  router.put(`${collection}/:datasetId/draft`, async (request, response) => {
    const scope = datasetIdentity(request);
    const input = updateDatasetDraftRequestSchema.parse(request.body);
    const dataset = await observed("dataset.validate", scope, () =>
      service.updateDatasetDraft(scope, input, mutationContext(request)),
    );
    response.status(200).json(dataset);
  });

  router.post(`${collection}/:datasetId/publish`, async (request, response) => {
    const scope = datasetIdentity(request);
    const input = publishDatasetRequestSchema.parse(request.body);
    const publication = await observed("dataset.publish", scope, () =>
      service.publishDataset(scope, input, mutationContext(request)),
    );
    response.status(201).json(publication);
  });

  router.get(`${collection}/:datasetId/versions/:version`, async (request, response) => {
    response.status(200).json(
      await service.getDatasetVersion({
        ...datasetIdentity(request),
        version: versionSchema.parse(request.params.version),
      }),
    );
  });

  return router;
}

function datasetScope(request: Request): DatasetScope {
  return {
    organizationId: identifierSchema.parse(request.params.organizationId),
    projectId: identifierSchema.parse(request.params.projectId),
  };
}

function datasetIdentity(request: Request): DatasetIdentity {
  return { ...datasetScope(request), datasetId: identifierSchema.parse(request.params.datasetId) };
}

async function observed<T>(
  name: "dataset.validate" | "dataset.publish",
  scope: DatasetScope & { datasetId?: string | undefined },
  operation: () => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, async (span) => {
    try {
      span.setAttributes({
        "autrilo.organization.id": scope.organizationId,
        "autrilo.project.id": scope.projectId,
        ...(scope.datasetId ? { "autrilo.dataset.id": scope.datasetId } : {}),
      });
      return await operation();
    } catch (error) {
      span.recordException(error instanceof Error ? error : new Error(`${name} failed`));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}
