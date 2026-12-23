import { z } from "zod";

const booleanFromEnvironment = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const trueByDefaultBoolean = z
  .enum(["true", "false"])
  .default("true")
  .transform((value) => value === "true");

const commonEnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATABASE_URL: z.url().default("postgresql://autrilo:autrilo@127.0.0.1:5432/autrilo"),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),
  DATABASE_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  REDIS_URL: z.url().default("redis://:autrilo@127.0.0.1:6379"),
  OTEL_SDK_DISABLED: booleanFromEnvironment,
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url().default("http://127.0.0.1:4318"),
  AUTH_STATE_ENCRYPTION_KEY: z
    .string()
    .min(32)
    .default("autrilo-development-auth-state-key-change-me"),
  SECRET_VAULT_MASTER_KEY: z
    .string()
    .min(32)
    .default("autrilo-development-vault-master-key-change-me"),
});

const apiEnvironmentSchema = commonEnvironmentSchema.extend({
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().positive().max(65_535).default(3000),
  SESSION_TTL_MS: z.coerce
    .number()
    .int()
    .min(300_000)
    .default(7 * 24 * 60 * 60_000),
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(100).max(1_000_000).default(3_000),
  AUTH_RATE_LIMIT_PER_15_MINUTES: z.coerce.number().int().min(5).max(10_000).default(50),
  ARTIFACT_SIGNING_KEY: z.string().min(32).default("autrilo-development-artifact-signing-key"),
  SECURE_COOKIES: booleanFromEnvironment,
  RUN_DISPATCH_INTERVAL_MS: z.coerce.number().int().min(250).default(1_000),
  RUN_DISPATCH_BATCH_SIZE: z.coerce.number().int().positive().max(1_000).default(50),
  ARTIFACT_STORE: z.enum(["object", "filesystem"]).default("object"),
  ARTIFACT_ROOT: z.string().min(1).default("./data/artifacts"),
  OBJECT_STORAGE_ENDPOINT: z.url().default("http://127.0.0.1:9000"),
  OBJECT_STORAGE_ACCESS_KEY: z.string().min(1).default("autrilo"),
  OBJECT_STORAGE_SECRET_KEY: z.string().min(1).default("autrilo-local-only"),
  OBJECT_STORAGE_BUCKET: z.string().min(3).max(63).default("autrilo-artifacts"),
  RECORDER_BROWSER_HEADLESS: trueByDefaultBoolean,
  RECORDER_BROWSER_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(30_000),
  RECORDER_SESSION_TTL_MS: z.coerce
    .number()
    .int()
    .min(60_000)
    .default(30 * 60_000),
  RECORDER_MAX_SESSIONS: z.coerce.number().int().positive().max(100).default(3),
});

const workerEnvironmentSchema = commonEnvironmentSchema.extend({
  WORKER_HEALTH_HOST: z.string().default("127.0.0.1"),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().max(65_535).default(3001),
  WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),
  WORKER_RUN_CONCURRENCY: z.coerce.number().int().positive().max(100).default(2),
  WORKER_BROWSER_HEADLESS: trueByDefaultBoolean,
  WORKER_BROWSER_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(30_000),
  WORKER_SCREENSHOT_MODE: z.enum(["off", "failures", "every-step"]).default("every-step"),
  ARTIFACT_STORE: z.enum(["object", "filesystem"]).default("object"),
  ARTIFACT_ROOT: z.string().min(1).default("./data/artifacts"),
  OBJECT_STORAGE_ENDPOINT: z.url().default("http://127.0.0.1:9000"),
  OBJECT_STORAGE_ACCESS_KEY: z.string().min(1).default("autrilo"),
  OBJECT_STORAGE_SECRET_KEY: z.string().min(1).default("autrilo-local-only"),
  OBJECT_STORAGE_BUCKET: z
    .string()
    .min(3)
    .max(63)
    .regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/)
    .default("autrilo-artifacts"),
});

export type ApiConfig = ReturnType<typeof loadApiConfig>;
export type WorkerConfig = ReturnType<typeof loadWorkerConfig>;

