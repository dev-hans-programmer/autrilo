import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { runJobDataSchema, runJobId } from "../src/index.js";

describe("run queue contract", () => {
  it("creates stable non-numeric BullMQ job IDs", () => {
    const runId = randomUUID();
    expect(runJobId(runId)).toBe(`run-${runId}`);
  });

  it("rejects malformed cross-process messages", () => {
    expect(() =>
      runJobDataSchema.parse({
        runId: "not-a-uuid",
        organizationId: randomUUID(),
        projectId: randomUUID(),
      }),
    ).toThrow();
  });
});
