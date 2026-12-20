import { Injectable } from '@nestjs/common';
import type { CookieOptions, Response } from 'express';
import { AppConfig } from '../../config/app-config.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUser } from '../../common/auth-user.js';
import { randomToken, sha256Hex } from '../../common/crypto/tokens.js';
import { SESSION_COOKIE } from './auth.constants.js';

const DAY_MS = 86_400_000;
/** Don't write last_seen_at on every request. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export interface CreateSessionOptions {
  remember?: boolean;
  ip?: string;
  userAgent?: string;
}

export interface IssuedSession {
  /** Opaque token for the cookie. Only its SHA-256 is stored. */
  token: string;
  sessionId: string;
  expiresAt: Date;
  remember: boolean;
}

/** SHA-256 hex of a session token, the only form stored in the database. */
export const hashSessionToken = (token: string): string => sha256Hex(token);

/** Opaque server-side sessions in the `sessions` table, carried in the httpOnly `vc_session` cookie. */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  ttlMs(remember: boolean): number {
    const days = remember
      ? this.config.env.SESSION_REMEMBER_DAYS
      : this.config.env.SESSION_TTL_DAYS;
    return days * DAY_MS;
  }

  async create(
    userId: string,
    opts: CreateSessionOptions = {},
    now = new Date(),
  ): Promise<IssuedSession> {
    const token = randomToken(32);
    const remember = opts.remember ?? false;
    const expiresAt = new Date(now.getTime() + this.ttlMs(remember));
    const session = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: hashSessionToken(token),
        expiresAt,
        remember,
        ip: opts.ip?.slice(0, 64),
        userAgent: opts.userAgent?.slice(0, 300),
      },
      select: { id: true },
    });
    return { token, sessionId: session.id, expiresAt, remember };
  }

  /** Returns the user for a valid, unexpired token; otherwise null. */
  async validate(
    token: string | undefined,
    now = new Date(),
  ): Promise<AuthUser | null> {
    if (!token || token.length > 128) return null;
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        id: true,
        expiresAt: true,
        lastSeenAt: true,
        user: { select: { id: true, email: true, role: true } },
      },
    });
    if (!session || session.expiresAt <= now) return null;
    if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.session
        .update({ where: { id: session.id }, data: { lastSeenAt: now } })
        .catch(() => undefined);
    }
    return {
      id: session.user.id,
      email: session.user.email,
      role: session.user.role,
      sessionId: session.id,
    };
  }

  async revoke(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashSessionToken(token) },
    });
  }

  async revokeById(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  /** Ends every session of a user (password change/reset), optionally keeping one. */
  async revokeAllForUser(
    userId: string,
    exceptSessionId?: string,
  ): Promise<number> {
    const { count } = await this.prisma.session.deleteMany({
      where: {
        userId,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
    });
    return count;
  }

  /** New token for the same user (after login or privilege change), old one revoked. Prevents session fixation. */
  async rotate(
    oldToken: string,
    opts: CreateSessionOptions = {},
  ): Promise<IssuedSession | null> {
    const old = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(oldToken) },
    });
    if (!old || old.expiresAt <= new Date()) return null;
    const issued = await this.create(old.userId, {
      remember: old.remember,
      ...opts,
    });
    await this.revokeById(old.id);
    return issued;
  }

  cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.isProduction,
      sameSite: 'lax',
      path: '/',
    };
  }

  /** "Remember me" → persistent cookie; otherwise a browser-session cookie (server expiry still applies). */
  setCookie(res: Response, session: IssuedSession): void {
    res.cookie(SESSION_COOKIE, session.token, {
      ...this.cookieOptions(),
      ...(session.remember ? { expires: session.expiresAt } : {}),
    });
  }

  clearCookie(res: Response): void {
    // Explicit Max-Age=0 (and an Expires in the past) so every browser drops it at once.
    res.cookie(SESSION_COOKIE, '', { ...this.cookieOptions(), maxAge: 0 });
  }

  /** Deletes expired sessions; returns how many. */
  async deleteExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.session.deleteMany({
      where: { expiresAt: { lte: now } },
    });
    return count;
  }
}
