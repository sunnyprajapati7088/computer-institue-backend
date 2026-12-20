import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const logger = new Logger('HTTP');

/**
 * Logs method, path, status and duration. Deliberately no query string, body, IP, cookies or
 * user agent: those can hold personal data (emails, Aadhaar, tokens).
 * Path segments that look like IDs or tokens are replaced, e.g. /certificates/verify/:id.
 */
export function maskPath(url: string): string {
  const path = url.split('?')[0] ?? '';
  return path
    .split('/')
    .map((seg) =>
      /\d/.test(seg) && seg.length >= 6
        ? ':id'
        : seg.includes('@')
          ? ':email'
          : seg,
    )
    .join('/');
}

export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    logger.log(
      `${req.method} ${maskPath(req.originalUrl)} ${res.statusCode} ${ms.toFixed(1)}ms`,
    );
  });
  next();
}
