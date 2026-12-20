// e2e tests run against the LOCAL database only (start it with `npm run db:start`,
// then `npm run db:migrate` and `npm run db:seed` with the same URL).
// DATABASE_URL from .env is ignored on purpose: it may point at a shared or production database.
// Use E2E_DATABASE_URL to pick another local database.
import { loadDotEnv } from '../src/config/load-dotenv.js';

const LOCAL_DEFAULT =
  'postgresql://postgres:postgres@localhost:5433/vishal_computers';
const url = process.env.E2E_DATABASE_URL ?? LOCAL_DEFAULT;
const host = new URL(url).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
  throw new Error(
    'E2E_DATABASE_URL must point at a local database (localhost); refusing to run e2e tests elsewhere.',
  );
}
process.env.DATABASE_URL = url; // set before .env is loaded: existing variables win over .env
process.env.MAIL_DRIVER = 'outbox'; // never a real email (NODE_ENV=test forces the outbox as well)
loadDotEnv();
process.env.NODE_ENV = 'test';
