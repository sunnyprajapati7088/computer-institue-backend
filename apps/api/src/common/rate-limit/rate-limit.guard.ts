import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import {
  RATE_LIMIT_KEY,
  type RateLimitOptions,
} from '../decorators/rate-limit.decorator.js';
import { AppConfig } from '../../config/app-config.js';
import { ApiException } from '../errors/api-exception.js';
import { RateLimitService } from './rate-limit.service.js';

/** Global guard; only acts on routes with @RateLimit(). Runs before the session guard. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimitService,
    private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const rules = this.reflector.getAllAndOverride<
      RateLimitOptions[] | undefined
    >(RATE_LIMIT_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!rules?.length) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const res = ctx.switchToHttp().getResponse<Response>();
    for (const rule of rules) {
      const key =
        typeof rule.key === 'function'
          ? rule.key(req)
          : `${rule.key}:ip:${req.ip ?? 'unknown'}`;
      const limit = rule.limit * this.config.env.RATE_LIMIT_MULTIPLIER;
      const result = await this.limiter.hit(key, limit, rule.windowSec);
      res.setHeader('RateLimit-Limit', String(result.limit));
      res.setHeader('RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        throw new ApiException(
          'RATE_LIMITED',
          'Too many requests. Please wait and try again.',
        );
      }
    }
    return true;
  }
}
