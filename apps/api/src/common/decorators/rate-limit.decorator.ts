import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export interface RateLimitOptions {
  /** Bucket name, e.g. "login". The client IP is appended, or use a function for a custom key. */
  key: string | ((req: Request) => string);
  /** Max requests per window. */
  limit: number;
  windowSec: number;
}

export const RATE_LIMIT_KEY = 'vc:rateLimit';
/** Fixed-window limit backed by the rate_limits table; over the limit → 429 RATE_LIMITED with Retry-After. */
export const RateLimit = (options: RateLimitOptions | RateLimitOptions[]) =>
  SetMetadata(RATE_LIMIT_KEY, Array.isArray(options) ? options : [options]);
