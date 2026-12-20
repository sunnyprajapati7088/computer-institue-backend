import { randomUUID } from 'node:crypto';
import { OTP_RULES } from '@vc/shared';
import { toApiError } from '../../common/filters/all-exceptions.filter.js';
import { AppConfig } from '../../config/app-config.js';
import type { Env } from '../../config/env.schema.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  OtpService,
  generateOtp,
  hashOtp,
  otpError,
  type OtpPurpose,
} from './otp.service.js';

interface Row {
  id: string;
  email: string;
  purpose: OtpPurpose;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  usedAt: Date | null;
  createdAt: Date;
}

/** Minimal in-memory stand-in for prisma.otpCode (only what OtpService uses). */
function fakePrisma() {
  const rows: Row[] = [];
  const match = (r: Row, w: Partial<Row>) =>
    (!w.email || r.email === w.email) &&
    (!w.purpose || r.purpose === w.purpose);
  // Like Prisma: callers get a copy, not the stored row.
  const snapshot = (r: Row | undefined) => (r ? { ...r } : null);
  const otpCode = {
    findFirst: ({ where }: { where: Partial<Row> }) =>
      Promise.resolve(
        snapshot(
          rows
            .filter((r) => match(r, where))
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0],
        ),
      ),
    deleteMany: ({ where }: { where: Partial<Row> }) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--)
        if (match(rows[i]!, where)) rows.splice(i, 1);
      return Promise.resolve({ count: before - rows.length });
    },
    create: ({ data }: { data: Omit<Row, 'id' | 'attempts' | 'usedAt'> }) => {
      const row: Row = { id: randomUUID(), attempts: 0, usedAt: null, ...data };
      rows.push(row);
      return Promise.resolve(row);
    },
    updateMany: ({
      where,
      data,
    }: {
      where: { id: string; usedAt: null; attempts: { lt: number } };
      data: { attempts?: { increment: number }; usedAt?: Date };
    }) => {
      const r = rows.find(
        (x) =>
          x.id === where.id &&
          x.usedAt === null &&
          x.attempts < where.attempts.lt,
      );
      if (!r) return Promise.resolve({ count: 0 });
      if (data.attempts) r.attempts += data.attempts.increment;
      if (data.usedAt) r.usedAt = data.usedAt;
      return Promise.resolve({ count: 1 });
    },
  };
  const prisma = {
    otpCode,
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  return { rows, prisma: prisma as unknown as PrismaService };
}

const config = new AppConfig({
  NODE_ENV: 'test',
  AADHAAR_ENC_KEY: Buffer.alloc(32, 3).toString('base64'),
} as Env);

function setup() {
  const { rows, prisma } = fakePrisma();
  return { rows, otp: new OtpService(prisma, config) };
}

