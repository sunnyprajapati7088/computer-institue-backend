import { applyDecorators } from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';
import type { Role } from '@vc/shared';
import { Roles } from './roles.decorator.js';

/**
 * Phase 6 ROLE MATRIX (packages/shared api.ts "Phase 6: admin panel").
 * Both decorators set the @Roles() metadata read by the global RolesGuard (handler wins over controller),
 * so a controller can be @StaffOrAdmin() and one handler in it @AdminOnly() (e.g. the CSV exports).
 * They also add `x-roles` to the OpenAPI operation so the document shows who may call it.
 */
export const STAFF_OR_ADMIN: readonly Role[] = ['ADMIN', 'STAFF'];
export const ADMIN_ONLY: readonly Role[] = ['ADMIN'];

/** STAFF and ADMIN accounts (students and anonymous users are refused). */
export const StaffOrAdmin = () =>
  applyDecorators(
    Roles(...STAFF_OR_ADMIN),
    ApiExtension('x-roles', [...STAFF_OR_ADMIN]),
  );

/** ADMIN accounts only: STAFF gets 403 FORBIDDEN. */
export const AdminOnly = () =>
  applyDecorators(
    Roles(...ADMIN_ONLY),
    ApiExtension('x-roles', [...ADMIN_ONLY]),
  );
