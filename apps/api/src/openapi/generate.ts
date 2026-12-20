/**
 * Writes apps/api/openapi.json from the controllers (no server, no database queries).
 * Run: npm run openapi
 */
import fs from 'node:fs';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { API_PREFIX } from '@vc/shared';
import { AppModule } from '../app.module.js';
import { configureApp } from '../app.setup.js';
import { loadDotEnv } from '../config/load-dotenv.js';
import { componentSchemas } from './schemas.js';

loadDotEnv();
// Generation never touches the database or secrets; placeholders let it run in CI without a .env.
process.env.DATABASE_URL ??= 'postgresql://openapi:openapi@localhost:1/openapi';
process.env.AADHAAR_ENC_KEY ??= Buffer.alloc(32).toString('base64');
process.env.CRON_SECRET ??= 'openapi-generation-only';

const app = await NestFactory.create(AppModule, {
  bodyParser: false,
  logger: ['error'],
});
configureApp(app);

const config = new DocumentBuilder()
  .setTitle('Vishal Computers Seohara API')
  .setDescription(
    [
      `All routes are under \`${API_PREFIX}\`. JSON only.`,
      'Errors always look like `{ "error": { "code", "message", "fields"? } }` (see `ApiError` in @vc/shared).',
      'Sessions use the httpOnly `vc_session` cookie. Authenticated POST/PUT/PATCH/DELETE and the public forms',
      '(POST /enquiries, POST /stamp-orders, POST /auth/register|login|logout|password/*) need the',
      '`x-csrf-token` header equal to the `vc_csrf` cookie (GET /auth/csrf issues it).',
      'Validation errors are 422 VALIDATION_FAILED with `fields`; rate limits are 429 RATE_LIMITED with Retry-After.',
    ].join('\n'),
  )
  .setVersion('0.7.0 (Phase 6)')
  .addServer('http://localhost:4000', 'Local')
  .addCookieAuth('vc_session')
  .build();

const document = SwaggerModule.createDocument(app, config);
document.components = {
  ...document.components,
  schemas: { ...document.components?.schemas, ...componentSchemas() },
};
const out = path.resolve(import.meta.dirname, '..', '..', 'openapi.json');
fs.writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`);
await app.close();
console.log(`Wrote ${out} (${Object.keys(document.paths).length} paths)`);
