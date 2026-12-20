import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  /** When the current window ends; clients may retry after this. */
  resetAt: Date;
  retryAfterSec: number;
}

/** Start of the fixed window that contains `now` (aligned to the Unix epoch). */
export function windowStart(now: Date, windowSec: number): Date {
  const ms = windowSec * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

export function evaluate(
  count: number,
  limit: number,
  start: Date,
  windowSec: number,
  now: Date,
): RateLimitResult {
  const resetAt = new Date(start.getTime() + windowSec * 1000);
  return {
    allowed: count <= limit,
    count,
    limit,
    remaining: Math.max(0, limit - count),
    resetAt,
    retryAfterSec: Math.max(
      1,
      Math.ceil((resetAt.getTime() - now.getTime()) / 1000),
    ),
  };
}

/** Fixed-window rate limiter stored in Postgres (`rate_limits`), no Redis needed. */
@Injectable()
export class RateLimitService {
  constructor(private readonly prisma: PrismaService) {}

  /** Counts one hit for `key` and says whether it is within `limit` per `windowSec`. */
  async hit(
    key: string,
    limit: number,
    windowSec: number,
    now = new Date(),
  ): Promise<RateLimitResult> {
    const start = windowStart(now, windowSec);
    const rows = await this.prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "rate_limits" ("key", "window_start", "count") VALUES (${key}, ${start}, 1)
      ON CONFLICT ("key", "window_start") DO UPDATE SET "count" = "rate_limits"."count" + 1
      RETURNING "count"`;
    return evaluate(Number(rows[0]!.count), limit, start, windowSec, now);
  }

  /** Clears a key's current window, e.g. after a successful login. */
  async reset(key: string, windowSec: number, now = new Date()): Promise<void> {
    await this.prisma.rateLimit.deleteMany({
      where: { key, windowStart: windowStart(now, windowSec) },
    });
  }
}
