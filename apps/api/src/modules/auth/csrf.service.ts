import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfig } from '../../config/app-config.js';
import { randomToken, safeEqual } from '../../common/crypto/tokens.js';
import { CSRF_COOKIE, CSRF_HEADER } from './auth.constants.js';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Double-submit cookie: JS reads the `vc_csrf` cookie (or GET /auth/csrf) and echoes it in `x-csrf-token`. */
@Injectable()
export class CsrfService {
  constructor(private readonly config: AppConfig) {}

  /** Reuses a well-formed existing cookie so several open tabs keep working. */
  issue(req: Request, res: Response): string {
    const existing = req.cookies?.[CSRF_COOKIE] as string | undefined;
    const token =
      existing && TOKEN_RE.test(existing) ? existing : randomToken(32);
    res.cookie(CSRF_COOKIE, token, {
      httpOnly: false,
      secure: this.config.isProduction,
      sameSite: 'lax',
      path: '/',
    });
    return token;
  }

  isValid(req: Request): boolean {
    const cookie = req.cookies?.[CSRF_COOKIE] as string | undefined;
    const header = req.get(CSRF_HEADER);
    return !!cookie && TOKEN_RE.test(cookie) && safeEqual(cookie, header);
  }
}
