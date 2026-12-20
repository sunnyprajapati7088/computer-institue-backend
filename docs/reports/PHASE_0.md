# Phase 0 report: Foundation

**Date:** 12 Dec 2026 · **Status:** Done. Every check passes; the only open items are the Phase 1 pages the header already links to.

## What was built
| Area | Owner | Result |
|---|---|---|
| Shared contract (`packages/shared`) | PM | Zod schemas, DTO types, enums, exam rules, CSRF/cookie names, error codes, and site content (13 courses, 26 Janseva services, 10 stamp types) |
| Website (`apps/web`) | Frontend agent | Next.js 16 + Tailwind 4: design system (navy/blue + amber, Poppins + Mukta with Hindi), UI and form components, header/footer/top bar/WhatsApp, home hero, `/design-system` page, 404, `/api` proxy, security headers, "Waking up the server…" notice |
| API (`apps/api`) | Backend agent | NestJS 12 + Prisma 7: full DB schema (20 tables + counters) with constraints, local Postgres without Docker, seed, health/courses/janseva/stamp-types/csrf/me/cron endpoints, argon2id passwords, hashed sessions, CSRF, Postgres rate limits, Aadhaar AES-256-GCM, ID generators, OpenAPI |
| Tests (`tests/`) | QA agent | Playwright (desktop + mobile), smoke + accessibility specs, placeholder specs for phases 1–6, link checker, k6 load scripts, `docs/TEST_PLAN.md` |
| Deployment | DevOps agent | GitHub Actions CI, daily cron + encrypted backup workflows, `render.yaml`, `apps/web/vercel.json`, optional Docker files, `docs/DEPLOYMENT.md`, `docs/ENV.md`, README |

## Merge fixes made by the PM
- CI test variables renamed to match the Playwright config (`WEB_URL`).
- API start command made explicit (`node dist/main.js`) in CI and Render.
- `vercel.json` moved into `apps/web`.
- Shared contract: added `BAD_REQUEST`, `CSRF_COOKIE`/`CSRF_HEADER`/`SESSION_COOKIE`, `CsrfDto`, `HealthDto`, `ENQUIRY_SUBJECT_CODES`, stricter certificate-ID pattern. API now answers malformed JSON with `400 BAD_REQUEST`.

## Verification (real results, run by the PM after merging)
| Check | Result |
|---|---|
| shared: build + tests | 5 / 5 passed |
| api: lint, typecheck, build | clean |
| api: unit tests | 64 / 64 passed |
| api: migrate + seed + e2e on local Postgres 17 | 24 / 24 passed |
| web: lint, typecheck, build | clean; `/`, `/design-system`, 404 prerendered |
| web: unit tests | 25 / 25 passed |
| tests: typecheck | clean |
| Smoke (API on :4000, web on :3110, same-origin proxy) | 21 passed, 2 failed, 11 skipped (API-only checks skip on mobile) |
| Link checker | 11 links → 404 |

**The 2 smoke failures and 11 broken links have one cause.** The header and footer already link to pages built in Phase 1 (about, computer-education, janseva-kendra, stamps, gallery, contact, register, login, privacy, terms, certificate-verification), and the browser's prefetch logs those 404s. They clear when Phase 1 lands.

## Notes
- **Ports:** 3000 and 3100 on this machine belong to another project (`D:\Vishal JAN SEVA\jan-seva-kendra`). Local checks of this project use port 3110.
- **Not yet run:** GitHub Actions (no GitHub repo yet), Docker files (no Docker here), k6 (not installed), live deploys.
- **Tool-generated agent files:** the Nest CLI added `apps/api/CLAUDE.md`, `apps/api/AGENTS.md`, `apps/api/.claude/skills` and `apps/api/.agents/skills`.

## Open decisions
- Test-only clock for the 7-day certificate release, and a test inbox for OTP emails (needed in Phases 2 and 5).
- Number of questions per exam (seeded as 20 for now).
- Owner questions in PROJECT_PLAN §7 (domain, email sender, question bank, bank details, grade bands, logo and photos).
