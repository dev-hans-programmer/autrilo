import { trace } from "@opentelemetry/api";
import pino, { type Logger, type LoggerOptions } from "pino";

export type LogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";

const redactedPaths = [
  "password",
  "token",
  "authorization",
  "cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "request.headers.authorization",
  "request.headers.cookie",
  "*.password",
  "*.token",
];

export function createLogger(options: {
  serviceName: string;
  level?: LogLevel | undefined;
  environment?: string | undefined;
}): Logger {
  const loggerOptions: LoggerOptions = {
    level: options.level ?? "info",
    base: {
      service: options.serviceName,
      environment: options.environment ?? "development",
    },
    formatters: {
      level(label) {
        return { severity: label };
      },
    },
    mixin() {
      const spanContext = trace.getActiveSpan()?.spanContext();

      if (!spanContext) {
        return {};
      }

      return {
        trace_id: spanContext.traceId,
        span_id: spanContext.spanId,
      };
    },
    redact: {
      paths: redactedPaths,
      censor: "[REDACTED]",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  return pino(loggerOptions);
}
