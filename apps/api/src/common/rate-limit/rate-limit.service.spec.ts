import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  evaluate,
  RateLimitService,
  windowStart,
} from './rate-limit.service.js';

describe('rate limit window logic', () => {
  it('aligns to fixed windows', () => {
    expect(
      windowStart(new Date('2026-12-12T10:07:42.123Z'), 60).toISOString(),
    ).toBe('2026-12-12T10:07:00.000Z');
    expect(
      windowStart(new Date('2026-12-12T10:07:42Z'), 900).toISOString(),
    ).toBe('2026-12-12T10:00:00.000Z');
    expect(
      windowStart(new Date('2026-12-12T10:59:59.999Z'), 3600).toISOString(),
    ).toBe('2026-12-12T10:00:00.000Z');
    expect(
      windowStart(new Date('2026-12-12T11:00:00Z'), 3600).toISOString(),
    ).toBe('2026-12-12T11:00:00.000Z');
  });

  it('allows up to the limit, then blocks with Retry-After to the window end', () => {
    const start = new Date('2026-12-12T10:00:00Z');
    const now = new Date('2026-12-12T10:00:45Z');
    expect(evaluate(5, 5, start, 60, now)).toMatchObject({
      allowed: true,
      remaining: 0,
    });
    const blocked = evaluate(6, 5, start, 60, now);
    expect(blocked).toMatchObject({
      allowed: false,
      remaining: 0,
      retryAfterSec: 15,
    });
    expect(blocked.resetAt.toISOString()).toBe('2026-12-12T10:01:00.000Z');
  });

  it('Retry-After is at least 1 second', () => {
    const start = new Date('2026-12-12T10:00:00Z');
    expect(
      evaluate(9, 1, start, 60, new Date('2026-12-12T10:00:59.999Z'))
        .retryAfterSec,
    ).toBe(1);
  });

  it('hit() upserts (key, window_start) and reads back the count', async () => {
    const $queryRaw = vi.fn().mockResolvedValue([{ count: 3 }]);
    const svc = new RateLimitService({ $queryRaw } as unknown as PrismaService);
    const now = new Date('2026-12-12T10:00:30Z');
    const r = await svc.hit('login:ip:1.1.1.1', 3, 60, now);
    expect(r).toMatchObject({ allowed: true, count: 3, remaining: 0 });
    const [sql, key, start] = $queryRaw.mock.calls[0]!;
    expect((sql as string[]).join('?')).toMatch(
      /ON CONFLICT \("key", "window_start"\) DO UPDATE/,
    );
    expect(key).toBe('login:ip:1.1.1.1');
    expect((start as Date).toISOString()).toBe('2026-12-12T10:00:00.000Z');
    $queryRaw.mockResolvedValueOnce([{ count: 4 }]);
    await expect(
      svc.hit('login:ip:1.1.1.1', 3, 60, now),
    ).resolves.toMatchObject({ allowed: false });
  });
});
