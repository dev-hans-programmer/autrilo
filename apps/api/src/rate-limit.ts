import type { RequestHandler } from "express";
import { Redis } from "ioredis";

export class DistributedRateLimiter {
  private readonly redis: Redis;

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  }

  middleware(options: {
    prefix: string;
    limit: number | ((request: Parameters<RequestHandler>[0]) => Promise<number> | number);
    windowSeconds: number;
    key: (request: Parameters<RequestHandler>[0]) => string;
    failClosed?: boolean;
    message?: string;
  }): RequestHandler {
    return async (request, response, next) => {
      try {
        const limit =
          typeof options.limit === "number" ? options.limit : await options.limit(request);
        const bucket = Math.floor(Date.now() / (options.windowSeconds * 1_000));
        const key = `autrilo:rate:${options.prefix}:${options.key(request)}:${bucket}`;
        const count = await this.redis.incr(key);
        if (count === 1) await this.redis.expire(key, options.windowSeconds + 1);
        response.setHeader("RateLimit-Limit", String(limit));
        response.setHeader("RateLimit-Remaining", String(Math.max(0, limit - count)));
        response.setHeader("RateLimit-Reset", String((bucket + 1) * options.windowSeconds));
        if (count > limit) {
          response.setHeader("Retry-After", String(options.windowSeconds));
          response.status(429).json({
            error: {
              code: "RATE_LIMITED",
              message: options.message ?? "Request quota exceeded",
              requestId: String(request.id),
            },
          });
          return;
        }
        next();
      } catch (error) {
        if (options.failClosed) {
          next(error);
        } else {
          // General reads remain available; readiness still reports Redis failures.
          next();
        }
      }
    };
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}
