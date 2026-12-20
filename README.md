# Vishal Computers Seohara

Website, student portal and admin panel for **Vishal Computers, Seohara (Bijnor, UP)**: computer education courses, Janseva Kendra services, stamps, student registration, admissions, online exams, results and verifiable certificates. English + Hindi, mobile first.

- Plan and design: [PROJECT_PLAN.md](PROJECT_PLAN.md)
- Deploying and running it (owner runbook): [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- Environment variables and secrets: [docs/ENV.md](docs/ENV.md)

## Two repositories

The code is published to two public GitHub repositories from one working folder (`bash scripts/publish.sh web|api "message"`):

| Repository | Contains | Deployed by |
|---|---|---|
| [computer-institue](https://github.com/sunnyprajapati7088/computer-institue) | `apps/web`, `tests`, `packages/shared`, docs | Vercel (root directory `apps/web`) |
| [computer-institue-backend](https://github.com/sunnyprajapati7088/computer-institue-backend) | `apps/api`, `infra`, `render.yaml`, `packages/shared`, docs, daily cron | Render (Blueprint from `render.yaml`) |

`packages/shared` (the contract between website and API) is in both and is always published from the same folder, so the two copies stay identical: when it changes, publish both.

## Stack (₹0 / month)

| Part | Tech | Hosted on |
|---|---|---|
| Web (`apps/web`) | Next.js (App Router), TypeScript, Tailwind CSS | Vercel Hobby |
| API (`apps/api`) | NestJS, Prisma | Render Free |
| Database | PostgreSQL | Neon Free |
| Files / email | Cloudinary / Brevo | free plans |
| CI, daily cron | GitHub Actions | GitHub Free |

The browser only calls the website; Next.js rewrites `/api/:path*` to `${API_URL}/api/:path*`.

## Repository layout

```
apps/
  web/              Next.js website + portal + admin (own package.json)
  api/              NestJS REST API, prisma/ schema, migrations, seed (own package.json)
packages/
  shared/           @vc/shared: Zod schemas, types, enums (built to dist/, used by web + api)
tests/              Playwright E2E + link checks (own package.json)
infra/              vercel.json, docker-compose.yml, api.Dockerfile
.github/workflows/  ci.yml, cron.yml, backup.yml
render.yaml         Render Blueprint for the API
docs/               DEPLOYMENT.md, ENV.md
```

This is **not** an npm workspace. Each folder with a `package.json` has its own `package-lock.json`. The apps depend on `"@vc/shared": "file:../../packages/shared"`, so **build `packages/shared` first** (the root scripts do this).

## Prerequisites

- **Node.js 22** (see `.nvmrc`; `nvm use`) and npm 10+
- **PostgreSQL 16+** for local development: either the API's local database script (see `apps/api/README.md`), a local Postgres install, or Docker (`docker compose -f infra/docker-compose.yml up -d db`)
- Git

## Quick start

```bash
npm run setup                     # install + build shared, install api, web, tests

# environment (git-ignored files; see docs/ENV.md)
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local

# database: start a local Postgres (see Prerequisites), then
npm run db:migrate                # apply Prisma migrations
npm run db:seed                   # 13 courses, services, stamps, first admin

npm run dev:api                   # API on http://localhost:4000  (health: /api/v1/health)
npm run dev:web                   # web on http://localhost:3000  (in a second terminal)
```

## Root scripts

| Script | What it does |
|---|---|
| `npm run setup` | `npm ci` everywhere, builds `packages/shared` |
| `npm run build:shared` | Build `@vc/shared` (run after changing it) |
| `npm run dev:api` / `dev:web` | Run API / web in watch mode |
| `npm run db:migrate` / `db:seed` | Prisma migrations / seed data (API) |
| `npm run build` | Build shared, API and web |
| `npm run lint` | Lint API and web |
| `npm run typecheck` | Type-check shared, API and web |
| `npm test` | Unit tests: shared, API, web |
| `npm run e2e` / `e2e:smoke` | Playwright suite / smoke subset (needs API + web running) |

Per-package commands also work, e.g. `npm --prefix apps/api run test:e2e`.

## CI/CD

- **`ci.yml`** (every PR and push to `main`/`develop`): shared build + test; API lint, typecheck, unit + e2e tests against Postgres 16, build; web lint, typecheck, test, build; Playwright smoke tests against the built apps; non-blocking `npm audit`.
- **`cron.yml`**: daily 02:30 IST, `POST /api/v1/internal/cron` with the `x-cron-secret` header.
- **`backup.yml`**: daily 03:00 IST, encrypted `pg_dump` of Neon kept 30 days as an Actions artifact.
- Deploys: Vercel builds the web on every push (previews for branches, production for `main`); Render deploys the API from `main` after CI passes.

## Security notes

Secrets live only in Render, Vercel and GitHub secrets (and the owner's password manager); never commit `.env` files. See [PROJECT_PLAN.md §2.4](PROJECT_PLAN.md) for the security design.