export function loadApiConfig(environment: NodeJS.ProcessEnv = process.env) {
  const parsed = apiEnvironmentSchema.parse(environment);
  assertProductionKeys(parsed.NODE_ENV, {
    AUTH_STATE_ENCRYPTION_KEY: parsed.AUTH_STATE_ENCRYPTION_KEY,
    SECRET_VAULT_MASTER_KEY: parsed.SECRET_VAULT_MASTER_KEY,
    ARTIFACT_SIGNING_KEY: parsed.ARTIFACT_SIGNING_KEY,
  });

  return {
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
    databasePoolMax: parsed.DATABASE_POOL_MAX,
    databaseConnectionTimeoutMs: parsed.DATABASE_CONNECTION_TIMEOUT_MS,
    redisUrl: parsed.REDIS_URL,
    telemetryDisabled: parsed.OTEL_SDK_DISABLED,
    telemetryEndpoint: parsed.OTEL_EXPORTER_OTLP_ENDPOINT,
    authStateEncryptionKey: parsed.AUTH_STATE_ENCRYPTION_KEY,
    secretVaultMasterKey: parsed.SECRET_VAULT_MASTER_KEY,
    host: parsed.API_HOST,
    port: parsed.API_PORT,
    sessionTtlMs: parsed.SESSION_TTL_MS,
    apiRateLimitPerMinute: parsed.API_RATE_LIMIT_PER_MINUTE,
    authRateLimitPer15Minutes: parsed.AUTH_RATE_LIMIT_PER_15_MINUTES,
    artifactSigningKey: parsed.ARTIFACT_SIGNING_KEY,
    secureCookies: parsed.NODE_ENV === "production" || parsed.SECURE_COOKIES,
    runDispatchIntervalMs: parsed.RUN_DISPATCH_INTERVAL_MS,
    runDispatchBatchSize: parsed.RUN_DISPATCH_BATCH_SIZE,
    artifactStore: parsed.ARTIFACT_STORE,
    artifactRoot: parsed.ARTIFACT_ROOT,
    objectStorageEndpoint: parsed.OBJECT_STORAGE_ENDPOINT,
    objectStorageAccessKey: parsed.OBJECT_STORAGE_ACCESS_KEY,
    objectStorageSecretKey: parsed.OBJECT_STORAGE_SECRET_KEY,
    objectStorageBucket: parsed.OBJECT_STORAGE_BUCKET,
    recorderBrowserHeadless: parsed.RECORDER_BROWSER_HEADLESS,
    recorderBrowserTimeoutMs: parsed.RECORDER_BROWSER_TIMEOUT_MS,
    recorderSessionTtlMs: parsed.RECORDER_SESSION_TTL_MS,
    recorderMaxSessions: parsed.RECORDER_MAX_SESSIONS,
  } as const;
}

export function loadWorkerConfig(environment: NodeJS.ProcessEnv = process.env) {
  const parsed = workerEnvironmentSchema.parse(environment);
  assertProductionKeys(parsed.NODE_ENV, {
    AUTH_STATE_ENCRYPTION_KEY: parsed.AUTH_STATE_ENCRYPTION_KEY,
    SECRET_VAULT_MASTER_KEY: parsed.SECRET_VAULT_MASTER_KEY,
  });

  return {
    nodeEnv: parsed.NODE_ENV,
    logLevel: parsed.LOG_LEVEL,
    databaseUrl: parsed.DATABASE_URL,
    databasePoolMax: parsed.DATABASE_POOL_MAX,
    databaseConnectionTimeoutMs: parsed.DATABASE_CONNECTION_TIMEOUT_MS,
    redisUrl: parsed.REDIS_URL,
    telemetryDisabled: parsed.OTEL_SDK_DISABLED,
    telemetryEndpoint: parsed.OTEL_EXPORTER_OTLP_ENDPOINT,
    authStateEncryptionKey: parsed.AUTH_STATE_ENCRYPTION_KEY,
    secretVaultMasterKey: parsed.SECRET_VAULT_MASTER_KEY,
    healthHost: parsed.WORKER_HEALTH_HOST,
    healthPort: parsed.WORKER_HEALTH_PORT,
    heartbeatIntervalMs: parsed.WORKER_HEARTBEAT_INTERVAL_MS,
    runConcurrency: parsed.WORKER_RUN_CONCURRENCY,
    browserHeadless: parsed.WORKER_BROWSER_HEADLESS,
    browserTimeoutMs: parsed.WORKER_BROWSER_TIMEOUT_MS,
    screenshotMode: parsed.WORKER_SCREENSHOT_MODE,
    artifactStore: parsed.ARTIFACT_STORE,
    artifactRoot: parsed.ARTIFACT_ROOT,
    objectStorageEndpoint: parsed.OBJECT_STORAGE_ENDPOINT,
    objectStorageAccessKey: parsed.OBJECT_STORAGE_ACCESS_KEY,
    objectStorageSecretKey: parsed.OBJECT_STORAGE_SECRET_KEY,
    objectStorageBucket: parsed.OBJECT_STORAGE_BUCKET,
  } as const;
}

function assertProductionKeys(
  environment: "development" | "test" | "production",
  keys: Record<string, string>,
) {
  if (environment !== "production") return;
  for (const [name, value] of Object.entries(keys)) {
    if (value.includes("development") || value.includes("replace-with")) {
      throw new Error(`${name} must be replaced before production startup`);
    }
  }
}
