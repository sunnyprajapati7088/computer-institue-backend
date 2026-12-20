import { randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { OTP_RULES } from '@vc/shared';
import { hmacHex } from '../../common/crypto/ip-hash.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { AppConfig } from '../../config/app-config.js';
import type { OtpPurpose } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export type { OtpPurpose };

export const OTP_TTL_MS = OTP_RULES.expiresMinutes * 60_000;
export const OTP_RESEND_MS = OTP_RULES.resendAfterSeconds * 1000;

/** 6 random digits (crypto.randomInt), leading zeros kept. */
export function generateOtp(): string {
  return String(randomInt(0, 10 ** OTP_RULES.digits)).padStart(
    OTP_RULES.digits,
    '0',
  );
}

/** HMAC-SHA256 hex bound to purpose and email, so a hash is useless for any other account or flow. */
export function hashOtp(
  key: Buffer,
  purpose: OtpPurpose,
  email: string,
  code: string,
): string {
  return hmacHex(key, `${purpose}:${email.toLowerCase()}:${code}`);
}

function sameHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb);
}

export type OtpCheck =
  | 'ok'
  | 'wrong' // wrong code, attempts left
  | 'dead'; // missing, used, expired, or too many wrong attempts: a new code is needed

export interface IssuedOtp {
  code: string;
  expiresAt: Date;
}

/**
 * One-time email codes (otp_codes). Only a hash is stored; the newest code per email + purpose is the
 * only valid one; 10-minute expiry; 5 wrong attempts kill it; a new code no sooner than 60 s after the last.
 */
@Injectable()
export class OtpService {
  private readonly key: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    config: AppConfig,
  ) {
    this.key = config.otpHashKey;
  }

  private newest(email: string, purpose: OtpPurpose) {
    return this.prisma.otpCode.findFirst({
      where: { email, purpose },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Seconds until a new code may be sent (0 = now). */
  async resendWaitSec(
    email: string,
    purpose: OtpPurpose,
    now = new Date(),
  ): Promise<number> {
    const last = await this.newest(email, purpose);
    if (!last) return 0;
    const waitMs = last.createdAt.getTime() + OTP_RESEND_MS - now.getTime();
    return waitMs > 0 ? Math.ceil(waitMs / 1000) : 0;
  }

  /**
   * Creates a new code (older codes for the same email + purpose are deleted, so only this one works).
   * 429 RATE_LIMITED with Retry-After when the previous code is younger than OTP_RULES.resendAfterSeconds.
   */
  async issue(
    email: string,
    purpose: OtpPurpose,
    now = new Date(),
  ): Promise<IssuedOtp> {
    const wait = await this.resendWaitSec(email, purpose, now);
    if (wait > 0)
      throw ApiException.rateLimited(
        `Please wait ${wait} seconds before requesting a new code.`,
        wait,
      );
    const code = generateOtp();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
    await this.prisma.$transaction([
      this.prisma.otpCode.deleteMany({ where: { email, purpose } }),
      this.prisma.otpCode.create({
        data: {
          email,
          purpose,
          codeHash: hashOtp(this.key, purpose, email, code),
          expiresAt,
          createdAt: now,
        },
      }),
    ]);
    return { code, expiresAt };
  }

  /** Removes every code for this email + purpose (e.g. the email could not be sent). */
  async discard(email: string, purpose: OtpPurpose): Promise<void> {
    await this.prisma.otpCode.deleteMany({ where: { email, purpose } });
  }

  /**
   * Checks a code against the newest one. A wrong guess counts an attempt atomically; the 5th wrong
   * guess kills the code. With `consume`, a correct code is marked used (single use, race-safe).
   */
  async check(
    email: string,
    purpose: OtpPurpose,
    code: string,
    opts: { consume: boolean },
    now = new Date(),
  ): Promise<OtpCheck> {
    const row = await this.newest(email, purpose);
    if (
      !row ||
      row.usedAt ||
      row.expiresAt <= now ||
      row.attempts >= OTP_RULES.maxAttempts
    ) {
      return 'dead';
    }
    if (!sameHex(row.codeHash, hashOtp(this.key, purpose, email, code))) {
      const { count } = await this.prisma.otpCode.updateMany({
        where: {
          id: row.id,
          usedAt: null,
          attempts: { lt: OTP_RULES.maxAttempts },
        },
        data: { attempts: { increment: 1 } },
      });
      if (count === 0) return 'dead';
      return row.attempts + 1 >= OTP_RULES.maxAttempts ? 'dead' : 'wrong';
    }
    if (opts.consume) {
      const { count } = await this.prisma.otpCode.updateMany({
        where: {
          id: row.id,
          usedAt: null,
          attempts: { lt: OTP_RULES.maxAttempts },
        },
        data: { usedAt: now },
      });
      if (count === 0) return 'dead';
    }
    return 'ok';
  }
}

/** 422 for a failed check: field `code`, with a message that says what to do next. */
export function otpError(result: Exclude<OtpCheck, 'ok'>): ApiException {
  const message =
    result === 'wrong'
      ? 'The code is not correct. Please check the email and try again.'
      : 'This code has expired or was tried too many times. Please request a new code.';
  return new ApiException('VALIDATION_FAILED', message, { code: message });
}
