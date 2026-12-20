# @vc/api: Vishal Computers Seohara REST API

NestJS 12 (ESM) + Prisma 7 (`pg` driver adapter) + PostgreSQL 17. All routes are under `/api/v1`.
Design: `PROJECT_PLAN.md` §2.2–2.4, §3.1–3.5 at the repo root. Contract: `packages/shared` (`@vc/shared`).

## Quick start (Windows, macOS or Linux; no Docker, no installed Postgres)

```bash
# 0. once: build the shared contract (the API imports its dist/)
npm --prefix ../../packages/shared ci && npm --prefix ../../packages/shared run build

# 1. install (postinstall runs `prisma generate`) and create .env
npm ci
cp .env.example .env              # then put a random AADHAAR_ENC_KEY and CRON_SECRET in it (commands inside)

# 2. terminal A: local PostgreSQL 17 on port 5433 (keeps running; Ctrl+C stops it)
npm run db:start

# 3. terminal B: schema + seed data, then the API on http://localhost:4000/api/v1
npm run db:migrate
npm run db:seed
npm run start:dev
```

### How the local database works

`npm run db:start` runs `scripts/db-start.mjs`, which uses the
[`embedded-postgres`](https://github.com/leinelissen/embedded-postgres) npm package (pinned to
`17.12.0-beta.19`, i.e. PostgreSQL 17.12, the same major as Neon). npm installs the real
PostgreSQL binaries for your platform (`@embedded-postgres/windows-x64` etc.), so nothing else is needed.

- Data lives in `apps/api/.pgdata/` (git-ignored). The first run creates the cluster (UTF8) and the
  `vishal_computers` database; later runs reuse it.
- Connection: `postgresql://postgres:postgres@localhost:5433/vishal_computers` (the default in `.env.example`).
  Use `LOCAL_PG_PORT=5434 npm run db:start` (and change `DATABASE_URL`) if 5433 is taken.
- It runs in the foreground. Ctrl+C (or closing the terminal) stops PostgreSQL cleanly.
- If the process was killed hard and PostgreSQL is still running, `npm run db:stop` stops it (`pg_ctl stop`).
- To start from scratch: stop it and delete `.pgdata/`, or run `npm run db:reset`.

Why not `prisma dev`? Prisma's built-in local server (PGlite) serves one connection at a time: two
concurrent transactions hang. The app uses a connection pool and the tests check concurrency, so it
needs a real server.

## Scripts

| Script | What it does |
|---|---|
| `npm run start:dev` | Compile + run with watch (port 4000) |
| `npm run build` / `npm start` | Compile to `dist/` / run `dist/main.js` (production) |
| `npm run lint` / `npm run typecheck` | oxlint (type-aware) / `tsc --noEmit` (includes tests, seed, config) |
| `npm test` | Unit tests (Vitest), no database needed |
| `npm run test:e2e` | Supertest e2e against the LOCAL DB only (`E2E_DATABASE_URL`, default `localhost:5433`; `.env` DATABASE_URL is ignored). Start, migrate and seed it first |
| `npm run db:start` / `db:stop` | Local PostgreSQL (see above) |
| `npm run db:migrate` | `prisma migrate dev`: apply migrations, create a new one after a schema change |
| `npm run db:deploy` | `prisma migrate deploy`: apply migrations only (CI, Render) |
| `npm run db:seed` | Idempotent seed: 13 courses + 13 exams (25 starter questions each, only into exams with no questions), 26 Janseva services, 10 stamp types, settings, optional admin |
| `npm run db:reset` | Drop everything, re-apply migrations and seed. Destroys local data. Prisma asks for confirmation when an AI agent runs it |
| `npm run db:generate` | Regenerate the Prisma client into `src/generated/prisma` (git-ignored) |
| `npm run openapi` | After `build`: write `openapi.json` from the controllers |
| `npm run format` | Prettier |

## Configuration

Validated with Zod at startup (`src/config/env.schema.ts`); the app exits with a list of the bad
variables (never their values). See `.env.example` for every variable with comments. In production it
also refuses the example Aadhaar key, short or `dev-` cron secrets and non-https `WEB_ORIGIN`.

## Structure

```
prisma/            schema.prisma, migrations/ (init + hand-written partial unique index and CHECKs), seed.ts
prisma.config.ts   Prisma 7 CLI config (schema, migrations, seed, DATABASE_URL)
scripts/           db-start.mjs / db-stop.mjs (embedded Postgres)
src/
  main.ts          bootstrap (env check, JSON logs in production, keep-alive timeouts, graceful shutdown)
  app.setup.ts     shared by main + e2e: prefix, trust proxy, helmet, cookies, 100 kb body limit, CORS, pipe, filter
  app.module.ts    modules + global guards (rate limit → session → CSRF → roles)
  config/          env schema, AppConfig, .env loader
  prisma/          PrismaService (pg adapter), unique-violation helper
  common/          ApiException, AllExceptionsFilter, ZodValidationPipe, request logger,
                   decorators (@Public, @Roles, @CurrentUser, @RateLimit), RateLimitService + guard,
                   Aadhaar AES-256-GCM, token helpers, ID generators
  modules/         auth (sessions, CSRF, password, guards), courses, janseva, stamp-types, health,
                   maintenance (cron); empty modules for later phases
  openapi/         response schemas (type-checked against @vc/shared DTOs) + generator
test/              e2e (Supertest + local DB)
```

## Conventions

- Errors: always `{ "error": { "code", "message", "fields"? } }`. Throw `ApiException(code, message, fields?)`.
  Validation: `@Body({ schema: someSharedSchema })` → 422 `VALIDATION_FAILED` with `fields` (path → message).
- Auth: every route needs a valid `vc_session` cookie unless marked `@Public()`. Restrict with `@Roles('ADMIN', 'STAFF')`.
- CSRF: authenticated POST/PUT/PATCH/DELETE need `x-csrf-token` equal to the `vc_csrf` cookie (`GET /auth/csrf`).
- Rate limits: `@RateLimit({ key: 'login', limit: 5, windowSec: 900 })` → 429 `RATE_LIMITED` + `Retry-After`.
- Logs: method, path (IDs masked), status, time. Never bodies, query strings, cookies or IPs.
- Daily cron: `POST /api/v1/internal/cron` with header `x-cron-secret: $CRON_SECRET`.
