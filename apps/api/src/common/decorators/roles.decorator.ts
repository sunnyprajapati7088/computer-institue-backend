import { SetMetadata } from '@nestjs/common';
import type { Role } from '@vc/shared';

export const ROLES_KEY = 'vc:roles';
/** Only these roles may call the route (checked by RolesGuard after SessionGuard). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
