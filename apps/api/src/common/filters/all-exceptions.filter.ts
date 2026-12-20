import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { ApiError } from '@vc/shared';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import {
  ApiException,
  codeForStatus,
  isApiErrorBody,
} from '../errors/api-exception.js';

const GENERIC_500 = 'Something went wrong. Please try again.';

/** Converts any thrown value into `{ error: { code, message, fields? } }`. Never leaks stack traces or SQL. */
export function toApiError(
  exception: unknown,
  isProduction: boolean,
): { status: number; body: ApiError } {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const res = exception.getResponse();
    if (isApiErrorBody(res)) return { status, body: res };
    const raw =
      typeof res === 'string' ? res : (res as { message?: unknown }).message;
    const message =
      status >= 500 && isProduction
        ? GENERIC_500
        : Array.isArray(raw)
          ? raw.join('; ')
          : typeof raw === 'string'
            ? raw
            : exception.message;
    return {
      status,
      body: { error: { code: codeForStatus(status), message } },
    };
  }
  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    if (exception.code === 'P2002') {
      return {
        status: 409,
        body: {
          error: { code: 'CONFLICT', message: 'This record already exists.' },
        },
      };
    }
    if (exception.code === 'P2025') {
      return {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
      };
    }
  }
  const message =
    isProduction || !(exception instanceof Error)
      ? GENERIC_500
      : exception.message || GENERIC_500;
  return { status: 500, body: { error: { code: 'INTERNAL', message } } };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  constructor(private readonly isProduction: boolean) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const { status, body } = toApiError(exception, this.isProduction);
    if (status >= 500) {
      const err =
        exception instanceof Error ? exception : new Error(String(exception));
      this.logger.error(
        `${err.name}: ${err.message}`,
        this.isProduction ? undefined : err.stack,
      );
    }
    if (res.headersSent) return;
    res.setHeader('Cache-Control', 'no-store'); // never cache errors (overrides @Header on the route)
    if (exception instanceof ApiException && exception.retryAfterSec)
      res.setHeader('Retry-After', String(exception.retryAfterSec));
    res.status(status).json(body);
  }
}
