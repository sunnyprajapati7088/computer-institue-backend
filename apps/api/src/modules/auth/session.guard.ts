import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC } from '../../common/decorators/public.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { SESSION_COOKIE } from './auth.constants.js';
import { SessionService } from './session.service.js';

/** Global. Attaches `req.user` from the session cookie; non-@Public() routes need one (else 401). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    const user = await this.sessions.validate(token);
    if (user) req.user = user;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic || user) return true;
    throw new ApiException('UNAUTHENTICATED', 'Please log in to continue.');
  }
}
