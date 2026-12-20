# Test Plan: Vishal Computers Seohara

Owner: QA agent. Source of truth for behaviour: `PROJECT_PLAN.md` (§1 features, §3.3 API, §3.5 flows, §5 phases, §6 strategy) and the shared contract in `packages/shared`.
Tests are written **against the contract, not against the current code**. A failing test is a bug in the app or a contract change that needs PM sign-off. Do not edit the test until one of those is decided.

---

## 1. Harness layout (`tests/`, its own npm package)

```
tests/
├─ package.json, package-lock.json, tsconfig.json, playwright.config.ts
├─ e2e/
│  ├─ support/env.ts        WEB_URL / API_URL, api() helper, list-envelope helper
│  ├─ support/contract.ts   re-exports COURSES, SITE, whatsappLink… from @vc/shared
│  ├─ smoke/                Phase 0 @smoke: api, web shell, axe
│  ├─ phase1/ … phase6/     test.fixme skeletons for later journeys (show as "skipped/fixme")
├─ scripts/check-links.mjs  same-origin crawler (pages, assets, #anchors)
└─ load/smoke.js, load/stages.js, load/exam-submit.k6.js   k6 scripts
```

### Setup (once per machine)
```bash
npm run build:shared            # repo root: @vc/shared must be built (tests import dist/)
cd tests
npm ci
npx playwright install chromium
```

### Environment variables
| Var | Default | Used by |
|---|---|---|
| `WEB_URL` | `http://localhost:3000` | Playwright `baseURL`, link checker |
| `API_URL` | `http://localhost:4000` (origin only, `/api/v1` is added) | API specs, k6 |
| `START_SERVERS=1` | off | Playwright starts `npm --prefix ../apps/api run start` and `npm --prefix ../apps/web run start` and waits for `/api/v1/health` and `/` (reuses servers already running) |
| `CI` | unset | 1 retry, `test.only` forbidden, 2 workers |
| `ALLOW_WRITES=1` | off | **Runs the tests that POST data** (enquiries, stamp orders, uploads, CSRF/422/413/415 probes, rate limit). Off = the suite is read-only and safe to point at staging/production. **Never set it against a server that uses the production database.** A global setup (`e2e/support/write-guard.setup.ts`) enforces this: it refuses to run unless `WEB_URL/api/v1/health` and `API_URL/api/v1/health` report the **same** API process (`instance`) with `dbLocal: true`, `filesLocal: true` and (from Phase 2) `mailLocal: true`. Start the test API with `MAIL_DRIVER=outbox` so registration / reset codes stay in its in-memory outbox (`GET /api/v1/dev/outbox?to=<email>`) and no real email is sent. Start the test API with empty `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` so stamp-order uploads stay in memory instead of going to the real Cloudinary account. Note that the web app's `/api` proxy target is fixed when the web app is **built** (`API_URL` at `next build` time), so build the web app with `API_URL` pointing at the local test API before a write run. Start that test API with `RATE_LIMIT_MULTIPLIER=50` so the UI/API write tests don't trip the per-IP limits (the dedicated rate-limit test needs the default of 1). |
| `QA_ADMIN_EMAIL` / `QA_ADMIN_PASSWORD` | unset | Phase 3+: an ADMIN account seeded into the **local** test DB only (see §14). Tests that approve/reject or open the real admin UI are skipped while either is unset. Documented in `tests/.env.example` (Playwright does not load that file: export the variables) |
| `QA_SHORT_EXAMS=1` | off | Phase 4: runs the exam deadline tests (`phase4/exam-expiry.api.spec.ts`, tag `@short-exams`). **Precondition:** `exams.duration_min = 1` on the **local** test DB (§15). Skipped otherwise |
| `QA_DB_URL` | unset | Phase 4: the **local** test DB URL (host must be localhost), read-only, so pass-path tests can learn correct answers (`e2e/support/qa-db.ts`). Phase 5: also used by `releaseCertificate(id)` (`e2e/support/phase5.ts`), which runs ONE guarded `UPDATE certificates SET available_at = now() - interval '1 minute' WHERE id = $1` (§16). Also needs `ALLOW_WRITES=1`. Never Neon, never `apps/api/.env`'s DB (§15) |
| `QA_RATE_LIMIT_MULTIPLIER` | `1` | Phase 5: the test API's `RATE_LIMIT_MULTIPLIER`, so the "Email me" limit test sends 3 × it emails before expecting 429 (skipped when > 30, i.e. at the usual 50: run that test against an API with `RATE_LIMIT_MULTIPLIER` ≤ 10, or skip it with `SKIP_RATE_LIMIT=1`) |
| Phase 6 | (no new variables) | Phase 6 uses `ALLOW_WRITES=1` + `QA_ADMIN_*` (the STAFF user is created by the QA admin through `POST /admin/users` and deleted afterwards); gallery tests also need `GET /health` → `filesLocal: true`; the certificate-row test needs `QA_DB_URL`; the results tests need `QA_EXAM_COURSE` (course with questions). See §17 |
| `QA_EXAM_COURSE` | unset | Phase 4: comma-separated course slugs that have active questions in the local DB (default: random seeded course; a few tests need two different courses) |
| `SKIP_RATE_LIMIT=1` | off | Skips the rate-limit test (it fills the per-IP limiter for the window, so later writes from the same IP get 429) and the Phase 5 "Email me" limit test |

### Commands
| Command | What it runs |
|---|---|
| `npm run typecheck` | `tsc --noEmit` over config + specs |
| `npm run e2e` | all Playwright specs: `desktop-chrome` 1280×800, `mobile-chrome` Pixel 5 at 375×812 (API specs `*.api.spec.ts` run on desktop only), then `rate-limit` (depends on both, runs last) |
| `npm run e2e:smoke` | only `@smoke` tests |
| `npm run e2e:desktop` / `npm run e2e:mobile` | one project |
| `npm run e2e:list` | list every test without running |
| `npm run e2e:report` | open the HTML report (`playwright-report/`) |
| `npm run links` | link checker from `/` (`node scripts/check-links.mjs --max=300 --json=links-report.json`) |
| `npm run load:smoke` / `npm run load:stages` | k6 (separate binary, see §9) |

Filter by tag: `npx playwright test --grep @phase2`, `--grep @security`, `--grep @a11y`.
Artifacts: screenshots on failure, a trace on the first retry (`npx playwright show-trace test-results/**/trace.zip`), axe JSON attached to the a11y test.

---

## 2. Scope per phase

| Phase | In scope for QA | Specs | Status |
|---|---|---|---|
| 0 Foundation | Harness, API health/courses/errors/auth guard/cron guard, layout shell (header, mobile menu, skip link, 404, footer contact links), same-origin `/api` proxy, axe on home | `e2e/smoke/*` | **active** |
| 1 Public website | Content parity of all public pages, 13 course details, enquiry + stamp order forms (validation, honeypot, double submit, upload abuse, rate limit), certificate verify UI (not-found/bad format), link check, Lighthouse, axe on every page, SEO | `phase1/*`, `npm run links` | **active** (see §12) |
| 2 Accounts | Register → OTP → login, Reg No login, forgot password, sessions, CSRF, lockout, brute force, session fixation, Aadhaar masking, route protection, open redirect, a11y | `phase2/*` (see §13) | **active** (see §13) |
| 3 Admissions | Apply → admin approve/reject, A4 print, IDOR on admissions, admin role checks on `/admin/admissions`, a11y | `phase3/*` (see §14) | **active** (see §14) |
| 4 Exams | Timer, refresh mid-exam, double/late submit, one attempt, no answer key leak, 40% pass mark, k6 on submit | `phase4/*` (see §15), `load/exam-submit.k6.js` | **active** (see §15) |
| 5 Certificates | 7-day release, PDF headers/body, Email me (attachment), verify valid/revoked/not found, QR scan, admin revoke/restore, IDOR | `phase5/certificates.api.spec.ts`, `certificate-ui.spec.ts`, `certificate-journeys.spec.ts`, `a11y.spec.ts` (§16) | written, not run |
| 6 Admin | Role matrix on every admin route (anon 401, student 403, STAFF 403 on ADMIN_ONLY, CSRF, malformed ids → 404), stats, students, results, certificates, enquiries, stamp-order flow, notifications (admin + student), courses, exam settings, questions + CSV import/export, Janseva, stamp types, gallery, settings, users, audit log, admin UI, a11y | `phase6/role-access.api.spec.ts`, `admin.api.spec.ts`, `admin-ui.spec.ts`, `admin-journeys.spec.ts`, `a11y.spec.ts` (§17) | written, not run |
| 7 Hardening | OWASP checklist (§5), `npm audit`, headers, Lighthouse ≥ 90, load 10 → 1000 VUs | all + `load/*` | planned |
| 8 Go-live | Production smoke: `WEB_URL=https://… API_URL=https://… npm run e2e:smoke` (read-only tests only, no load) | `smoke/*` | planned |

When a phase starts, QA turns its `test.fixme` into real tests and they must pass on both projects before the phase exits.

---

## 3. Test levels

| Level | Owner | Tooling | Notes |
|---|---|---|---|
| Unit | Developers | Vitest (`apps/api`), `node --test` (`packages/shared`) | Grading, OTP, ID generators, Zod schemas. QA reviews coverage of edge cases. |
| Integration | Backend dev, QA reviews | Vitest e2e config in `apps/api` + real Postgres | Every endpoint: happy path, 401/403, 404, 422 with `fields`. |
| E2E | QA | Playwright, desktop + mobile | Every user journey in §1.1 and §1.2 of the plan. |
| Adversarial | QA | Playwright + API request context | Empty / very long / Hindi input, double submit, back/refresh in exam, expired session, wrong OTP ×5, oversized and fake files. |
| Security | QA (+ `security-review` skill) | Playwright API tests, manual checklist §5 | Per phase, full pass in Phase 7. |
| Accessibility | QA | `@axe-core/playwright` (WCAG 2.1 A/AA), keyboard checks | Fail on **serious/critical**. Moderate/minor are logged as bugs, not blockers. |
| Performance | QA | Lighthouse (Chrome DevTools or `npx lighthouse` on a production build) | Performance, Accessibility, Best Practices, SEO **≥ 90** on mobile for Home, Courses, a course detail, Contact. |
| Load | QA | k6 (`tests/load`) | Local production build only. p95 < 500 ms, errors < 1 %, zero duplicate submits. |

---

## 4. Contract assumptions the apps must satisfy (Phase 0)

These are what the smoke specs assert. Raise a contract change with the PM if any of them is wrong.

**API (`API_URL` + `/api/v1`)**
1. `GET /health` → `200`, `Content-Type: application/json`, body contains `{"status":"ok"}`.
2. `GET /courses` → `200`, either a bare array or `{ items: [...] }`; exactly 13 items whose `slug` set equals `COURSES` slugs in `@vc/shared`; each has `slug` (string), `name` (string), `fee` (number, rupees).
3. `GET /courses/c-c` → `200`, the bare `CourseDto` (not wrapped), with `name: "C, C++"`, `fee: 5000`.
4. `GET /courses/does-not-exist` → `404`, `{ "error": { "code": "NOT_FOUND", "message": "<string>" } }`.
5. Unknown API route → `404` with the same envelope and no stack trace.
6. `GET /auth/me` without a cookie → `401`, `{ "error": { "code": "UNAUTHENTICATED", … } }`.
7. `POST /internal/cron` without, or with a wrong, `x-cron-secret` → `401` or `403`.

