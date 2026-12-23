import type { RunDispatchQueue } from "@autrilo/domain";
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { z } from "zod";

export const runQueueName = "autrilo-runs";
export const runJobName = "execute-run";

export const runJobDataSchema = z.object({
  runId: z.uuid(),
  organizationId: z.uuid(),
  projectId: z.uuid(),
});

export type RunJobData = z.infer<typeof runJobDataSchema>;

export class BullRunQueue implements RunDispatchQueue {
  private readonly queue: Queue<RunJobData>;

  constructor(redisUrl: string) {
    this.queue = new Queue<RunJobData>(runQueueName, {
      connection: redisConnection(redisUrl, 1),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 1_000 },
        removeOnComplete: false,
        removeOnFail: false,
      },
    });
  }

  async dispatch(input: RunJobData): Promise<{ jobId: string }> {
    const data = runJobDataSchema.parse(input);
    const jobId = runJobId(data.runId);
    const job = await this.queue.add(runJobName, data, { jobId });
    return { jobId: String(job.id) };
  }

  async isReady(): Promise<boolean> {
    try {
      return await Promise.race([
        (async () => {
          await this.queue.waitUntilReady();
          return true;
        })(),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000)),
      ]);
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export function startRunQueueWorker(options: {
  redisUrl: string;
  concurrency: number;
  processor: (data: RunJobData, job: Job<RunJobData>) => Promise<void>;
}): Worker<RunJobData> {
  return new Worker<RunJobData>(
    runQueueName,
    async (job) => {
      const data = runJobDataSchema.parse(job.data);
      await options.processor(data, job);
    },
    {
      connection: redisConnection(options.redisUrl, null),
      concurrency: options.concurrency,
    },
  );
}

export function runJobId(runId: string): string {
  return `run-${z.uuid().parse(runId)}`;
}

function redisConnection(redisUrl: string, maxRetriesPerRequest: number | null): ConnectionOptions {
  const url = new URL(redisUrl);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("Redis URL must use redis:// or rediss://");
  }
  const database = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;
  if (!Number.isInteger(database) || database < 0) throw new Error("Redis database must be valid");
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    db: database,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest,
  };
}
