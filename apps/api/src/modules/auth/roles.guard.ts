import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@vc/shared';
import type { Request } from 'express';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';

/** Global, after SessionGuard: enforces @Roles(...). Routes without @Roles() are open to any signed-in user. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (!roles?.length) return true;
    const user = ctx.switchToHttp().getRequest<Request>().user;
    if (!user)
      throw new ApiException('UNAUTHENTICATED', 'Please log in to continue.');
    if (!roles.includes(user.role))
      throw new ApiException(
        'FORBIDDEN',
        'You do not have access to this page.',
      );
    return true;
  }
}
