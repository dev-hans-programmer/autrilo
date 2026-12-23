import { z } from "zod";

const booleanFromEnvironment = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const commonEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.url().default("postgresql://flits:flits@127.0.0.1:5432/flits"),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),
  DATABASE_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  REDIS_URL: z.url().default("redis://:flits@127.0.0.1:6379"),
  OTEL_SDK_DISABLED: booleanFromEnvironment,
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url().default("http://127.0.0.1:4318"),
});

const apiEnvironmentSchema = commonEnvironmentSchema.extend({
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().positive().max(65_535).default(3000),
});

const workerEnvironmentSchema = commonEnvironmentSchema.extend({
  WORKER_HEALTH_HOST: z.string().default("127.0.0.1"),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().max(65_535).default(3001),
  WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),
});

export type ApiConfig = ReturnType<typeof loadApiConfig>;
export type WorkerConfig = ReturnType<typeof loadWorkerConfig>;

export function loadApiConfig(environment: NodeJS.ProcessEnv = process.env) {
  const parsed = apiEnvironmentSchema.parse(environment);

  return {
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
    databasePoolMax: parsed.DATABASE_POOL_MAX,
    databaseConnectionTimeoutMs: parsed.DATABASE_CONNECTION_TIMEOUT_MS,
    redisUrl: parsed.REDIS_URL,
    telemetryDisabled: parsed.OTEL_SDK_DISABLED,
    telemetryEndpoint: parsed.OTEL_EXPORTER_OTLP_ENDPOINT,
    host: parsed.API_HOST,
    port: parsed.API_PORT,
  } as const;
}

export function loadWorkerConfig(environment: NodeJS.ProcessEnv = process.env) {
  const parsed = workerEnvironmentSchema.parse(environment);

  return {
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
    databasePoolMax: parsed.DATABASE_POOL_MAX,
    databaseConnectionTimeoutMs: parsed.DATABASE_CONNECTION_TIMEOUT_MS,
    redisUrl: parsed.REDIS_URL,
    telemetryDisabled: parsed.OTEL_SDK_DISABLED,
    telemetryEndpoint: parsed.OTEL_EXPORTER_OTLP_ENDPOINT,
    healthHost: parsed.WORKER_HEALTH_HOST,
    healthPort: parsed.WORKER_HEALTH_PORT,
    heartbeatIntervalMs: parsed.WORKER_HEARTBEAT_INTERVAL_MS,
  } as const;
}
