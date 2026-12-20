import { HttpException, HttpStatus } from '@nestjs/common';
import type { ApiError, ApiErrorCode } from '@vc/shared';

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  BAD_REQUEST: HttpStatus.BAD_REQUEST,
  VALIDATION_FAILED: HttpStatus.UNPROCESSABLE_ENTITY,
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  CONFLICT: HttpStatus.CONFLICT,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  PAYLOAD_TOO_LARGE: HttpStatus.PAYLOAD_TOO_LARGE,
  UNSUPPORTED_MEDIA: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
  CSRF_FAILED: HttpStatus.FORBIDDEN,
  INTERNAL: HttpStatus.INTERNAL_SERVER_ERROR,
};

/** Throw this to answer with the shared ApiError shape `{ error: { code, message, fields? } }`. */
export class ApiException extends HttpException {
  /** Sent as the Retry-After header (seconds) by AllExceptionsFilter, e.g. on 429. */
  retryAfterSec?: number;

  /** 429 RATE_LIMITED with a Retry-After header. */
  static rateLimited(message: string, retryAfterSec: number): ApiException {
    const e = new ApiException('RATE_LIMITED', message);
    e.retryAfterSec = Math.max(1, Math.ceil(retryAfterSec));
    return e;
  }

  constructor(
    code: ApiErrorCode,
    message: string,
    fields?: Record<string, string>,
    status: number = STATUS_BY_CODE[code],
  ) {
    const body: ApiError = {
      error: fields ? { code, message, fields } : { code, message },
    };
    super(body, status);
  }
}

/** Maps a bare HTTP status (from Nest/Express exceptions) to the closest ApiErrorCode. */
export function codeForStatus(status: number): ApiErrorCode {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 422:
      return 'VALIDATION_FAILED';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
    case 405:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 415:
      return 'UNSUPPORTED_MEDIA';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'INTERNAL';
  }
}

export function isApiErrorBody(body: unknown): body is ApiError {
  const e = (body as ApiError | undefined)?.error;
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof e.code === 'string' &&
    typeof e.message === 'string'
  );
}
