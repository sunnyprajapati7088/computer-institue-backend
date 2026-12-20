import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { API_PREFIX } from '@vc/shared';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import {
  AllExceptionsFilter,
  toApiError,
} from './common/filters/all-exceptions.filter.js';
import { ApiException } from './common/errors/api-exception.js';
import { requestLogger } from './common/middleware/request-logger.middleware.js';
import { ZodValidationPipe } from './common/pipes/zod-validation.pipe.js';
import { AppConfig } from './config/app-config.js';
import { CSRF_HEADER } from './modules/auth/auth.constants.js';

export const JSON_LIMIT = '100kb';

/** Body-parser errors happen before Nest's router; answer them in the ApiError shape too. */
const bodyParserErrors =
  (isProduction: boolean): ErrorRequestHandler =>
  (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const type = (err as { type?: string }).type;
    const mapped =
      type === 'entity.too.large'
        ? new ApiException(
            'PAYLOAD_TOO_LARGE',
            `Request body is larger than ${JSON_LIMIT}.`,
          )
        : type === 'entity.parse.failed'
          ? new ApiException('BAD_REQUEST', 'Request body is not valid JSON.')
          : err;
    const { status, body } = toApiError(mapped, isProduction);
    res.status(status).json(body);
  };

/**
 * Everything main.ts and the e2e tests share: prefix, security headers, cookies, body limit,
 * CORS, validation, error shape. The app must be created with `{ bodyParser: false }`.
 */
export function configureApp(app: INestApplication): NestExpressApplication {
  const server = app as NestExpressApplication;
  const config = app.get(AppConfig);
  const isProduction = config.isProduction;

  server.set('trust proxy', 1); // one proxy hop (Render / Vercel rewrite) → req.ip is the client
  server.disable('x-powered-by');
  server.setGlobalPrefix(API_PREFIX.replace(/^\//, ''));

  server.use(requestLogger);
  server.use(
    helmet({
      // JSON API: lock everything down; the API never serves HTML (Swagger UI is not mounted).
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      frameguard: { action: 'deny' },
      crossOriginResourcePolicy: { policy: 'same-site' },
      hsts: isProduction
        ? { maxAge: 31_536_000, includeSubDomains: true }
        : false,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  server.use(cookieParser());
  server.use(express.json({ limit: JSON_LIMIT }));
  server.use(express.urlencoded({ extended: false, limit: JSON_LIMIT }));
  server.use(bodyParserErrors(isProduction));

  // Browsers normally reach the API same-origin through the Next.js /api rewrite; CORS is for direct calls.
  server.enableCors({
    origin: config.env.WEB_ORIGIN,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', CSRF_HEADER],
    maxAge: 600,
  });

  server.useGlobalPipes(new ZodValidationPipe());
  server.useGlobalFilters(new AllExceptionsFilter(isProduction));
  server.enableShutdownHooks();
  return server;
}
