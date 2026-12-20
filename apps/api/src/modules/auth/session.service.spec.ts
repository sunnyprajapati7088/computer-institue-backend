import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { AppConfig } from '../../config/app-config.js';
import type { Env } from '../../config/env.schema.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { hashSessionToken, SessionService } from './session.service.js';

const env = (overrides: Partial<Env> = {}) =>
  new AppConfig({
    NODE_ENV: 'test',
    SESSION_TTL_DAYS: 1,
    SESSION_REMEMBER_DAYS: 30,
    ...overrides,
  } as Env);

function setup(config = env()) {
  const prisma = {
    session: {
      create: vi.fn().mockResolvedValue({ id: 'sess-1' }),
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return {
    prisma,
    svc: new SessionService(prisma as unknown as PrismaService, config),
  };
}

describe('SessionService', () => {
  const now = new Date('2026-12-12T10:00:00Z');

  it('hashes tokens with SHA-256 (hex)', () => {
    const expected = createHash('sha256').update('abc').digest('hex');
    expect(hashSessionToken('abc')).toBe(expected);
    expect(hashSessionToken('abc')).toHaveLength(64);
  });

  it('creates a 32-byte random token and stores only its hash', async () => {
    const { svc, prisma } = setup();
    const s = await svc.create(
      'user-1',
      { ip: '1.2.3.4', userAgent: 'UA' },
      now,
    );
    expect(s.token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes base64url
    expect(Buffer.from(s.token, 'base64url')).toHaveLength(32);
    const data = prisma.session.create.mock.calls[0]![0].data;
    expect(data.tokenHash).toBe(hashSessionToken(s.token));
    expect(JSON.stringify(data)).not.toContain(s.token);
    expect(s.expiresAt.getTime() - now.getTime()).toBe(86_400_000);
    expect(s.remember).toBe(false);
  });

  it('uses SESSION_REMEMBER_DAYS for "remember me"', async () => {
    const { svc } = setup();
    const s = await svc.create('user-1', { remember: true }, now);
    expect(s.expiresAt.getTime() - now.getTime()).toBe(30 * 86_400_000);
  });

  it('never issues the same token twice', async () => {
    const { svc } = setup();
    const tokens = new Set<string>();
    for (let i = 0; i < 50; i++)
      tokens.add((await svc.create('u', {}, now)).token);
    expect(tokens.size).toBe(50);
  });

  it('validates by hash and rejects expired, unknown or oversized tokens', async () => {
    const { svc, prisma } = setup();
    const user = { id: 'u1', email: 'a@b.in', role: 'STUDENT' };
    prisma.session.findUnique.mockResolvedValueOnce({
      id: 's1',
      expiresAt: new Date(now.getTime() + 1000),
      lastSeenAt: now,
      user,
    });
    await expect(svc.validate('tok', now)).resolves.toEqual({
      ...user,
      sessionId: 's1',
    });
    expect(prisma.session.findUnique.mock.calls[0]![0].where).toEqual({
      tokenHash: hashSessionToken('tok'),
    });

    prisma.session.findUnique.mockResolvedValueOnce({
      id: 's1',
      expiresAt: now,
      lastSeenAt: now,
      user,
    });
    await expect(svc.validate('tok', now)).resolves.toBeNull();
    prisma.session.findUnique.mockResolvedValueOnce(null);
    await expect(svc.validate('tok', now)).resolves.toBeNull();
    await expect(svc.validate(undefined, now)).resolves.toBeNull();
    await expect(svc.validate('x'.repeat(200), now)).resolves.toBeNull();
  });

  it('revokes by token hash', async () => {
    const { svc, prisma } = setup();
    await svc.revoke('tok');
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({
      where: { tokenHash: hashSessionToken('tok') },
    });
  });

  it('rotate issues a new token and deletes the old session', async () => {
    const { svc, prisma } = setup();
    prisma.session.findUnique.mockResolvedValueOnce({
      id: 'old',
      userId: 'u1',
      remember: true,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const s = await svc.rotate('old-token');
    expect(s?.token).toBeDefined();
    expect(s?.remember).toBe(true);
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({
      where: { id: 'old' },
    });
  });

  it('cookie: httpOnly, SameSite=Lax, path /, Secure only in production', () => {
    const dev = setup().svc.cookieOptions();
    expect(dev).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
    });
    expect(
      setup(env({ NODE_ENV: 'production' })).svc.cookieOptions().secure,
    ).toBe(true);
  });

  it('session cookie has no expiry unless "remember me"', () => {
    const { svc } = setup();
    const res = { cookie: vi.fn() } as unknown as Response & {
      cookie: ReturnType<typeof vi.fn>;
    };
    svc.setCookie(res, {
      token: 't',
      sessionId: 's',
      expiresAt: now,
      remember: false,
    });
    expect(res.cookie.mock.calls[0]![2]).not.toHaveProperty('expires');
    svc.setCookie(res, {
      token: 't',
      sessionId: 's',
      expiresAt: now,
      remember: true,
    });
    expect(res.cookie.mock.calls[1]![0]).toBe('vc_session');
    expect(res.cookie.mock.calls[1]![2]).toMatchObject({
      expires: now,
      httpOnly: true,
    });
  });
});
