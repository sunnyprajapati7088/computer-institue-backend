import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { REQUIRE_CSRF } from '../../common/decorators/require-csrf.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { CsrfService } from './csrf.service.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Global, after SessionGuard: POST/PUT/PATCH/DELETE with a session, and public forms marked
 * @RequireCsrf(), must carry an x-csrf-token matching the vc_csrf cookie.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly csrf: CsrfService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (SAFE.has(req.method)) return true;
    const required =
      !!req.user ||
      this.reflector.getAllAndOverride<boolean | undefined>(REQUIRE_CSRF, [
        ctx.getHandler(),
        ctx.getClass(),
      ]) === true;
    if (!required) return true;
    if (this.csrf.isValid(req)) return true;
    throw new ApiException(
      'CSRF_FAILED',
      'Security token missing or expired. Please reload the page and try again.',
    );
  }
}