const EMAIL = 'student@example.test';
const t0 = new Date('2026-12-13T10:00:00Z');
const at = (sec: number) => new Date(t0.getTime() + sec * 1000);
const wrongOf = (code: string) =>
  String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('OTP codes', () => {
  it('generates 6 digits with leading zeros possible', () => {
    for (let i = 0; i < 200; i++) expect(generateOtp()).toMatch(/^\d{6}$/);
  });

  it('stores only an HMAC bound to purpose + email', async () => {
    const { otp, rows } = setup();
    const { code, expiresAt } = await otp.issue(EMAIL, 'REGISTER', t0);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(rows[0]!.codeHash).toBe(
      hashOtp(config.otpHashKey, 'REGISTER', EMAIL, code),
    );
    expect(hashOtp(config.otpHashKey, 'RESET_PASSWORD', EMAIL, code)).not.toBe(
      rows[0]!.codeHash,
    );
    expect(
      hashOtp(config.otpHashKey, 'REGISTER', 'x@example.test', code),
    ).not.toBe(rows[0]!.codeHash);
    expect(expiresAt.getTime() - t0.getTime()).toBe(
      OTP_RULES.expiresMinutes * 60_000,
    );
  });

  it('accepts the right code once when consumed; verify-only does not use it up', async () => {
    const { otp } = setup();
    const { code } = await otp.issue(EMAIL, 'RESET_PASSWORD', t0);
    expect(
      await otp.check(EMAIL, 'RESET_PASSWORD', code, { consume: false }, at(5)),
    ).toBe('ok');
    expect(
      await otp.check(EMAIL, 'RESET_PASSWORD', code, { consume: false }, at(6)),
    ).toBe('ok');
    expect(
      await otp.check(EMAIL, 'RESET_PASSWORD', code, { consume: true }, at(7)),
    ).toBe('ok');
    expect(
      await otp.check(EMAIL, 'RESET_PASSWORD', code, { consume: true }, at(8)),
    ).toBe('dead');
    expect(
      await otp.check(EMAIL, 'REGISTER', code, { consume: true }, at(8)),
    ).toBe('dead');
  });

  it('expires after 10 minutes', async () => {
    const { otp } = setup();
    const { code } = await otp.issue(EMAIL, 'REGISTER', t0);
    expect(
      await otp.check(EMAIL, 'REGISTER', code, { consume: false }, at(599)),
    ).toBe('ok');
    expect(
      await otp.check(EMAIL, 'REGISTER', code, { consume: true }, at(600)),
    ).toBe('dead');
  });

  it('kills the code on the 5th wrong attempt (even the right code fails afterwards)', async () => {
    const { otp, rows } = setup();
    const { code } = await otp.issue(EMAIL, 'REGISTER', t0);
    const wrong = wrongOf(code);
    for (let i = 1; i < OTP_RULES.maxAttempts; i++)
      expect(
        await otp.check(EMAIL, 'REGISTER', wrong, { consume: true }, at(i)),
      ).toBe('wrong');
    expect(
      await otp.check(EMAIL, 'REGISTER', wrong, { consume: true }, at(9)),
    ).toBe('dead');
    expect(rows[0]!.attempts).toBe(OTP_RULES.maxAttempts);
    expect(
      await otp.check(EMAIL, 'REGISTER', code, { consume: true }, at(10)),
    ).toBe('dead');
  });

  it('refuses a new code within 60 s (429 + Retry-After), then only the newest code works', async () => {
    const { otp, rows } = setup();
    const first = await otp.issue(EMAIL, 'REGISTER', t0);
    const err = await otp
      .issue(EMAIL, 'REGISTER', at(20))
      .catch((e: unknown) => e);
    const { status, body } = toApiError(err, true);
    expect([status, body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect((err as { retryAfterSec?: number }).retryAfterSec).toBe(40);
    expect(await otp.resendWaitSec(EMAIL, 'REGISTER', at(59.5))).toBe(1);
    expect(await otp.resendWaitSec(EMAIL, 'REGISTER', at(60))).toBe(0);
    // Another purpose has its own interval.
    await expect(
      otp.issue(EMAIL, 'RESET_PASSWORD', at(20)),
    ).resolves.toBeDefined();

    const second = await otp.issue(EMAIL, 'REGISTER', at(61));
    expect(rows.filter((r) => r.purpose === 'REGISTER')).toHaveLength(1);
    if (first.code !== second.code)
      expect(
        await otp.check(
          EMAIL,
          'REGISTER',
          first.code,
          { consume: false },
          at(62),
        ),
      ).toBe('wrong');
    expect(
      await otp.check(
        EMAIL,
        'REGISTER',
        second.code,
        { consume: true },
        at(63),
      ),
    ).toBe('ok');
  });

  it('unknown email → dead; errors are 422 on fields.code', async () => {
    const { otp } = setup();
    expect(
      await otp.check('nobody@example.test', 'REGISTER', '123456', {
        consume: true,
      }),
    ).toBe('dead');
    const wrong = toApiError(otpError('wrong'), true);
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.fields?.code).toMatch(/not correct/);
    expect(toApiError(otpError('dead'), true).body.error.fields?.code).toMatch(
      /request a new code/,
    );
  });
});
