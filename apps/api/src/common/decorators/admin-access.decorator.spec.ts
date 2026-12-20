import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { toApiError } from '../filters/all-exceptions.filter.js';
import { RolesGuard } from '../../modules/auth/roles.guard.js';
import { AdminOnly, StaffOrAdmin } from './admin-access.decorator.js';

@StaffOrAdmin()
class PanelController {
  list() {}
  @AdminOnly()
  exportCsv() {}
}

@AdminOnly()
class ContentController {
  edit() {}
}

const guard = new RolesGuard(new Reflector());
const ctx = (
  cls: object,
  handler: () => void,
  role?: string,
): ExecutionContext =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({
        user: role ? { id: 'u', email: 'e', role, sessionId: 's' } : undefined,
      }),
    }),
    getHandler: () => handler,
    getClass: () => cls,
  }) as unknown as ExecutionContext;

const statusOf = (c: ExecutionContext): number => {
  try {
    return guard.canActivate(c) ? 200 : 403;
  } catch (e) {
    return toApiError(e, true).status;
  }
};

describe('@StaffOrAdmin / @AdminOnly with RolesGuard', () => {
  const method = (cls: { prototype: object }, name: string) =>
    Reflect.get(cls.prototype, name) as () => void;
  const p = {
    list: method(PanelController, 'list'),
    exportCsv: method(PanelController, 'exportCsv'),
  };
  const c = { edit: method(ContentController, 'edit') };

  it('STAFF+ADMIN routes refuse students and anonymous users', () => {
    expect(statusOf(ctx(PanelController, p.list, 'ADMIN'))).toBe(200);
    expect(statusOf(ctx(PanelController, p.list, 'STAFF'))).toBe(200);
    expect(statusOf(ctx(PanelController, p.list, 'STUDENT'))).toBe(403);
    expect(statusOf(ctx(PanelController, p.list))).toBe(401);
  });

  it('a handler-level @AdminOnly() overrides the controller (STAFF → 403)', () => {
    expect(statusOf(ctx(PanelController, p.exportCsv, 'ADMIN'))).toBe(200);
    expect(statusOf(ctx(PanelController, p.exportCsv, 'STAFF'))).toBe(403);
    expect(statusOf(ctx(PanelController, p.exportCsv, 'STUDENT'))).toBe(403);
  });

  it('ADMIN_ONLY controllers refuse STAFF and students', () => {
    expect(statusOf(ctx(ContentController, c.edit, 'ADMIN'))).toBe(200);
    expect(statusOf(ctx(ContentController, c.edit, 'STAFF'))).toBe(403);
    expect(statusOf(ctx(ContentController, c.edit, 'STUDENT'))).toBe(403);
  });
});