**Web (`WEB_URL`)**
1. `/` → `200`, `<title>` contains "Vishal Computers", `<html lang="en…|hi…">`, exactly one `h1` containing "VISHAL COMPUTERS", visible text containing "विशाल कंप्यूटर्स".
2. At least one `<a href="tel:…9084569937">` and one `<a href="https://wa.me/919084569937…">`.
3. Desktop (1280 px): a `<header>` (role `banner`) containing a `<nav>`, with links whose accessible names are exactly **Home, About Us, Computer Education, Janseva Kendra, Gallery, Contact Us**, plus links starting with **Register** and **Login**/**Log in**.
4. Mobile (375 px): a `<button>` whose accessible name contains "menu", `aria-expanded="false"` → click → `"true"`; if it has `aria-controls`, the six nav links are visible inside that element; Register/Login links exist on the page; **Escape** sets `aria-expanded="false"`.
5. The first Tab stop is a "Skip …" link with `href="#<id>"`; that id exists; exactly one `<main>`.
6. Unknown path → HTTP `404`, visible "404"/"not found", header Home link still present.
7. No `console.error` and no uncaught exception while loading `/`.
8. `GET WEB_URL/api/v1/health` → `200 {"status":"ok"}` (Next.js rewrite/proxy to the API: same origin, so cookies are first-party).
9. axe: zero serious/critical WCAG 2.1 A/AA violations on `/`.

**Later phases (stated now so devs can design for them)**
- Repeat `POST /me/attempts/:id/submit` → `200` with the **same** result (idempotent, marked once; Phase 4 contract replaced the earlier "409" idea). k6 `stages.js` asserts `submit_result_mismatch == 0`, `exam-submit.k6.js` one result per attempt.
- Login body is `loginSchema` (`userId`, `password`, `remember`).
- Honeypot field is `website`; a filled honeypot must not create a row.
- Test environments make a certificate "available" without waiting 7 days with the LOCAL-only `releaseCertificate(id)` helper (one guarded UPDATE of `available_at`, §16).

---

## 5. Security checklist (OWASP-based)

Each item gets a test or a written manual check in the phase report.

| # | Area | Check | Phase |
|---|---|---|---|
| S1 | XSS | `<script>`, `"><img onerror>`, `javascript:` URLs in every text field (enquiry, stamp order, profile, admin forms) are stored and rendered escaped; CSP header present | 1, 2, 6 |
| S2 | SQL injection | `' OR 1=1--`, `"; DROP TABLE` in login `userId`, search filters, slugs, cert number → normal 4xx, never 500 | 1, 2, 5, 6 |
| S3 | CSRF | State-changing requests without the CSRF token / from another origin → `403 CSRF_FAILED`; cookies `SameSite=Lax` or stricter | 2+ |
| S4 | IDOR | Student A requests B's admission, form PDF, attempt, result, certificate (by id) → 404/403; ids are non-guessable | 3, 4, 5 |
| S5 | Broken access control | Every `/admin/*` as anonymous (401), student (403), staff on admin-only routes (403) | 6 |
| S6 | Session fixation / management | Session id rotates on login and on privilege change; logout and password reset invalidate server-side; cookie `HttpOnly`, `Secure` (prod), `SameSite` | 2 |
| S7 | Auth brute force | Wrong password lockout, wrong OTP ×5, rate limit on login/OTP/forgot; no user enumeration in messages or timing | 2 |
| S8 | Rate-limit bypass | Changing `X-Forwarded-For`, case of email, adding spaces, rotating Reg No/email forms does not reset counters | 1, 2, 5 |
| S9 | Upload abuse | Oversized file → 413; wrong magic bytes (renamed `.exe`, `.html`, SVG with script, polyglot) → 415; filename path traversal ignored; files served from storage with `Content-Disposition` and no execution | 1, 2, 3 |
| S10 | Sensitive data | Aadhaar only masked in every response and PDF; no password/OTP hashes in responses; verify endpoint returns only name, course, grade, date | 2, 5 |
| S11 | Exam integrity | Answer key never sent before submit; deadline enforced on the server; client clock changes have no effect | 4 |
| S12 | Headers / config | HSTS, CSP, X-Content-Type-Options, frame-ancestors, Referrer-Policy; no stack traces; CORS only for the web origin | 7 |
| S13 | Dependencies | `npm audit --omit=dev` in api, web, shared: no high/critical | 7 |
| S14 | Secrets | No secrets in repo or client bundle (search built `.next/static` for keys) | 7 |

---

## 6. Environments

| Env | Web | API | DB | Used for |
|---|---|---|---|---|
| Local dev | `next dev` :3000 | `nest start` :4000 | local Postgres | developer runs, quick E2E |
| Local prod build | `next build && next start` | `nest build && node dist/main` | local Postgres, seeded | **official phase runs, Lighthouse, k6** |
| CI | built in the job | built in the job | service container Postgres | smoke + phase E2E on every PR |
| Staging | Vercel preview | Render | Neon branch | manual checks, smoke only (no load) |
| Production | Vercel | Render | Neon | read-only smoke after deploy (no load, no form submits except one agreed test enquiry) |

Test data: seeded courses/services/stamps from `packages/shared`; test users created by specs with unique emails (`qa+<timestamp>@example.test`); OTP read from the API's local outbox: `MAIL_DRIVER=outbox` + `GET /api/v1/dev/outbox?to=<email>` (newest first; 404 with any other driver and in production).

---

## 7. Entry and exit criteria

**Entry (QA starts a phase run)**
- Phase stories are merged to the integration branch; `npm run build` passes for shared, api, web.
- DB migrated and seeded; api `/health` and web `/` respond.
- Contract changes for the phase are in `packages/shared` and signed off by the PM.

**Exit (phase can close)**
- All `@smoke` tests and the phase's specs pass on `desktop-chrome` **and** `mobile-chrome` (no `test.fixme` left for that phase).
- Link checker: zero failures (from Phase 1).
- axe: zero serious/critical on every page touched in the phase.
- Lighthouse ≥ 90 on the phase's key pages (from Phase 1).
- No open bug of severity **Critical** or **High**; Medium bugs have an owner and target phase.
- Phase report (§10) written with real command output.

---

## 8. Traceability: features (PROJECT_PLAN §1.2) → specs

| Feature (§1.2) | Requirement | Spec file(s) | Tag |
|---|---|---|---|
| Register | Full form, Aadhaar + consent (masked), photo required, password ×2, 6-digit email OTP, auto Reg No | `e2e/phase2/auth-journeys.spec.ts`, `auth-validation.spec.ts`, `auth-security.api.spec.ts` › register + OTP | `@phase2` |
| Login | Email or Reg No + password, Remember me | `e2e/phase2/auth-journeys.spec.ts`, `auth-security.api.spec.ts` › login + sessions; `e2e/smoke/api.smoke.spec.ts` (`/auth/me` 401); `e2e/smoke/web.smoke.spec.ts` (Login link) | `@phase2`, `@smoke` |
| Forgot password | Email → code → verify → new password | `e2e/phase2/auth-journeys.spec.ts`, `auth-validation.spec.ts`, `auth-security.api.spec.ts` › forgot password | `@phase2` |
| Dashboard | Counters, profile, edit profile + photo, change password, notifications, logout | `e2e/phase2/auth-journeys.spec.ts`, `auth-security.api.spec.ts` › profile, photo, password; `phase2/a11y.spec.ts`; `e2e/phase6/security-access.spec.ts` (IDOR) | `@phase2` |
| Online admission | Login required, prefilled, course, signature, printable A4 form | `e2e/phase3/admissions.api.spec.ts`, `admission-ui.spec.ts`, `admission-journeys.spec.ts`, `a11y.spec.ts` | `@phase3` |
| Online exam | 15 min timer, 40% pass, server grading, result saved | `e2e/phase4/exams.api.spec.ts`, `exam-expiry.api.spec.ts`, `exam-ui.spec.ts`, `exam-journeys.spec.ts`, `a11y.spec.ts`; `load/exam-submit.k6.js`, `load/stages.js` (submit) | `@phase4` |
| Certificates | Available ~7 days after result; PDF with QR, Cert ID; Download / Print / Email me; admin revoke / restore | `e2e/phase5/certificates.api.spec.ts`, `certificate-ui.spec.ts`, `certificate-journeys.spec.ts`, `a11y.spec.ts` | `@phase5` |
| Verify | Public lookup by Certificate ID or QR (valid / revoked / not found) | `e2e/phase5/certificates.api.spec.ts` (verify), `certificate-ui.spec.ts` › Verify page states via ?id=, `certificate-journeys.spec.ts` (QR scan); `load/stages.js`, `load/verify.k6.js` | `@phase5` |
| Admin (§1.3) | Approve admissions, courses, questions, results, certificates, enquiries, stamp orders, roles, audit | `e2e/phase3/admissions.api.spec.ts` › admin approve / reject, `admission-ui.spec.ts` › Admin admissions page, `admission-journeys.spec.ts` › with an admin; `e2e/phase6/role-access.api.spec.ts`, `admin.api.spec.ts`, `admin-ui.spec.ts`, `admin-journeys.spec.ts`, `a11y.spec.ts` | `@phase3`, `@phase6`, `@security` |

Public pages (§1.1) for completeness:

| Page | Spec |
|---|---|
| Home (shell, contact links, hero) | `e2e/smoke/web.smoke.spec.ts`, `e2e/smoke/a11y.smoke.spec.ts` |
| Courses list + 13 details | `e2e/smoke/api.smoke.spec.ts` (API), `e2e/phase1/public-pages.spec.ts` |
| About, Janseva Kendra, Gallery, Privacy, Terms | `e2e/phase1/public-pages.spec.ts` |
| Stamps + order form | `e2e/phase1/stamp-order.spec.ts`, `e2e/phase1/public-api.api.spec.ts` |
| Contact + enquiry form | `e2e/phase1/enquiry.spec.ts`, `e2e/phase1/public-api.api.spec.ts`, `e2e/phase1/rate-limit.api.spec.ts` |
| Certificate Verification page (UI) | `e2e/phase1/certificate-verify.spec.ts` (valid/revoked in `phase5`) |
| 404 | `e2e/smoke/web.smoke.spec.ts`, `e2e/phase1/public-pages.spec.ts` (unknown course slug) |
| Accessibility, every page | `e2e/phase1/a11y.spec.ts` |
| sitemap.xml, robots.txt | `e2e/phase1/public-pages.spec.ts` › SEO files, `scripts/check-links.mjs` |
| All internal links | `scripts/check-links.mjs` |

---

## 9. Load testing (k6)

**Never run load tests against the free hosted environments (Vercel / Render / Neon).** It burns quotas, risks suspension and measures the wrong thing. Run only against a **local production build** with a seeded test DB. Both scripts refuse `*.onrender.com`, `*.vercel.app`, `*.neon.tech` URLs.

k6 is a separate binary, not an npm dependency. Install once: `winget install k6 --source winget` (Windows) or see the k6 install docs.

| Script | Load | Endpoints | Run |
|---|---|---|---|
| `load/smoke.js` | 10 VUs, 30 s | `/health`, `/courses` | `npm run load:smoke` or `k6 run -e API_URL=http://localhost:4000 load/smoke.js` |
| `load/exam-submit.k6.js` | N students (default 20, `-e N=`) submit at the same moment + a duplicate submit each | setup: register/verify/apply/approve/start; `POST /me/attempts/:id/submit` ×2 | `k6 run -e API_URL=http://localhost:4001 -e N=50 -e QA_ADMIN_EMAIL=… -e QA_ADMIN_PASSWORD=… load/exam-submit.k6.js` (refuses non-localhost and any API without `dbLocal`/`mailLocal`) |
| `load/stages.js` | ramps 10 → 50 → 100 → 500 → 1000 VUs (~10 min) | `POST /auth/login`, `POST /me/attempts/:id/submit`, `GET /certificates/verify/:certNo` | `npm run load:stages`; one scenario: `k6 run -e SCENARIO=verify load/stages.js` |

Env for `stages.js`: `LOGIN_ID`, `LOGIN_PASSWORD` (seeded test user, never a real one), `ATTEMPT_ID` + `SESSION_COOKIE` (+ `CSRF_TOKEN`) for submit, `CERT_NO`.
Thresholds: `p(95) < 500 ms`, `http_req_failed < 1 %`, `submit_result_mismatch == 0` (exam-submit: `submit_not_200 == 0`, `duplicate_result_mismatch == 0`, teardown fails unless every student has exactly one result). Login is rate-limited by design. Either relax the limit for the load-test build or record the 429s in the report.
Keep output: `k6 run --summary-export load/results/<name>.json load/stages.js`.

---

## 10. Templates

### Bug report
```
Title:        [Area] short description (e.g. [Exam] second submit creates a second result)
Severity:     Critical | High | Medium | Low
Phase/Story:  P4 / exam-submit
Owner:        Frontend | Backend | DevOps
Environment:  local prod build | CI | staging; commit <sha>; browser/project (desktop-chrome | mobile-chrome)
Spec:         tests/e2e/phase4/exam.spec.ts › "double submit …" (or "manual")
Steps:        1. … 2. … 3. …
Expected:     (quote PROJECT_PLAN section / contract)
Actual:       (what happened: status code, body, screenshot)
Evidence:     trace.zip / screenshot / curl output (paste real output)
Notes:        workaround, suspected cause
```
Severity guide: **Critical**: data leak, auth bypass, data loss, site down. **High**: a main journey is blocked, wrong grading/fees, serious a11y. **Medium**: degraded flow with workaround, moderate a11y, wrong content. **Low**: cosmetic.

### Phase report
```
# QA report: Phase N <name>, <date>
Build:     shared <sha>, api <sha>, web <sha>; env: local prod build
Commands and REAL output (paste, do not summarise):
  $ npx tsc --noEmit                         → …
  $ npm run e2e -- --grep "@smoke|@phaseN"   → "X passed, Y failed, Z skipped (…)"
  $ npm run links                             → "pages crawled: …, FAILURES: …"
  $ npx lighthouse <url> --only-categories=… → scores
  $ k6 run …                                  → p95, error rate, thresholds ✓/✗
Results:   table: suite | desktop | mobile | notes
Bugs:      opened (id, severity, owner) / fixed / still open
Security:  checklist items covered this phase, findings
Exit criteria: each ✓/✗ with evidence
Recommendation: close phase / do not close (why)
```

---

## 11. Phase 0 baseline (harness verification, 12 Dec 2026)

- `npx tsc --noEmit` in `tests/`: exit 0, no output.
- `npx playwright test --list`: `Total: 172 tests in 11 files` (both projects; Phase 1–6 items are `test.fixme`).
- Exploratory run against the web dev server that was already running on :3000 (API was not running). These are **findings for the Frontend agent**, not final results:
  - Header nav doesn't match the contract: it has no "Computer Education" or "Gallery" link and no Register/Login links. It has "STAMPS PRINTS" and "FAQ", and Janseva Kendra goes to `/services`.
  - Link checker, first run: `/courses/adca`, `/courses/ccc`, `/courses/tally-prime-gst` returned 404. A re-run minutes later reported "pages crawled: 54 … All internal links OK", so the web dev server had changed in between. Note that the shared slugs are `adca-advanced-diploma-in-computer-applications`, `ccc-course-on-computer-concepts` and `tally-prime-with-gst`, and the Phase 1 parity spec will check these.
  - Web smoke + axe re-run: `5 failed, 3 skipped, 10 passed` (failures: nav × 2 projects, axe × 2 projects, same-origin health).
  - axe serious: `color-contrast` on `.eyebrow` (rgb(2,132,199) on white, 16 nodes); `label-content-name-mismatch` on the logo link (`aria-label="VISHAL COMPUTERS SEOHARA home"` vs visible "VC VISHAL COMPUTERS Seohara · Bijnor · UP").
  - `/api/v1/health` through the web origin → 404 (proxy/rewrite not configured yet, or API down).
  - Passing: h1, Hindi line, tel/WhatsApp links, skip link, 404 page, no console errors (both projects).

---

## 12. Phase 1 test matrix (public website)

Pages under test (`e2e/support/phase1.ts` › `PHASE1_PAGES`, mirrored in `scripts/check-links.mjs` › `SEED_PAGES`):
`/`, `/about`, `/computer-education`, `/janseva-kendra`, `/stamps`, `/gallery`, `/contact`, `/privacy`, `/terms`, `/certificate-verification`, and `/courses/{slug}` for the 13 slugs in `COURSES` (`@vc/shared`). 23 pages.

| Spec | What it checks | Writes? | Tests (desktop + mobile) |
|---|---|---|---|
| `phase1/public-pages.spec.ts` | Per page: HTTP 200, exactly one non-empty `h1`, `<title>`, meta description, no `console.error`/uncaught error, no horizontal scroll at **360 px**. Unique titles across all 23 pages. Header nav links (desktop header / mobile menu) reach the right path; footer links Privacy/Terms/Verify. Content parity: 13 courses with name + `₹` fee + detail link; each course detail: `h1` = name, fee, syllabus, Apply, WhatsApp, Call; unknown slug → 404; Janseva 5 groups + every service + disclaimer "not an official government website" + Apply → `/contact`; Stamps 10 types with size + price + `input[type=file][accept=image/*]`; Gallery images (with alt) or empty state; Contact address/phones/form; About/Privacy/Terms headings; Home stats + popular courses. `sitemap.xml` lists all 23 pages (no portal routes), `robots.txt` has `User-agent` + `Sitemap:` | no | 49 + 49 |
| `phase1/enquiry.spec.ts` | Client validation messages (shared Zod messages: "Full name is required", "Enter a valid 10-digit mobile number", "Enter a valid email address", "Message is required"), `aria-invalid`, no POST on invalid input; mobile `12345`/`5123456789` rejected; valid submit → body passes `enquirySchema` and thank-you shown; server **422** `fields.phone` shown on the phone field; double click → 1 request; 429 → friendly message; `?subject=` preselect (from a Janseva Apply link and direct URL). Real submit with Hindi + `<script>` text | mocked (1 real test gated) | 9 + 9 |
| `phase1/stamp-order.spec.ts` | Empty submit errors; quantity 0/101 rejected; **> 2 MB image rejected on the client**; PDF rejected on the client; valid order → multipart with `referenceImage` + all fields, order number shown; server 413/415 messages shown. Real order → 201, `VCS/STM/YYYY/NNNN` shown | mocked (1 real test gated) | 7 + 7 |
| `phase1/certificate-verify.spec.ts` | Bad format → "VCS-2026-XXXXXX" message, `aria-invalid`, no API call; unknown valid-format id (`VCS-2000-ZZZZZZ`) → not-found state; lower-case accepted; `?certNo=` fills the input and shows the result | no (GET) | 4 + 4 |
| `phase1/a11y.spec.ts` | axe WCAG 2.1 A/AA on all 23 pages + 404 + verify-with-result, and on the contact form with errors showing. Fails on serious/critical | no | 26 + 26 |
| `phase1/public-api.api.spec.ts` | Reads: `GET /gallery` array of `{id,url,caption}`; `GET /settings/public` object of strings, no secret-looking keys; `/stamp-types` = 10 seeded; `/janseva-services` = seeded slugs in 5 groups; `/certificates/verify/<unknown>` → `200 {status:"NOT_FOUND"}` (also lower-case); bad format / SQLi → `422`, never 500; same-origin proxy `WEB_URL/api/v1/settings/public`; `GET /auth/csrf` sets `vc_csrf` (SameSite Lax/Strict) = body token. Writes: enquiries no/wrong CSRF → `403 CSRF_FAILED`, valid → `201 {ok:true}`, Hindi + XSS text → 201, honeypot → `201 {ok:true}`, invalid → `422` with `fields` for name/phone/email/subject/message, malformed JSON → `400`; stamp orders no CSRF → 403, valid → `201 {orderNo}` (current year), with PNG → 201 + distinct numbers, > 2 MB → `413 PAYLOAD_TOO_LARGE`, `.exe`-as-png / html-as-jpg / SVG → `415 UNSUPPORTED_MEDIA`, quantity 0/101 + empty text/address + bad mobile → 422 with fields | reads no; 15 gated | 23 (desktop only) |
| `phase1/rate-limit.api.spec.ts` | Rapid invalid `POST /enquiries` (no rows created) → `429 RATE_LIMITED` + `Retry-After` within 60 requests; spoofed `X-Forwarded-For` does not reset it (soft) | gated + `SKIP_RATE_LIMIT` | 1 (`rate-limit` project) |
| `scripts/check-links.mjs` | Crawl from all 23 seed pages: every internal link/asset/anchor OK, `/sitemap.xml` + `/robots.txt` exist. Phase 2+ portal routes (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/dashboard`, `/admission(s)`, `/exam(s)`, `/result(s)`, `/certificate(s)`, `/admin`) are **expected-missing**: a 404 is listed, not failed. `--strict` turns the allow-list off | no | n/a |

Upload payloads are generated in the tests (`TINY_PNG` 68 bytes, `oversizePng()` 2 MB + 1 KB with PNG magic bytes, fake EXE/HTML/SVG). No binary fixtures are committed.
Rows created by write tests contain `[QA automated test]` in a text field so staff can find and delete them.

### How to run Phase 1

```bash
cd tests
# Read-only (safe against any environment, incl. production):
WEB_URL=http://localhost:3110 API_URL=http://localhost:4000 npx playwright test --grep @phase1
# Full run incl. writes: ONLY against a dev/test database
ALLOW_WRITES=1 WEB_URL=… API_URL=… npx playwright test --grep @phase1            # rate-limit project runs last
ALLOW_WRITES=1 SKIP_RATE_LIMIT=1 WEB_URL=… API_URL=… npx playwright test     # everything except the limiter
ALLOW_WRITES=1 WEB_URL=… API_URL=… npx playwright test --project=rate-limit --no-deps   # limiter only
npx playwright test --grep @a11y          # axe only
npx playwright test --grep @api           # API contract only
WEB_URL=http://localhost:3110 npm run links                                  # link check
```
PowerShell: `$env:ALLOW_WRITES="1"; npx playwright test …` and `Remove-Item Env:ALLOW_WRITES` afterwards.

Note: the `rate-limit` project depends on `desktop-chrome` and `mobile-chrome`; Playwright skips it if they have failures. Use `--no-deps` to run it on its own.

### Phase 1 baseline (13 Dec 2026, pages still being built)
- `npx tsc --noEmit`: exit 0. `npx playwright test --list`: `Total: 346 tests in 15 files` (214 in `phase1/`).
- Link check against the dev server on :3110: 25 pages crawled; 22 seed pages + `sitemap.xml` + `robots.txt` → 404 (not built yet); `/login`, `/register` reported as expected-missing.
- Read-only run results: see the Phase 1 QA report.

---

## 13. Phase 2 test matrix (student accounts)

Contract: `packages/shared/src/api.ts` ("Phase 2: accounts"), `schemas/auth.ts`, `enums.ts` (`OTP_RULES`, `LOGIN_RULES`, `UPLOAD_LIMITS`). Pages: `/register` (+ OTP step, `/register/verify?email=`), `/login` (`?next=`), `/forgot-password` (3 steps), `/dashboard`, `/dashboard/profile`, `/dashboard/password`.
Helpers: `e2e/support/phase2.ts`: test data (`newStudentSeed`, `uniqueEmail` = `qa+<tag>-<ms>-<rand>@example.test`, random valid Aadhaar/mobile), `AuthClient` (every endpoint; fetches a CSRF token before every write), `waitForCode` (polls `/dev/outbox`, takes the code next to "code"/"OTP"), `createStudent` (register + photo → outbox code → verify), the **`student` fixture** (a verified student created through `WEB_URL/api` with the page's own context, so the browser is already logged in), Set-Cookie parsing, UI helpers (`fillRegisterForm`, `fillOtp`/`submitOtp` for a single code field or 6 boxes, `loginViaUi`, `logoutViaUi`). Controls are found by `[name="<schema field>"]`.

| Spec | What it checks | Writes? | Tests |
|---|---|---|---|
| `phase2/auth-validation.spec.ts` | Register: empty submit → shared Zod messages + `aria-invalid`; Aadhaar 12 digits (not 0/1 first, spaces OK); password ≥ 8 / letter / digit / mismatch; consent required; photo required, `accept=image/*`, > 2 MB and PDF rejected on the client; valid form → multipart with every field + `photo` + `aadhaarConsent=true`; server 409/422 shown on the form. OTP step: email shown, resend not possible before 60 s, **paste** of a 6-digit code fills the input(s) and is sent, incomplete code not sent, `/register/verify?email=` works. Login: required messages, body = `loginSchema`, 401 generic error, 429 locked message, off-site `?next=` never followed. Forgot password 3 steps (mocked) + mismatch + wrong code. Route protection: `/dashboard` → `/login?next=%2Fdashboard`, `/dashboard/profile` and `/dashboard/password` likewise, forged `vc_session` → `/login`; logged-out header shows Login, no Logout | no (POSTs mocked) | 21 + 21 |
| `phase2/auth-journeys.spec.ts` | Register with photo → outbox code → verify → `/dashboard` shows Reg ID (= `/auth/me`), name in header, Aadhaar not on the page → logout (`/auth/me` 401, `/dashboard` → `/login`) → login by email → logout → login by Reg No. Reload-safe verify page; wrong OTP error; wrong password error; logged-in `/login` → `/dashboard`, header name + Logout; `?next=/dashboard/profile` honoured, `https://evil.test`, `//evil.test`, `/\evil.test`, `javascript:`, `https:evil.test` ignored; forgot password full flow (old fails, new works); change password (old fails, new works; wrong current shows error); profile edit persists, email/Aadhaar/Reg No not editable, masked Aadhaar shown, stored `<img onerror>` not executed; photo change → `POST /me/photo` 200 and profile `photoUrl` updated | **yes** (gated) | 11 + 11 |
| `phase2/auth-security.api.spec.ts` | Reads: `health.mailLocal` boolean and `/dev/outbox` 404 unless `mailLocal`; `/auth/me`, `/me/profile`, `/me/dashboard` without session → 401; forged cookie → 401. Writes: register 201 `RegisterStartedDto` (expires 600 s, resend 60 s) → verify → `MeDto` (STUDENT, `VCS<yy>-dddddd`) + cookie; profile/dashboard shapes + `aadhaarMasked`; resend < 60 s → 429; wrong OTP ×5 kills the code; malformed code → 422 `fields.code`; register 422 `fields` for Aadhaar/consent/passwords/PIN/mobile/email/name, no photo → 422, 413/415 upload abuse (oversize, exe, html, svg), verified email → 409; CSRF (missing/wrong header) → 403 on register/resend/verify/login/logout/forgot/verify/reset/`/me/*`, nothing changes; login by email/Reg No (case, spaces) + cookie `HttpOnly`, `SameSite=Lax`, `Path=/` (`Secure` checked only on https); Remember me = persistent cookie (> 1 day) vs session cookie; no enumeration (unknown email / unknown Reg No / wrong password / unverified → identical 401 body; forgot always `200 {ok:true}`; register/resend same status + keys for unknown vs verified); SQLi userId never 500; lockout after 5 wrong → 429 even with the right password and by Reg No; logout clears the cookie and the old token replays as 401; session fixation (planted `vc_session` not adopted, token rotates on every login); `/me/*` writes without session → 401; reset flow (wrong code 422, mismatch 422, reset ends other sessions, old 401 / new 200, code single-use); reset code dies after 5 wrong; profile PATCH ignores/refuses email, Aadhaar, Reg No, role; 422 fields; photo 200/413/415; change password (wrong current refused, mismatch/weak 422, old 401/new 200); Aadhaar never in full in any response or outbox email. OTP expiry is `fixme` (needs a test clock) | reads no; rest gated | 33 (desktop only) |
| `phase2/a11y.spec.ts` | axe on `/register` (empty, with errors, OTP step), `/login`, `/forgot-password` (+ code step); with a logged-in student: `/dashboard`, `/dashboard/profile`, `/dashboard/password` | public no; dashboard gated | 9 + 9 |

`scripts/check-links.mjs`: `/register`, `/login`, `/forgot-password`, `/dashboard` are now seed pages and no longer expected-missing (a 404 fails). Admission/exam/results/certificates/admin stay expected-missing.

### Local test stack for Phase 2 (never the production API on :4000)

The API on port 4000 uses the production database. Write runs need their own stack. Ports 3000/3100 belong to another project.

```bash
# 1. Local Postgres (apps/api: npm run db:start), migrated + seeded (DATABASE_URL must point at localhost):
cd apps/api && npm run db:start && DATABASE_URL=postgresql://…@localhost:5432/… npx prisma migrate deploy && DATABASE_URL=… npm run db:seed

# 2. Test API on :4001: local DB, outbox mail, in-memory uploads (EMPTY Cloudinary vars), relaxed per-IP limits
cd apps/api && npm run build      # then start dist/main.js with:
PORT=4001 DATABASE_URL=postgresql://…@localhost:5432/vc_test RATE_LIMIT_MULTIPLIER=50 MAIL_DRIVER=outbox \
  CLOUDINARY_CLOUD_NAME= CLOUDINARY_API_KEY= CLOUDINARY_API_SECRET= WEB_ORIGIN=http://localhost:3130 node dist/main.js
curl http://localhost:4001/api/v1/health      # → dbLocal: true, filesLocal: true, mailLocal: true

# 3. Web BUILT against it (the /api proxy target is fixed at build time), served on :3130
cd apps/web && API_URL=http://localhost:4001 npx next build && npx next start -p 3130
curl http://localhost:3130/api/v1/health      # → same "instance" as :4001

# 4. Run
cd tests
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 ALLOW_WRITES=1 SKIP_RATE_LIMIT=1 npx playwright test --grep @phase2
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 npx playwright test --grep @phase2      # read-only part only
WEB_URL=http://localhost:3130 npm run links
```
PowerShell: set each variable with `$env:NAME="value"` before the command (empty Cloudinary vars: `$env:CLOUDINARY_CLOUD_NAME=""`).
The write guard refuses `ALLOW_WRITES=1` unless both health responses report the same `instance` with `dbLocal`, `filesLocal` **and** `mailLocal` all `true`.

**Lockout and rate limits.** `RATE_LIMIT_MULTIPLIER=50` only relaxes the **per-IP** limiters (many tests register and log in from 127.0.0.1). The **per-account** rules are not scaled: `LOGIN_RULES` (5 wrong passwords → 15-min lock), `OTP_RULES.maxAttempts` (5) and `resendAfterSeconds` (60). The lockout and OTP tests therefore always register their own throwaway account and send exactly `maxFailedLogins` / `maxAttempts` wrong values, so they never lock an account another test uses. If Backend decides to scale the account lock by the multiplier, those tests must be run against an API started with `RATE_LIMIT_MULTIPLIER=1` (e.g. a second test API instance), not edited. Every account is unique per test (`qa+<tag>-<ms>-<rand>@example.test`, random Aadhaar), so runs can repeat without cleaning the DB; rows carry `[QA automated test]` in the address.

### Phase 2 baseline (13 Dec 2026, written before the code landed)
- `npx tsc --noEmit`: exit 0. `npx playwright test --list`: `Total: 427 tests in 18 files`; `--grep @phase2`: `115 tests in 4 files` (validation 21 + 21, journeys 11 + 11, API 33, a11y 9 + 9).
- Not run against an API yet: the only running API (:4000) uses the production database.

---

## 14. Phase 3 test matrix (admissions)

Contract: `packages/shared/src/api.ts` (block "Phase 3: admissions": `AdmissionDto`, `AdmissionDetailDto`, `AdminAdmissionRowDto`, `BankDetailsDto`, `ADMISSION_SIGNATURE_FIELD`), `schemas/portal.ts` (`admissionSchema`, `reviewAdmissionSchema`, `rejectAdmissionSchema`, `adminAdmissionsQuerySchema`), `enums.ts` (`ADMISSION_STATUSES`, `UPLOAD_LIMITS`). Pages: `/dashboard/admission`, `/dashboard/admission/new[?course=<slug>]`, `/dashboard/admission/<id>/print`, `/admin/admissions`, course detail "Apply".
Helpers: `e2e/support/phase3.ts`: admission client on top of the Phase 2 `AuthClient` (CSRF on every write): `applyViaApi(client, {courseSlug, qualification, signature?})`, `applyOk`, `myAdmissions`/`myAdmission`, `approve`/`reject` (+ `approveOk`/`rejectOk`), `adminList`/`adminRows`/`adminDetail`; fixtures **`admin`** (worker-scoped, QA admin logged in on its own `API_URL` context), **`adminPage`** (second browser context with the project's device emulation, admin logged in through `WEB_URL/api`), **`apiStudent`** (verified student on its own `API_URL` context) plus Phase 2's `student`/`studentClient`; **`mockPortal(page, {role, admissions})`** fakes a logged-in student/admin for read-only UI tests (forged `vc_session` + GET mocks of `/auth/me`, `/me/profile`, `/me/dashboard`, `/me/admissions[/:id]`, `/admin/admissions[/:id]`; other `/me/*` GETs answer `[]`); UI helpers (`waitHydrated` = wait for React's `__reactProps$` on the control, `fillAdmissionForm`, `hasA4PageRule`, `siteChrome`, `whatsappLinks`, `adminRow`, `adminSearch`, `clickDecision`). Data is tagged with `[QA automated test]` (address and qualification).

| Spec | What it checks | Writes? | Tests |
|---|---|---|---|
| `phase3/admissions.api.spec.ts` | Reads: anonymous / forged cookie → 401 on `/me/admissions[/:id]`, `/admin/admissions[/:id]`. Student: apply → 201 `AdmissionDto`, `PENDING`, `VCS/ADM/<year>/NNNN` (year in Asia/Kolkata), non-numeric id; list + detail agree (qualification, student block, course fee/duration, `aadhaarMasked`, no `signatureUrl` without signature, no secrets); signature → `signatureUrl`; Hindi qualification round-trips; newest first, unique increasing numbers; duplicate PENDING → 409; **concurrent duplicate apply → exactly one 201**; unknown course → 404; 422 `fields` (courseSlug missing/blank, qualification missing/blank/> 500); smuggled `status`/`admissionNo`/`remarks` ignored; signature 413 (> 2 MB), 415 (exe/html bytes with image names, SVG), nothing left behind; missing/wrong CSRF → 403; anonymous POSTs (valid CSRF pair) → 401; dashboard counts + `latestAdmission` after apply. **IDOR**: B reading A's admission → 404 with none of A's data, never in B's list or dashboard; unknown/malformed ids → 404 (400), never 500; student on every `/admin/admissions` endpoint → 403, nothing changes. Admin: approve → `APPROVED` + remarks + `reviewedAt`, student detail and dashboard (`totalCourses 1`, `activeCourses 1`), same course again → 409, email in the outbox; approve without remarks OK, remarks > 500 → 422; reject needs remarks (missing/empty/blank/2 chars → 422), then `REJECTED` + reason, not counted, same course can be applied again; deciding a non-PENDING → 409 (4 combinations); **two concurrent approves → exactly one 200**; concurrent approve + reject → one winner; admin CSRF missing → 403; unknown id → 404; list filter by status, search by Admission No / Reg No (case-insensitive) / email, pagination, newest first, `limit=101` / `status=BOGUS` → 422; admin detail without full Aadhaar | reads no; rest gated (admin part also needs `QA_ADMIN_*`) | 28 (desktop only) |
| `phase3/admission-ui.spec.ts` | Read-only (POSTs blocked/mocked, `mockPortal`). Form: prefilled name + Reg No, contract fields, `accept=image`; `?course=` preselects, unknown `?course=` harmless; empty submit → "Select a course" / "Highest qualification & details is required" + `aria-invalid`; declaration required; qualification ≤ 500 (maxlength or message); signature > 2 MB / PDF rejected on the client, optional; valid form → **one** multipart POST (double click guarded) with `courseSlug`, `qualification`, `signature` file → print page; server 409 message and 422 field error shown. Print page: Admission No, Reg No, course, name, father, qualification, PENDING; "Pay the fee at the institute office" without bank details, bank details printed when set; `@page { size: A4 }`, Print button calls `window.print()`, `emulateMedia({media: "print"})` at 794 px hides header/footer/WhatsApp/Print button and nothing overflows A4 width; unknown id → not found. My Admission list: Admission No, course, status, rejection reason, link to the print page, link to apply (also when empty). Admin page (mocked admin): rows, reject dialog refuses an empty reason ("Please give a reason") then sends `{remarks}`, approve sends POST and the row shows APPROVED. Logged out `/dashboard/admission`, `/dashboard/admission/new?course=c-c`, print page, `/admin/admissions` → `/login?next=<path+query>`; student on `/admin/admissions` → no-access message, no Approve/Reject; course detail "Apply" → `/dashboard/admission/new?course=<slug>` (logged out via `/login?next=`, logged in → course selected) | no | 26 + 26 |
| `phase3/admission-journeys.spec.ts` | Real stack: student applies through the form (`?course=` prefill, signature, declaration) → print page with Admission No, Reg No, course, PENDING, photo, no full Aadhaar → My Admission and dashboard list it; student B opening A's print page → not found, none of A's data; a real student on `/admin/admissions` → no access. With admin: approve in `/admin/admissions` (search, optional confirm dialog) → student `/dashboard` and `/dashboard/admission` show APPROVED; reject with reason dialog (empty reason refused, nothing sent) → student sees REJECTED + reason | **yes** (gated; admin tests also need `QA_ADMIN_*`) | 5 + 5 |
| `phase3/a11y.spec.ts` | axe (wcag2a/aa, 21a/aa; serious/critical fail) on `/dashboard/admission`, `/dashboard/admission/new` (clean + with errors), the print page, `/admin/admissions` (mocked); then real student pages and real admin page | mocked no; real gated | 7 + 7 |

`phase3/admission.spec.ts` (old fixme skeleton) was replaced by these files; the admission IDOR fixmes in `phase6/security-access.spec.ts` are now covered here (that file keeps the attempt/certificate IDOR fixmes, tagged `@phase4 @phase5`). The old "form.pdf only for the owner" item is out of scope: the contract has no server PDF in Phase 3 (browser Print / Save as PDF).

### UI assumptions the frontend must match (or the PM aligns the tests)
Tests locate controls by schema `name`s and roles with tolerant names; nothing depends on exact headings. Listed in the header of `support/phase3.ts` and each spec:
- Form: `[name=courseSlug]` (select or radios, empty by default without `?course=`), `[name=qualification]`, `input[type=file]` named `signature` with `accept` containing `image`, declaration checkbox named `declaration` **or** labelled like /declare|I confirm|I agree|I hereby|true and correct/; submit button named /^(submit|apply|send|confirm)/; prefilled student name and Reg No visible on the form; client messages from the shared schema; declaration error like /…declaration|confirm|agree… required|must|please…/; signature errors worded like the Phase 2 photo errors.
- After 201 the form goes to `/dashboard/admission/<id>/print`. 409/422 from the server are shown on the form (422 next to the field with `aria-invalid`).
- Print page: Print button named /print|save as pdf/ calling `window.print()`, hidden in print media; site `<header>`/`<footer>` (outside `<main>`) and the WhatsApp link (`https://wa.me/…`) hidden in print media; a CSS `@page { size: A4 }` rule; content fits 794 px; "Pay the fee at the institute office" when the detail has no `bank`; student photo as an `<img>` in `<main>`; unknown/foreign id → text like /not found|does not exist|no admission/.
- `/dashboard/admission`: Admission No, course name, status word (PENDING / APPROVED / REJECTED), rejection remarks, a link whose `href` ends with `/dashboard/admission/<id>/print`, a link to `/dashboard/admission/new`. `/dashboard` keeps the "My Admission" card with Admission No + status.
- `/admin/admissions`: rows as `<tr>`/`[role=row]`/`<li>`/`<article>` containing the Admission No, Reg No, student name, status, with Approve/Reject buttons (or a link to a detail page that has them); search box `[name=q]` or `input[type=search]`; Reject opens a `dialog`/`alertdialog` with `[name=remarks]` and a confirm button /^(reject|confirm|submit|yes)/, showing "Please give a reason" when empty; Approve may open a dialog with /^(approve|confirm|yes)/. A student sees a message like /not authorised|no access|access denied|do not have permission|admins only/. The web proxy must protect `/admin/*` like `/dashboard/*` (`/login?next=`).
- Course detail: a link named /apply/ with `href="/dashboard/admission/new?course=<slug>"` (today it is "Apply for Admission" → `/register`).
- The portal fetches through the same-origin `/api/v1` proxy from the browser (mocks rely on it).

### Seeding the QA admin (LOCAL test DB only)
The admin is created by the API seed when `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set (password ≥ 12 characters). Run it **only** against the local Docker Postgres, never Neon and never with `apps/api/.env`'s database:
```bash
cd apps/api
ADMIN_EMAIL=qa-admin@example.test ADMIN_PASSWORD='<a long local-only password>' \
  DATABASE_URL=postgresql://postgres:postgres@localhost:5433/vishal_computers npm run db:seed
```
PowerShell: `$env:ADMIN_EMAIL="qa-admin@example.test"; $env:ADMIN_PASSWORD="…"; $env:DATABASE_URL="postgresql://postgres:postgres@localhost:5433/vishal_computers"; npm run db:seed`.
Then give the same values to the tests as `QA_ADMIN_EMAIL` / `QA_ADMIN_PASSWORD`. The suite never sends a wrong admin password, so the admin cannot be locked out by the tests.

### How to run Phase 3
Same local stack as §13 (test API on :4001 with a local DB, `MAIL_DRIVER=outbox`, empty Cloudinary vars, `RATE_LIMIT_MULTIPLIER=50`; web built against it on :3130). Never against :4000/:3110 (production database).
```bash
cd tests
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 ALLOW_WRITES=1 SKIP_RATE_LIMIT=1 \
  QA_ADMIN_EMAIL=qa-admin@example.test QA_ADMIN_PASSWORD='…' npx playwright test --grep @phase3
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 npx playwright test --grep @phase3   # read-only part only
```
Per-user apply limit is 10/hour and not scaled by the multiplier: every test registers its own student(s) and applies at most 8 times per student.

### Phase 3 baseline (18 Dec 2026, written before the code landed)
- `npx tsc --noEmit`: exit 0. `npx playwright test --list`: `Total: 515 tests in 21 files`; `--grep @phase3`: `104 tests in 4 files` (API 28, UI 26 + 26, journeys 5 + 5, a11y 7 + 7).
- Not run: backend and frontend are still being built, and the only running servers (:4000/:3110) use the production database.

---

## 15. Phase 4 test matrix (exams & results)

Contract: `packages/shared/src/api.ts` (block "Phase 4: exams & results": `ExamSummaryDto`, `AttemptDto`, `ExamQuestionDto`, `ResultDto`, `SaveAnswersResultDto`, `AttemptSummaryDto`, `AdmissionDetailDto.attempt`), `schemas/portal.ts` (`saveAnswersSchema`), `enums.ts` (`EXAM_RULES`, `GRADE_BANDS`, `gradeFor`). Pages: `/dashboard/exams`, `/dashboard/exams/<attemptId>` (runner + result view), `/dashboard/results`, `/admin/admissions/<id>` (attempt card + reset).
Helpers: `e2e/support/phase4.ts`: exam client on the Phase 2 `AuthClient` (CSRF on POST **and PUT**): `listExams`/`myExams`, `startExam`/`startOk`, `getAttempt`/`attemptOk`, `saveAnswers`/`saveOk`, `submit`/`submitOk`, `listResults`/`results`, `resetAttempt` (admin); **`approvedStudent()`** / `approveForExam()` (apply via API + admin approve, returns the AVAILABLE `ExamSummaryDto`) and the **`examStudent`** fixture; **every response read by these helpers is scanned for answer-key fields** (`correct*`, `isCorrect`, `answer`, `answerKey`, `solution`, …; questions may only have `id, position, text, textHi, options, selectedIndex`); `expectResultConsistent` (percent = score/total·100 to 2 decimals, `grade = gradeFor(percent)`, `passed = percent ≥ passPercent`); server-clock helpers (`serverOffset`, `waitForServerTime`); `mockExams()` (stateful page.route mock: list, start, GET, PUT, submit incl. 409/delay, results, admin reset); UI locators. `e2e/support/qa-db.ts`: **test-only, read-only** peek at `questions.correct_index` in the LOCAL DB (pass-path tests).

| Spec | What it checks | Writes? | Tests |
|---|---|---|---|
| `phase4/exams.api.spec.ts` | Anonymous: GET `/me/exams`, `/me/attempts/:id`, `/me/results` → 401; start / PUT / submit / admin reset without session (valid CSRF) → 401. No admission → `[]`; PENDING admission not listed, start → **403**; no admission → 403; unknown exam id → 403/404. Approved: one AVAILABLE `ExamSummaryDto` (pass mark 40). Start → **201** IN_PROGRESS, questions = `questionCount`, positions 1..N, unique ids, ≤ 4 options, deadline = start + duration, no answer key (key walk + raw text); GET agrees; list IN_PROGRESS. Questions = min(question_count, active bank) (LOCAL DB). Second start → **200 same attempt**, deadline/order/saved answers kept. **6 concurrent starts → one 201, same id**. Save partial, overwrite, null clears, `[]` no-op; foreign questionId (random / another student's attempt) → 422; selectedIndex 4/−1/1.5/"1"/true, missing answers/questionId, 201 items → 422, nothing saved. Submit all-null → SUBMITTED, 0, F, failed, admission APPROVED, dashboard active 1 / completed 0, results + list FINISHED; submit with no body works; second submit (with new answers) → same result; **8 concurrent submits → one result**, one row; after finishing start → 409, save → 409; CSRF missing/wrong → 403, nothing changes; results newest first (two courses). **IDOR**: B GET/PUT/submit A's attempt → 404 with none of A's text, A unchanged, B's lists empty; malformed ids → 400/404. **LOCAL DB**: all correct → 100 %, A+, admission COMPLETED, dashboard completed 1; exactly the pass mark passes, one fewer fails (F, APPROVED); saved answers count and the submit body overrides; reset of a passed attempt → APPROVED, can start again. Admin reset → `{ok:true}`, old attempt 404, AVAILABLE, results empty, start → 201 new id, `AdmissionDetailDto.attempt` follows; student reset → 403; unknown → 404; no CSRF → 403 | anon no; rest gated (+ admin; pass path + `QA_DB_URL`) | 31 (desktop only) |
| `phase4/exam-expiry.api.spec.ts` | `@short-exams`: after deadline + grace PUT → 409, GET → EXPIRED (submittedAt = deadline, saved answers marked), late submit body ignored (same result), start → 409; lazy expiry when `GET /me/exams` is read first (FINISHED, EXPIRED, admission follows pass mark); inside the grace window PUT and submit accepted, answers counted, SUBMITTED. Timing on the **server** clock | gated + `QA_SHORT_EXAMS` (+ `QA_DB_URL` for exact scores) | 3 (desktop only) |
| `phase4/exam-ui.spec.ts` | Read-only (`blockApiWrites` + `mockPortal` + `mockExams`). List: empty state + link to My Admission; AVAILABLE/IN_PROGRESS/FINISHED/UNAVAILABLE cards (Start / Continue → runner / grade+percent / not available); start dialog states duration, question count, pass %; Cancel sends nothing; Confirm one POST → runner. Runner: timer from **server** offset (server ±2 h from client, 10 min left → ~10:00, counting down); Next/Previous + palette; keyboard (Space, ArrowDown); autosave PUT with the chosen answer (valid schema body), debounced (< 3 PUTs for 3 quick clicks, last wins), "saved" status; reload restores answers (incl. answers saved earlier) and timer not reset; submit dialog states unanswered count, Cancel keeps exam; **double-click confirm → one POST**; **timer 0 → one automatic submit** (`page.clock`); 409 on submit → result shown; result view shows score/percent/grade/PASS-FAIL and no option text or "correct answer"; beforeunload cancelled only while in progress; unknown attempt → not found. Results page list + empty state. Admin attempt card + reset dialog (cancel / confirm → POST, card updates). Logged out `/dashboard/exams`, `/dashboard/results`, runner → `/login?next=` | no | 23 + 23 |
| `phase4/exam-journeys.spec.ts` | Real stack: approved student starts from `/dashboard/exams` (dialog), answers 3 questions (autosave reaches the API), **reloads mid-exam** (same attempt, answers checked, timer continues), submits → result view; `/me/results` + `/dashboard/results` list it; dashboard counts follow pass/fail; list shows no Start. Every JSON response scanned for answer keys. Autosave PUT 200 + server-based timer. Admin resets in `/admin/admissions/<id>` → student sees Start again | **yes** (gated + admin) | 3 + 3 |
| `phase4/a11y.spec.ts` | axe (serious/critical fail) on `/dashboard/exams` (+ start dialog), runner (+ submit dialog), result view, `/dashboard/results` (mocked); real list/runner/result/results (gated) | mocked no; real gated | 5 + 5 |

`phase4/exam.spec.ts` (fixme skeleton) was replaced by these files. The attempt IDOR fixmes in `phase6/security-access.spec.ts` are now covered by `exams.api.spec.ts` (that file keeps the certificate IDOR fixme, `@phase5`). `scripts/check-links.mjs`: `/dashboard/exams` and `/dashboard/results` are seed pages; the old `/exam(s)`, `/result(s)` expected-missing patterns are removed (only certificates stay allow-listed).

### Preconditions (LOCAL test DB only; never Neon, never the DB in `apps/api/.env`)
1. **Questions.** The seed creates exams but no questions. Every course the tests use needs ≥ 1 active question (ideally ≥ `question_count`, 20): load them through the admin CSV import / backend seed on the local DB, or set `QA_EXAM_COURSE=<slug>[,<slug2>]` to the courses that have them (two tests need two courses). The helpers fail with "exam … is UNAVAILABLE: the LOCAL test DB needs active questions" otherwise.
2. **`QA_DB_URL`** (pass path): e.g. `QA_DB_URL=postgresql://postgres:postgres@localhost:5433/vishal_computers`. Used only with `ALLOW_WRITES=1` (the write guard has confirmed `dbLocal`), refused unless the host is localhost, re-checks `/health dbLocal` before connecting, connects with `default_transaction_read_only=on`, runs SELECTs on `questions` / `exams` only, and throws if the attempt's question ids are not in that DB (i.e. it is not the API's DB). `pg` is loaded from `apps/api/node_modules` (no new dependency).
3. **`QA_SHORT_EXAMS=1`** (deadline tests): before the run, on the LOCAL DB: `UPDATE exams SET duration_min = 1;` and afterwards `UPDATE exams SET duration_min = 15;`. The tests fail with a clear message if an attempt does not last 1 minute. Run them separately (each waits ~75 s); other Phase 4 tests tolerate 1-minute exams but the real journey is more comfortable at 15.

### How to run Phase 4
Same local stack as §13/§14 (test API on :4001, local DB, `MAIL_DRIVER=outbox`, empty Cloudinary vars, `RATE_LIMIT_MULTIPLIER=50`; web built against it on :3130). Never against :4000/:3110 (production database).
```bash
cd tests
# read-only part (mocked UI, anonymous API)
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 npx playwright test --grep @phase4
# full (writes + admin + pass path), 15-minute exams
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 ALLOW_WRITES=1 SKIP_RATE_LIMIT=1 \
  QA_ADMIN_EMAIL=qa-admin@example.test QA_ADMIN_PASSWORD='…' \
  QA_DB_URL=postgresql://postgres:postgres@localhost:5433/vishal_computers \
  npx playwright test --grep @phase4 --grep-invert @short-exams
# deadline tests, after UPDATE exams SET duration_min = 1 on the LOCAL DB
QA_SHORT_EXAMS=1 WEB_URL=… API_URL=… ALLOW_WRITES=1 QA_ADMIN_EMAIL=… QA_ADMIN_PASSWORD=… QA_DB_URL=… \
  npx playwright test --grep @short-exams
# load (k6, local only)
k6 run -e API_URL=http://localhost:4001 -e N=50 -e QA_ADMIN_EMAIL=… -e QA_ADMIN_PASSWORD=… load/exam-submit.k6.js
```
PowerShell: `$env:QA_SHORT_EXAMS="1"; $env:QA_DB_URL="postgresql://…@localhost:5433/…"; npx playwright test --grep "@short-exams"`.

### UI assumptions the frontend must match (or the PM aligns the tests)
Listed in the headers of `support/phase4.ts` and each spec: runner route `/dashboard/exams/<attemptId>` (one constant `runnerPath`); Start/Continue as button or link (`/^(start|begin|take)/i`, `/^(continue|resume)/i`); start dialog (role dialog/alertdialog) with duration "N min", question count, "40%", cancel/confirm buttons; countdown `role="timer"` in mm:ss from `deadlineAt − serverNow`; one question at a time in a `radiogroup` with radios named by option text; Next/Previous buttons; palette = `navigation` named /question/i with one button/link per number (mobile may open it with a "Questions" button); a visible "saved" status; Submit `/^submit/i` → dialog with the unanswered count; auto-submit at 0; 409 → re-read and show the result; result/results show "score / total" (or "out of"), percent with "%", grade, PASS/FAIL words, never correct answers; beforeunload cancelled only while in progress; empty texts (`NO_EXAMS_TEXT`, `NO_RESULTS_TEXT`, `UNAVAILABLE_TEXT`, `EXAM_NOT_FOUND_TEXT`); admin detail attempt card + Reset `/^reset/i` → confirm dialog.

### Phase 4 baseline (19 Dec 2026, written before the code landed)
- `npx tsc --noEmit`: exit 0, no output. `npx playwright test --list`: `Total: 591 tests in 25 files`; `--grep @phase4`: `96 tests in 5 files` (API 31, expiry 3, UI 23 + 23, journeys 3 + 3, a11y 5 + 5).
- Not run: backend and frontend are still being built, and the only running servers (:4000/:3110) use the production database.

---

## 16. Phase 5 test matrix (certificates)

Contract: `packages/shared/src/api.ts` (block "Phase 5: certificates": `CertificateStatus`, `CertificateDto`, `CertificateDetailDto`, `CertificateVerifyDto`, `AdmissionDetailDto.certificate`, `DashboardDto.counts.certificates`), `schemas/portal.ts` (`revokeCertificateSchema`), `schemas/public.ts` (`certificateNoSchema`), `enums.ts` (`EXAM_RULES.certificateDelayDays` = 7). Pages: `/dashboard/certificates`, `/dashboard/certificates/<id>`, public `/certificate-verification?id=<certNo>`, `/admin/admissions/<id>` (certificate panel).
Helpers: `e2e/support/phase5.ts` (all Phase 5 UI locators live here, one place to align at merge): certificate client on the Phase 2 `AuthClient` (`listCertificates`/`myCertificates`, `getCertificate`/`certificateOk`, `getCertificatePdf`, `emailCertificate`, admin `revokeCertificate`/`revokeOk`, `restoreCertificate`/`restoreOk`, public `verify`/`verifyRaw`, `dashboardCertificates`, `outboxWithAttachments`); `passedStudent()` / `passExam()` (Phase 4 `approvedStudent` + all answers correct from the read-only `qa-db.ts`), `failedStudent()`; fixtures `passed` (PENDING) and `released` (AVAILABLE); DTO assertions (status/available/revoked consistency, `availableAt = resultAt + 7 days`, marks/grade/percent/resultAt match the result, cert year = IST year, detail fields match student + course, `verifyUrl` absolute and ending in `/certificate-verification?id=<certNo>`); **`releaseCertificate(id)`** (below); QR decoding (`decodeQr`: element screenshot + `jsqr` + `pngjs`, both devDependencies of `tests/`); `mockCertificates()` (stateful page.route mock: list, detail 403 PENDING/REVOKED with messages, 404, pdf 200/409, email 200/409/429 + delay, admin revoke (schema-validated)/restore with 409 rules, public verify).

| Spec | What it checks | Writes? | Tests |
|---|---|---|---|
| `phase5/certificates.api.spec.ts` | Anonymous: GET list / detail / pdf → 401; POST email / admin revoke / restore (valid CSRF) → 401; verify unknown → `NOT_FOUND`, malformed → 422. No result → `[]`, dashboard 0; **failing student → no certificate** (list, student + admin admission detail, dashboard); unknown/malformed ids → 404/400 (admin revoke/restore unknown → 404). **Pass → exactly one PENDING** certificate, `availableAt = resultAt + 7 d`, matches the result, `AdmissionDetailDto.certificate` (student + admin), re-submit creates none, dashboard 0; **6 concurrent passing submits → one certificate**; PENDING detail/pdf/email → **403** "available on …" (year present), verify → `NOT_FOUND`, nothing emailed; **admin reset of that attempt → 409**. Released: detail matches student/course/attempt, `issuedOn` YYYY-MM-DD, verifyUrl, dashboard 1; **PDF** 200 `application/pdf`, `attachment; filename="<certNo>.pdf"`, `no-store`, `%PDF`, > 1 KB; **Email me** 200 `{ok:true}` and the outbox mail to the student's email has `<certNo>.pdf` (`application/pdf`); **verify VALID** has exactly `status, certNo, studentName, courseName, grade, issuedOn` (no Reg No / email / mobile / Aadhaar / DOB / id), lower-case accepted; **revoke** → CertificateDto REVOKED with reason, verify REVOKED (`{status, certNo}` only), detail/pdf/email 403, list + admin detail REVOKED with reason, dashboard 0; revoke again → 409; **restore** → AVAILABLE, reason cleared, same certNo, verify VALID, dashboard 1; restore again → 409; reason missing/blank/short/301 chars → 422; admin revoke/restore without CSRF → 403; **IDOR** B → 404 on A's detail/pdf/email (no certNo/name in body), B's list empty, nothing mailed; students → 403 on revoke/restore; email without CSRF → 403; **email limit** 3/h → 429 (unless `SKIP_RATE_LIMIT`); list newest first over two courses (skips without a second course) | anon no; rest gated (+ admin; pass/release + `QA_DB_URL`) | 23 (desktop only) |
| `phase5/certificate-ui.spec.ts` | Read-only (`blockApiWrites` + `mockPortal` + `mockCertificates`). List: empty state; PENDING card with the date, no view link, no cert no; AVAILABLE link → certificate page; REVOKED card with reason; `data-status` per card. Certificate page: AVAILABLE shows name, father, Reg No, course, Cert ID, marks, grade, QR with `data-verify-url`, 3 actions; PENDING → "available on" message, no certificate/actions; REVOKED → message + reason; unknown → not found; Download → `<certNo>.pdf` download; Download 409 → "Print / Save as PDF" message; Email → success, **double click → one POST**; Email 429 → "try later"; **Print** → `window.print()` once, `@page … landscape` rule, print media hides header/footer and the 3 buttons, certificate fits A4 landscape width (1123 px) and is wider than tall, no overflow; logged out → `/login?next=`. Admin panel: **Revoke** dialog — Cancel sends nothing, empty reason → message and no POST, Confirm POSTs `{reason}` once, panel REVOKED + reason; **Restore** dialog — Cancel sends nothing, double-click Confirm → one POST, panel AVAILABLE. Verify page `?id=`: VALID (name, course), REVOKED (no name), PENDING/unknown → not found, lower-case normalised, malformed → no API call | no | 19 + 19 |
| `phase5/certificate-journeys.spec.ts` | Real stack: pass (API) → My Certificates PENDING with the date → `releaseCertificate` → AVAILABLE → open from the list → certificate shows name, Reg No, Cert ID, course → **QR scan** (screenshot of `certificate-qr` decoded with jsQR = `data-verify-url` = API `verifyUrl`) → Download `<certNo>.pdf` + Email me 200 → open the scanned URL (path + query on WEB_URL's origin) → VALID with the name → admin revokes in `/admin/admissions/<id>` (dialog + reason) → verify page REVOKED (no name) → admin restores → VALID | **yes** (gated + admin + `QA_DB_URL`) | 1 + 1 |
| `phase5/a11y.spec.ts` | axe (serious/critical fail): list empty + 3 states, certificate page AVAILABLE + PENDING message, verify page VALID / REVOKED / NOT_FOUND (mocked); real list, certificate page, verify VALID (gated) | mocked no; real gated | 6 + 6 |

`phase5/certificate.spec.ts` (fixme skeleton) was replaced by these files. The certificate IDOR fixme in `phase6/security-access.spec.ts` is replaced by a note pointing to `certificates.api.spec.ts`. `scripts/check-links.mjs`: `/dashboard/certificates` is a seed page; the `/certificate(s)` expected-missing pattern is removed (the allow-list is now empty). `load/verify.k6.js` (not run): public verify under load, refuses non-localhost and `/health` without `dbLocal: true`.

### Preconditions (LOCAL test DB only; never Neon, never the DB in `apps/api/.env`)
1. Everything from §15 (questions for the exam course, `QA_DB_URL`, QA admin).
2. **`releaseCertificate(id)`**: the only DB write the harness makes. Refuses unless `ALLOW_WRITES=1`, `QA_DB_URL`'s host is localhost/127.0.0.1/::1, and both `API_URL/api/v1/health` and `WEB_URL/api/v1/health` report `dbLocal: true` with the **same** `instance`; refuses any id that is not a UUID; runs exactly `update certificates set available_at = now() - interval '1 minute' where id = $1::uuid` and throws if it touched ≠ 1 row (then `QA_DB_URL` is not the API's DB). `pg` is loaded from `apps/api/node_modules`.
3. Test API with `MAIL_DRIVER=outbox` and an outbox that records attachments (`GET /dev/outbox` items with `attachments: [{ filename, contentType }]`).
4. Email-limit test: run against an API with `RATE_LIMIT_MULTIPLIER` ≤ 10 and pass `QA_RATE_LIMIT_MULTIPLIER` to match, or skip it (`SKIP_RATE_LIMIT=1`; it is skipped automatically when 3 × multiplier > 30).
5. `npm ci` in `tests/` (new devDependencies `jsqr`, `pngjs`, `@types/pngjs`).

### How to run Phase 5
Same local stack as §15 (test API on :4001, local DB, outbox mail, empty Cloudinary vars; web built against it on :3130). Never against :4000/:3110.
```bash
cd tests
# read-only part (mocked UI, anonymous API)
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 npx playwright test --grep @phase5
# full (writes + admin + pass + release)
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 ALLOW_WRITES=1 SKIP_RATE_LIMIT=1 \
  QA_ADMIN_EMAIL=qa-admin@example.test QA_ADMIN_PASSWORD='…' \
  QA_DB_URL=postgresql://postgres:postgres@localhost:5433/vishal_computers \
  npx playwright test --grep @phase5
# load (k6, local only; start the API with a large RATE_LIMIT_MULTIPLIER, verify allows 30/min/IP)
k6 run -e API_URL=http://localhost:4001 -e VUS=20 -e DURATION=30s load/verify.k6.js
```

### UI assumptions the frontend must match (or the PM aligns `support/phase5.ts`)
Test ids `certificate-card` (`data-status` PENDING/AVAILABLE/REVOKED, contains the course name; PENDING shows the `availableAt` date in a common format — `dateText()`; AVAILABLE contains a link whose href ends with the certificate id; REVOKED shows the reason), `certificates-empty`, `certificate-view`, `certificate-qr` (`data-verify-url`), `download-pdf` (a button that fetches the PDF, so a 409 shows a message, and saves `<certNo>.pdf`), `email-certificate`, `print-certificate`, admin `certificate-panel` (certNo + status word + reason), `revoke-certificate` / `restore-certificate` (open a role dialog/alertdialog), `confirm-revoke` / `confirm-restore`; reason control `[name="reason"]`/textarea; Cancel button `/^(cancel|no|close|go back|keep)/i`; reason required shown inside the dialog. Messages: `PENDING_TEXT`, `REVOKED_TEXT`, `CERT_NOT_FOUND_TEXT`, `PRINT_INSTEAD_TEXT`, `EMAIL_SENT_TEXT`, `TOO_MANY_TEXT`. Print: `@page { size: A4 landscape }`, header/footer and the three buttons hidden. Verify page reads **`?id=`** (the Phase 1 page currently reads `?certNo=`; `phase1/certificate-verify.spec.ts` still tests `?certNo=` — keep both or update that test at merge).

### Phase 5 baseline (19 Dec 2026, written before the code landed)
- `npx tsc --noEmit`: exit 0, no output. `npx playwright test --list`: `Total: 648 tests in 28 files`; `--grep @phase5`: `75 tests in 4 files` (API 23, UI 19 + 19, journeys 1 + 1, a11y 6 + 6).
- Not run: backend and frontend are still being built.

## 17. Phase 6 test matrix (admin panel)

Contract: `packages/shared/src/api.ts` (block "Phase 6: admin panel": endpoint list, ROLE MATRIX, `Admin*Dto`, `NotificationDto` / `NotificationListDto`, `STAMP_ORDER_FLOW`, `QUESTION_CSV_FIELD` / `_COLUMNS` / `_LIMITS`, `GALLERY_IMAGE_FIELD`, `DashboardDto.unreadNotifications`), `schemas/admin.ts` (every body and query). Pages: `/admin`, `/admin/students[/<id>]`, `/admin/results`, `/admin/certificates`, `/admin/enquiries`, `/admin/stamp-orders`, `/admin/notifications`, `/admin/account` (STAFF + ADMIN); `/admin/courses`, `/admin/exams`, `/admin/exams/<id>/questions`, `/admin/janseva-services`, `/admin/stamp-types`, `/admin/gallery`, `/admin/settings`, `/admin/users`, `/admin/audit-log` (ADMIN only); student `/dashboard/notifications`.

Helpers: `e2e/support/phase6.ts` — **every Phase 6 UI locator and message regex lives here** (`TID`, `PAGE_READY`, `STAT_LINKS`, `FORM_TEXT`, …, one place to align at merge); an API client for every admin endpoint (`call()` with CSRF on POST/PATCH/PUT/DELETE + typed `…Ok` wrappers); `ADMIN_ROUTES` (the route table of the role matrix: every Phase 3–6 admin route, ADMIN_ONLY flag, valid body for id routes); fixtures `staff` (worker: QA admin creates `qa-staff-<rand>@example.test` with a random password via `POST /admin/users`, logs it in on its own context, deletes it after), `matrixStudent` (worker), `staffPage`; CSV builder/parser (`questionCsv`, `qRow`, `toCsv`, `parseCsv`, BOM), `expectAudit()`, `expectNoSecrets()` (no `aadhaarEnc`/hash/password-hash keys or text, no full Aadhaar), `expectCsvHeaders()`, and `mockAdmin()` — a stateful `page.route()` mock of the whole admin API (role rules, shared-schema validation → 422 `fields`, stamp-order flow → 409, user self rules → 409, CSV import answers, student notifications + dashboard unread count). Also fixed: `support/phase3.ts` `fakeDashboard()` gains the now-required `unreadNotifications: 0`.

| Spec | What it checks | Writes? | Tests |
|---|---|---|---|
| `phase6/role-access.api.spec.ts` | Table-driven over all 51 admin routes (method + path, dummy UUID / slug): anonymous (writes with a valid CSRF pair) → 401, forged session cookie → 401; student → 403; STAFF → 403 on ADMIN_ONLY, the normal answer elsewhere (404 dummy id / 422 probe body / 200); ADMIN never 403 (DELETE `/admin/settings/bank` only probed as STAFF/student); STAFF `GET /auth/me` + `POST /me/password` work; every write as ADMIN without / with a wrong CSRF token → 403 `CSRF_FAILED`; every id route as ADMIN with malformed ids (`not-a-uuid`, `1`, `' OR 1=1--`, truncated UUID, 300 chars) and an unknown id → 404, never 500. Bank setting snapshotted + restored | anonymous no; rest gated | 207 (desktop only) |
| `phase6/admin.api.spec.ts` | Stats shape (ADMIN + STAFF). Students: search by Reg No (any case) / email / mobile / name, detail with `aadhaarMasked` only and no secrets, paging, newest first, 422 on q > 80 / limit 101 / page 0, admissions count; lockout → `unlock` → login works, audited (ADMIN and STAFF actor); students CSV (text/csv, attachment, no-store, BOM, no Aadhaar). Results: failed attempt row + filters `passed` / `status` / `courseSlug` / `q`, 422s, student detail results, results CSV; certificates filters; PENDING certificate row by cert no / Reg No / name (needs `QA_DB_URL`). Enquiries: public enquiry NEW → CONTACTED → CLOSED, filters, 422, honeypot not saved, STAFF actor in audit. Stamp orders: every jump checked against `STAMP_ORDER_FLOW` (200 or 409), price set / cleared / 422, DELIVERED and CANCELLED final. Notifications: STUDENT by Reg No (lower-case accepted) → only that student, history row (recipients 1), read one, another student's id ignored, 422s, CSRF, read all → unread 0 + dashboard 0, audit meta without the body; ALL → `sent` ≥ students, one history row; unknown Reg No 404/422; STAFF may send; anonymous 401. Courses: create → exam created, on public `GET /courses` at once, duplicate slug (any case) 409, bad slug 422, update visible on `GET /courses/<slug>`, slug not editable, deactivate → hidden + 404. Exam settings + 422s. Questions CRUD, `active` filter, 422 (3 options, duplicate options, correctIndex 4), delete never-used 200 / unknown 404, **delete used (drawn in an attempt) → 409 "switch it off"**. CSV (serial, own course): dry run 200 + preview + nothing saved; commit 201 (letter → index, Hindi); duplicates in exam / in file skipped; bad rows → 422 `row N` fields + nothing saved; BOM + CRLF + quoted commas / quotes / newlines; > 500 rows, no header, wrong header, PNG → 4xx; export headers + columns + round trip (0 added, all duplicates); cells starting `= + - @` escaped. Janseva / stamp types: create, duplicate 409, public list, update, deactivate hides. Gallery (filesLocal): upload PNG, public list, caption update, 415 / 413 / 422, delete (stored file gone, 404 again). Settings: bank PUT → admission detail shows it, DELETE hides it, 422s, restored; contact PUT → `GET /settings/public`, 422s, restored. Users: create, duplicate 409, 422s, role change and password reset end sessions, old password refused, delete ends sessions; self role change / self delete 409; deleted user's audit rows lose the actor email. Audit log: newest first, filters, from/to, 422s. No secrets in any admin GET | yes (gated: `ALLOW_WRITES` + `QA_ADMIN_*`) | 42 (desktop only) |
| `phase6/admin-ui.spec.ts` | Read-only (`blockApiWrites` + `mockPortal` + `mockAdmin`). Menu: ADMIN sees every page, STAFF no ADMIN-only links; STAFF on each ADMIN-only page → `admin-only-panel`, none of the page controls; CSV download only for ADMIN. Dashboard: `stat-card` numbers and links (`admissions.pending` → `/admin/admissions?status=PENDING`, `enquiries.new`, `certificates.pending`, `stampOrders.open`), click → filtered list request. Paging / search / status in the URL (next page → `?page=2` + request, reload keeps it, `?status&q` applied on load). Stamp orders: only `STAMP_ORDER_FLOW` actions (`data-to`), one PATCH. Notifications: ALL confirm dialog (cancel sends nothing), STUDENT needs Reg No. Users: add dialog validates (≥ 12) then POST; delete confirm; own row not deletable. Student detail masked Aadhaar + unlock. Courses: new slug editable + client validation + POST passing `courseSchema`; edit slug locked + PATCH. Exams: `no-questions-badge`. Question form validation + POST passing `questionSchema`. CSV import: dry run → preview → commit; 422 rows in `csv-errors`, no commit. Gallery delete confirm. Bank / contact form validation + PUT passing the schemas. `/dashboard/notifications`: unread items, badge, mark all read, empty state. No horizontal overflow on every admin page + notifications | no | 44 + 44 |
| `phase6/admin-journeys.spec.ts` | Real stack: admin creates a course in the UI → `/courses/<slug>` shows it within 90 s (polled; `test.slow()`) → CSV import in the UI (preview → commit) → student applies, is approved, sits the exam (API) → admin sends a STUDENT notification in the UI → student sees the unread badge on `/dashboard`, the unread item, marks all read (persists after reload). Course switched off in `finally`. STAFF user: no Settings in the menu, `/admin/settings` → `admin-only-panel`, no bank / contact form | gated | 2 + 2 |
| `phase6/a11y.spec.ts` | axe (serious/critical fail) on all 18 admin pages (mocked ADMIN), the admin-only panel as STAFF, and `/dashboard/notifications` | no | 20 + 20 |

`phase6/security-access.spec.ts`: the five fixme placeholders are gone (covered by the files above); the file is now a note pointing to where each access rule is tested. `scripts/check-links.mjs`: `/dashboard/notifications` is a seed page (redirects to `/login` when logged out); admin pages are not seeded (behind login + roles).

### Preconditions (LOCAL test DB only)
1. Everything from §14 / §15: QA admin seeded, a course with active questions for the results test (`QA_EXAM_COURSE`), `QA_DB_URL` for the certificate-row test (skipped without it).
2. Test API with empty Cloudinary vars (`filesLocal: true`) for the gallery test (skipped otherwise; the write guard already requires it with `ALLOW_WRITES=1`).
3. **Run Phase 6 writes on their own** (`--grep @phase6`), not in the same run as `@smoke` / `@phase1`: while a QA course / Janseva service / stamp type exists (seconds; up to ~3 minutes for the journey) the public lists are not equal to the seed, which those suites assert. Everything created is switched off at the end (courses, services and stamp types can only be deactivated, not deleted), contact and bank settings are restored, staff users are deleted.
4. A notification to ALL adds one unread row for every verified student in the test DB (harmless; no other suite counts notifications).

### How to run Phase 6
```bash
cd tests
# read-only part (mocked UI + a11y, anonymous matrix)
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 npx playwright test --grep @phase6
# full
WEB_URL=http://localhost:3130 API_URL=http://localhost:4001 ALLOW_WRITES=1 SKIP_RATE_LIMIT=1 \
  QA_ADMIN_EMAIL=qa-admin@example.test QA_ADMIN_PASSWORD='…' QA_EXAM_COURSE=<slug with questions> \
  QA_DB_URL=postgresql://postgres:postgres@localhost:5433/vishal_computers npx playwright test --grep @phase6
```

### UI assumptions the frontend must match (or the PM aligns `support/phase6.ts`)
Listed in full in the header of `support/phase6.ts`. In short: `<nav aria-label="Admin menu">` with `<a href="/admin/…">` per page (STAFF: no ADMIN-only links); the test ids requested from developer A (`admin-stats`, `stat-card[data-key=<group>.<field>]`, `data-table`, `pagination`, `search-box`, `status-filter`, `csv-download`, `admin-only-panel`, `*-row`, `unlock-account`, `order-status-action[data-to]`, `notification-form`, `notification-history`, `add-user`, `notification-item[data-read]`, `mark-all-read`, `unread-badge`) and B (`course-row[data-slug][data-active]`, `add-course`, `course-form`, `exam-row[data-course]`, `exam-settings`, `no-questions-badge`, `question-row[data-used]`, `add-question`, `question-form`, `csv-import|preview|errors|commit|template|export`, `janseva-row`, `stamp-type-row`, `gallery-item`, `gallery-upload`, `bank-form`, `contact-form`); controls named like the schema fields; list state in the URL (`page`, `q`, `status`); confirm dialogs (role dialog/alertdialog) for notify ALL, delete user, delete image; shared Zod messages; course slug disabled/readOnly on edit; choosing a CSV file triggers the dry run (or a Preview button does).

### Phase 6 baseline (20 Dec 2026, written before the code landed)
- `npx tsc --noEmit`: exit 0, no output (after adding `unreadNotifications` to `fakeDashboard`). `npx playwright test --list`: `Total: 1019 tests in 32 files`; `--grep @phase6`: `381 tests in 5 files` (role matrix 207, admin API 42, UI 44 + 44, journeys 2 + 2, a11y 20 + 20).
- Not run: backend and both frontends are still being built.
