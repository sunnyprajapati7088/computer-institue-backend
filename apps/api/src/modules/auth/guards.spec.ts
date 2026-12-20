import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppConfig } from '../../config/app-config.js';
import type { Env } from '../../config/env.schema.js';
import { ROLES_KEY } from '../../common/decorators/roles.decorator.js';
import { toApiError } from '../../common/filters/all-exceptions.filter.js';
import { CsrfGuard } from './csrf.guard.js';
import { CsrfService } from './csrf.service.js';
import { RolesGuard } from './roles.guard.js';

const TOKEN = 'a'.repeat(43);

function ctx(req: Record<string, unknown>): ExecutionContext {
  const full = {
    cookies: {},
    get: (h: string) =>
      (req.headers as Record<string, string> | undefined)?.[h],
    ...req,
  };
  return {
    switchToHttp: () => ({ getRequest: () => full, getResponse: () => ({}) }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

const errorOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return toApiError(e, true);
  }
  throw new Error('expected an error');
};

describe('CsrfGuard', () => {
  const reflector = new Reflector();
  const guard = new CsrfGuard(
    new CsrfService(new AppConfig({ NODE_ENV: 'test' } as Env)),
    reflector,
  );
  const user = { id: 'u', email: 'e', role: 'STUDENT', sessionId: 's' };

  it('ignores safe methods and anonymous requests', () => {
    expect(guard.canActivate(ctx({ method: 'GET', user }))).toBe(true);
    expect(guard.canActivate(ctx({ method: 'POST' }))).toBe(true);
  });

  it('checks anonymous requests on @RequireCsrf() routes', () => {
    const spy = vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true);
    try {
      expect(
        errorOf(() => guard.canActivate(ctx({ method: 'POST' }))).status,
      ).toBe(403);
      expect(
        guard.canActivate(
          ctx({
            method: 'POST',
            cookies: { vc_csrf: TOKEN },
            headers: { 'x-csrf-token': TOKEN },
          }),
        ),
      ).toBe(true);
      expect(guard.canActivate(ctx({ method: 'GET' }))).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('accepts a matching cookie + header', () => {
    expect(
      guard.canActivate(
        ctx({
          method: 'POST',
          user,
          cookies: { vc_csrf: TOKEN },
          headers: { 'x-csrf-token': TOKEN },
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['missing header', { vc_csrf: TOKEN }, {}],
    ['missing cookie', {}, { 'x-csrf-token': TOKEN }],
    ['mismatch', { vc_csrf: TOKEN }, { 'x-csrf-token': 'b'.repeat(43) }],
  ])('rejects %s with 403 CSRF_FAILED', (_name, cookies, headers) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const { status, body } = errorOf(() =>
        guard.canActivate(ctx({ method, user, cookies, headers })),
      );
      expect(status).toBe(403);
      expect(body.error.code).toBe('CSRF_FAILED');
    }
  });
});

describe('RolesGuard', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);
  const withRoles = (roles?: string[]) =>
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(roles);

  afterEach(() => vi.restoreAllMocks());

  it('allows routes without @Roles()', () => {
    withRoles(undefined);
    expect(guard.canActivate(ctx({ user: { role: 'STUDENT' } }))).toBe(true);
  });

  it('allows a listed role and forbids others', () => {
    withRoles(['ADMIN', 'STAFF']);
    expect(guard.canActivate(ctx({ user: { role: 'STAFF' } }))).toBe(true);
    const { status, body } = errorOf(() =>
      guard.canActivate(ctx({ user: { role: 'STUDENT' } })),
    );
    expect([status, body.error.code]).toEqual([403, 'FORBIDDEN']);
  });

  it('answers 401 when there is no user', () => {
    withRoles(['ADMIN']);
    expect(errorOf(() => guard.canActivate(ctx({}))).body.error.code).toBe(
      'UNAUTHENTICATED',
    );
  });

  it('reads the roles metadata key', () => {
    const spy = withRoles(['ADMIN']);
    guard.canActivate(ctx({ user: { role: 'ADMIN' } }));
    expect(spy.mock.calls[0]![0]).toBe(ROLES_KEY);
  });
});
