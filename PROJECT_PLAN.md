# Vishal Computers Seohara: Project Plan (HLD + LLD)

**Goal:** Rebuild https://6b06cb9c30847.site123.me as our own full-stack website, with a frontend, a backend API, a database, an admin panel and a deployment. It should have the same pages, content and features, with real security (hashed passwords, server-side exam marking, protected student documents).

**Source of truth:** only the live site123 site, analysed on 12 Dec 2026. No other earlier reference is used.

---

## 1. Analysis of the current site

### 1.1 Public pages
| Page | What it has |
|---|---|
| Home | Top bar (2 phones, address, hours, Verify Certificate), header (Register / Login), hero (EN + HI), 4 stats (13+ courses, 15+ Janseva services, 10+ stamp types, 100% job-focused), 3 service cards, About, 6 popular courses, 6 "Why choose us" cards, CTA, footer, floating WhatsApp |
| About | Story, 4 values, 3 stats, visit-us block |
| Computer Education / Courses | 13 courses: name EN + HI, category, duration, fee |
| Course detail (`/courses/{slug}`) | Description, syllabus, fee, duration, Apply / WhatsApp / Call |
| Janseva Kendra | 5 groups (Aadhaar, PAN, Certificates, Govt Schemes, Other): about 30 services, each with Apply (→ contact) and WhatsApp; disclaimer "not an official government website" |
| Stamps | 10 stamp types (size + price ₹300–₹500); **order form**: name, mobile, email, type, size, quantity, text, address, reference image upload |
| Gallery | Photos loaded dynamically |
| Contact | Address, phones, hours, **enquiry form**: name, phone, email, subject (4 options), message |
| Privacy, Terms | Legal text |
| Certificate Verification | Input: Certificate ID (`VCS-2026-XXXXXX`) or QR scan |

### 1.2 Student portal (needs a backend)
| Feature | Details seen on site |
|---|---|
| Register | Full name, father, mother, DOB, gender, mobile, email, address, district, state, PIN, **Aadhaar + consent** (masked to last 4 digits), **photo (required)**, password ×2 → **6-digit email OTP** → auto **Student Registration ID** |
| Login | Email **or** Registration ID + password, Remember me |
| Forgot password | Email → 6-digit code → verify → new password |
| Dashboard | Counters (total / active / completed courses, certificates), profile card, Edit Profile (with photo), Change Password, My Admissions, Print Admission Form, My Courses, Progress, Online Exam, Results, Certificates, Notifications, Logout |
| Online admission | Login required; personal details (prefilled), qualification, course, optional signature upload → **printable A4 admission form** (Admission No, Reg No, photo, bank details for fees, declaration, signatures, office-use box) |
| Online exam | Per course, timed MCQ: **15 minutes**, **pass mark 40%**, automatic checking, result saved to dashboard |
| Certificates | Issued after passing; available **about 7 days after the result**; contains name, parent, course, Reg No, duration, marks, grade, **QR**, Certificate ID, issue date, signature/seal; Download/Print, **Email me** |
| Verify | Public lookup by Certificate ID or QR |

### 1.3 Implied but not visible: Admin panel
The site has no admin page, but its flows need one: approving admissions, managing courses, the question bank, results, issuing and revoking certificates, reading enquiries and stamp orders, the gallery, notifications and settings.

---

## 2. High-Level Design (HLD)

### 2.1 Architecture
```mermaid
flowchart LR
  U[Visitor / Student / Admin<br/>Browser, mobile first] -->|HTTPS| WEB[Frontend: Next.js on Vercel Hobby<br/>public pages SSG + portal + admin UI, CDN + HTTPS]
  WEB -->|/api/* same-origin proxy rewrite| API[Backend: NestJS REST API<br/>Render Free web service]
  API --> DB[(PostgreSQL<br/>Neon Free)]
  API --> S3[(Cloudinary Free<br/>private photos, signatures, stamp refs)]
  API --> MAIL[Brevo Free<br/>OTP, certificates, alerts]
  GHA[GitHub Actions cron] -->|daily cleanup + backup| API
```

### 2.2 Key decisions
| Area | Decision | Why |
|---|---|---|
| Frontend | **Next.js (App Router) + TypeScript + Tailwind CSS**; React Hook Form + Zod; TanStack Query in the portal | Public pages are pre-rendered for speed and SEO; one framework covers the public site, portal and admin |
| Backend | **NestJS + TypeScript + Prisma ORM** | Clear modules (controller → service → repository), guards for auth and roles, easy to test |
| Database | **PostgreSQL** | Relational data with transactions and unique constraints (one exam attempt, unique certificate IDs) |
| Cache / jobs | **No Redis, no worker** (keeps cost at ₹0): rate limits in a Postgres table; certificate release and exam expiry are worked out when read (`available_at <= now`, `deadline_at < now`); a daily GitHub Actions cron calls a protected cleanup endpoint | Free hosts give one web service; this removes the need for an always-on worker |
| Files | **Cloudinary Free** with `authenticated` delivery; short-lived signed URLs | Student photos and IDs are never public links; no card needed to sign up |
| Email | **Brevo Free** (about 300 emails/day) | OTP codes, password reset, certificate email |
| PDF + QR | `pdf-lib` + `qrcode` on the server | Certificates and admission forms cannot be forged in the browser |
| Shared code | `packages/shared`: Zod schemas, DTO types, constants | One contract for frontend and backend; validation is the same on both sides |
| Repo | **One repository, separate npm packages** (`packages/shared`, `apps/api`, `apps/web`, `tests`, each with its own lockfile); apps use shared via `file:` link | Agents can install in parallel without lockfile clashes; Vercel and Render each build one folder; no global tools needed |
| Language | English + Hindi side by side on every page, as on the current site | Same as the reference |

### 2.3 Deployment (HLD): ₹0 per month
```mermaid
flowchart TB
  GH[GitHub repo] -->|push / PR| CI[GitHub Actions<br/>lint, typecheck, unit, e2e]
  CI -->|branch develop| STG[Staging<br/>Vercel preview deploy + Render preview + Neon branch]
  CI -->|branch main, after your OK| NET
  subgraph PROD[Production, all free tiers]
    NET[Vercel Hobby<br/>Next.js web + CDN + HTTPS] -->|/api/* rewrite| REN[Render Free<br/>NestJS API]
    REN --> NEON[(Neon Free Postgres)]
    REN --> CLD[(Cloudinary Free)]
    REN --> BRV[Brevo Free email]
  end
  CRON[GitHub Actions cron] -->|daily cleanup + pg_dump| NEON
  CRON -->|encrypted backup| ART[(Private GitHub backup repo)]
  UP[UptimeRobot Free] --> NET
```

| Need | Free service | Free limit (approx., check at signup) | Card needed? |
|---|---|---|---|
| Frontend hosting + CDN + HTTPS | **Vercel Hobby (free)** | ~100 GB bandwidth/month, preview deploy for every branch | No |
| Backend API | **Render Free web service** | 750 instance hours/month; **sleeps after ~15 min idle, ~30–60 s cold start** | No |
| Database | **Neon Free Postgres** | 0.5 GB storage, scales to zero, branches for staging | No |
| File storage | **Cloudinary Free** | ~25 credits/month (storage + bandwidth combined) | No |
| Email | **Brevo Free** | ~300 emails/day | No |
| Source, CI/CD, cron, backups | **GitHub Free** (private repos) | 2,000 Actions min/month | No |
| Uptime monitoring | **UptimeRobot Free** | 50 monitors, 5-min checks | No |
| Domain | **Free subdomain** (e.g. `vishal-computers.vercel.app`) | n/a | No |

**Vercel (your choice):** Next.js runs natively with no adapter, and every branch gets its own preview URL. **Note:** Vercel's terms limit the Hobby plan to personal, non-commercial use. If Vercel ever asks you to upgrade, the same app moves to Netlify Free or Cloudflare Pages Free with only a config change, because the code uses no Vercel-only features.

**Trade-offs of ₹0**
- **API cold start.** After about 15 minutes with no visitors, the first portal request (login, verify) takes 30–60 s. Public pages are not affected, because they are static on Vercel's CDN. The frontend shows "Waking up the server…" instead of an error.
- **Domain.** A free `.vercel.app` subdomain costs nothing. A custom domain (`.com`, `.org`) has a yearly registration fee. If you already own one, it connects to Vercel free.
- **Free limits.** These are enough for one institute with hundreds of students. Uploads are capped (photo ≤ 2 MB, 1 photo + 1 signature per student) to stay inside Cloudinary's limit.
- **Free tiers can change.** The API is plain Node with a Dockerfile, so moving to another host later is a config change, not a rewrite.

**Zero-cost alternative with no cold starts:** an Oracle Cloud "Always Free" VM running Docker Compose (web + api + Postgres). It is always on, but signup needs a debit/credit card for identity checks (not charged), and it takes more setup and upkeep. We can switch to it later if cold starts become a problem.

- Environments: **local** (Postgres without Docker, started by an npm script; Docker Compose optional), **staging** (preview deploys + a Neon branch), **production**. Secrets live only in Vercel/Render environment variables and GitHub secrets.

### 2.4 Security (HLD)
- Passwords hashed with **argon2id**. Sessions are **opaque tokens in httpOnly, Secure, SameSite=Lax cookies**, stored hashed in the DB. Nothing is kept in localStorage.
- **CSRF** token on every state-changing request. **Rate limits** on login, OTP, enquiry and stamp-order endpoints. Account lockout after repeated failures.
- **RBAC:** `student`, `staff`, `admin`. Every query is scoped to the owner, which prevents IDOR (student A reading B's results).
- Aadhaar is **encrypted at rest** (AES-256-GCM) and only the last 4 digits are shown. Consent is timestamped.
- Uploads are checked for type and size (jpg/png/webp ≤ 2 MB; pdf where allowed), stored privately and served by signed URL only.
- Exam answers and the answer key never reach the browser before submission. The timer is held on the server.
- Security headers (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy), `npm audit` in CI, and an audit log of admin actions.

---

## 3. Low-Level Design (LLD)

### 3.1 Repository layout
```
vishal-computers/
├─ apps/
│  ├─ web/                 # Next.js — Frontend agent
│  │  └─ src/app/
│  │     ├─ (public)/      # home, about, computer-education, courses/[slug], janseva-kendra,
│  │     │                 # stamps, gallery, contact, privacy, terms, certificate-verification
│  │     ├─ (auth)/        # register, login, forgot-password
│  │     ├─ (student)/     # dashboard, profile, admission, admission/[id]/print, exam/[id],
│  │     │                 # results, certificates, certificates/[id], notifications
│  │     └─ admin/         # dashboard, students, admissions, courses, exams, questions,
│  │                       # certificates, enquiries, stamp-orders, gallery, settings, audit
│  └─ api/                 # NestJS — Backend agent
│     ├─ src/modules/      # one folder per module (see 3.4)
│     └─ prisma/           # schema.prisma, migrations, seed.ts (13 courses, services, stamps)
├─ packages/
│  ├─ shared/              # Zod schemas, DTO types, enums, API route constants (contract)
│  └─ config/              # eslint, tsconfig, tailwind preset
├─ tests/
│  ├─ e2e/                 # Playwright — QA agent
│  └─ load/                # k6 scripts — QA agent
├─ infra/                  # vercel.json, render.yaml, Dockerfile, docker-compose.yml (local), backup script — DevOps agent
├─ .github/workflows/      # CI/CD — DevOps agent
└─ docs/                   # this plan, API (OpenAPI), runbook, test reports — PM
```

### 3.2 Data model
```mermaid
erDiagram
  users ||--o| students : has
  users ||--o{ sessions : has
  students ||--o{ admissions : applies
  courses ||--o{ admissions : for
  courses ||--|| exams : has
  exams ||--o{ questions : contains
  admissions ||--o{ exam_attempts : takes
  exam_attempts ||--o{ attempt_answers : records
  exam_attempts ||--o| certificates : earns
  students ||--o{ notifications : receives
  users ||--o{ audit_logs : performs
```

| Table | Key columns (constraints) |
|---|---|
| `users` | id, email (unique), password_hash, role enum(student, staff, admin), email_verified_at, failed_logins, locked_until, created_at |
| `students` | id, user_id (unique FK), **reg_no** (unique, e.g. `VCS26-000123`), full_name, father_name, mother_name, dob, gender, mobile, address, district, state, pincode, aadhaar_enc, aadhaar_last4, aadhaar_consent_at, photo_key |
| `rate_limits` | key (e.g. `login:ip:…`), window_start, count; PK(key, window_start); old rows deleted by the daily cron |
| `otp_codes` | id, email, purpose enum(register, reset), code_hash, expires_at (10 min), attempts (≤ 5), used_at |
| `sessions` | id, user_id, token_hash (unique), expires_at, remember (bool), ip, user_agent |
| `courses` | id, slug (unique), name, name_hi, category, duration_months, fee, description, syllabus jsonb, popular, is_active, sort |
| `admissions` | id, **admission_no** (unique, `VCS/ADM/2026/0001`), student_id, course_id, qualification, signature_key, status enum(pending, approved, rejected, completed), remarks, reviewed_by, reviewed_at; **unique(student_id, course_id) where status in (pending, approved)** |
| `exams` | id, course_id (unique), duration_min (15), question_count, pass_percent (40), is_active |
| `questions` | id, exam_id, text, text_hi, options jsonb[4], correct_index, is_active |
| `exam_attempts` | id, admission_id, exam_id, started_at, deadline_at, submitted_at, score, total, percent, grade, status enum(in_progress, submitted, expired); **unique(admission_id)** = one attempt (admin can reset) |
| `attempt_answers` | attempt_id, question_id, position, selected_index; PK(attempt_id, question_id) |
| `certificates` | id, **cert_no** (unique random, `VCS-2026-7K3QX9`), attempt_id (unique), student_id, course_id, marks, grade, result_at, available_at (= result_at + 7 days), issued_at, revoked_at, revoke_reason, pdf_key |
| `enquiries` | id, name, phone, email, subject enum, message, status enum(new, contacted, closed), ip_hash, created_at |
| `stamp_orders` | id, order_no, customer_name, mobile, email, stamp_type, size, quantity, required_text, address, reference_image_key, status enum(new, confirmed, ready, delivered, cancelled), price |
| `janseva_services` | id, group, slug, name, name_hi, description, sort (editable list of about 30 services) |
| `stamp_types` | id, name, size, price, description, sort |
| `gallery_images` | id, image_key, caption, caption_hi, sort |
| `notifications` | id, student_id (null = everyone), title, body, created_at, read_at |
| `settings` | key, value jsonb (phones, address, hours, bank details for the admission form, WhatsApp) |
| `audit_logs` | id, actor_id, action, entity, entity_id, meta jsonb, ip, created_at |

**Grades:** A+ ≥ 90, A ≥ 75, B ≥ 60, C ≥ 40, below 40 = Fail (bands to be confirmed by you).

### 3.3 REST API (`/api/v1`)
**Public**
| Method | Path | Purpose |
|---|---|---|
| GET | `/courses`, `/courses/:slug` | Course list and detail |
| GET | `/janseva-services`, `/stamp-types`, `/gallery`, `/settings/public` | Page content |
| POST | `/enquiries` | Contact form (validated, honeypot, rate-limited) |
| POST | `/stamp-orders` | Stamp order + optional reference image |
| GET | `/certificates/verify/:certNo` | Verify: valid / revoked / not found + name, course, grade, date |

**Auth**
| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register` | Validate form + photo, create pending user, email OTP |
| POST | `/auth/register/verify` | Check OTP → activate, generate Reg No, start session |
| POST | `/auth/login` | Email or Reg No + password (+ remember) |
| POST | `/auth/logout` | End session |
| POST | `/auth/password/forgot` → `/verify` → `/reset` | 3-step reset with OTP |
| GET | `/auth/me` | Current user + role |

**Student** (session + role `student`; always scoped to the current student)
| Method | Path | Purpose |
|---|---|---|
| GET | `/me/dashboard` | Counters, profile summary, latest admission |
| GET / PATCH | `/me/profile`; POST `/me/photo`; POST `/me/password` | Profile, photo, password |
| GET / POST | `/me/admissions`; GET `/me/admissions/:id` | Apply for a course and see status |
| GET | `/me/admissions/:id/form.pdf` | Printable A4 admission form |
| GET | `/me/exams` | Exams available (approved admissions only) |
| POST | `/me/exams/:examId/attempts` | Start: pick random questions, set deadline |
| GET | `/me/attempts/:id` | Questions **without** answers + time left |
| PUT | `/me/attempts/:id/answers` | Autosave answers (rejected after the deadline) |
| POST | `/me/attempts/:id/submit` | Mark on the server → result |
| GET | `/me/results`, `/me/certificates`, `/me/notifications` | Lists |
| GET | `/me/certificates/:id/pdf`; POST `/me/certificates/:id/email` | Download or email (only after `available_at`) |

**Admin** (role `admin` or `staff`; every write goes to `audit_logs`)
`/admin/stats` · `/admin/students` · `/admin/admissions/:id/approve|reject` · `/admin/courses` CRUD · `/admin/exams` · `/admin/questions` CRUD + CSV import · `/admin/attempts/:id/reset` · `/admin/certificates/:id/revoke|reissue` · `/admin/enquiries` · `/admin/stamp-orders` · `/admin/janseva-services` · `/admin/stamp-types` · `/admin/gallery` · `/admin/notifications` · `/admin/settings` · `/admin/users` (admin only) · `/admin/audit-logs`

**Conventions:** JSON; errors use `{ error: { code, message, fields? } }`; pagination uses `?page&limit`; the OpenAPI spec is generated from the code into `docs/api.json`.

### 3.4 Backend modules (NestJS)
```
modules/
  auth/          AuthController, AuthService, SessionGuard, RolesGuard, CsrfGuard, OtpService
  students/      profile, photo, dashboard
  courses/       public read + admin CRUD
  admissions/    apply, approve/reject, AdmissionNoGenerator, AdmissionPdfService
  exams/         ExamService (start / get / save / submit), Grader (expired attempts graded when next read)
  certificates/  CertificateService, CertNoGenerator, CertificatePdfService (pdf-lib + qrcode, made on request, not stored), verify
  enquiries/     stamp-orders/   janseva/   gallery/   notifications/   settings/
  files/         StorageService (S3 put, signed GET), UploadValidator (magic bytes, size)
  mail/          MailService + templates (OTP, reset, certificate)
  audit/         AuditInterceptor
  health/        /health for uptime checks
  maintenance/   POST /internal/cron (secret header): delete expired OTPs, sessions, rate-limit rows
common/          ZodValidationPipe (schemas from packages/shared), HttpExceptionFilter, RateLimitGuard (Postgres `rate_limits` table)
```

### 3.5 Key flows
**Registration with OTP**
```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as DB
  participant M as Email
  B->>A: POST /auth/register (form + photo)
  A->>A: Validate (Zod), check photo, rate limit
  A->>D: users(pending) + students + otp(hash, 10 min)
  A->>M: Send 6-digit code
  B->>A: POST /auth/register/verify {email, code}
  A->>D: Check hash, attempts, expiry → verify email, reg_no = VCS26-xxxxxx
  A-->>B: Set-Cookie session (httpOnly) + Reg No
```

**Online exam**
```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as DB
  B->>A: POST /me/exams/:id/attempts
  A->>D: Check approved admission and no previous attempt (unique)
  A->>D: Insert attempt, pick N random questions, deadline = now + 15 min
  A-->>B: Questions without answer key + deadline
  loop every change
    B->>A: PUT answers (rejected after deadline)
  end
  B->>A: POST submit (or graded as expired when next read after the deadline)
  A->>D: Grade on the server → score, %, grade
  A->>D: If ≥ 40%: certificate(cert_no, available_at = now + 7 days)
  A-->>B: Result
```

**Certificate verification:** QR → `https://<domain>/certificate-verification?id=VCS-2026-XXXXXX` → `GET /certificates/verify/:certNo` → shows status (Valid / Revoked / Not found) with name, course, grade and issue date. Rate-limited, and no other personal data is returned.

### 3.6 Frontend LLD
- **Rendering:** public pages are static (pre-rendered from API data at build time and revalidated when admin changes content). The portal and admin are client-side behind a session check in middleware.
- **Components:** `TopBar`, `Header` (mobile menu), `Footer`, `WhatsAppButton`, `Hero`, `StatCard`, `ServiceCard`, `CourseCard`, `SectionHeading`, `CtaBand`, `Breadcrumbs`; form kit `Field`, `Select`, `FileUpload` (preview, size check), `OtpInput`, `PasswordInput`; portal `DashboardShell` (sidebar), `ExamRunner` (server deadline, autosave, warning before leaving), `PrintLayout` (A4), `CertificateView`; admin `DataTable` (search, filters, pagination), `ConfirmDialog`.
- **State:** server data in TanStack Query; forms with React Hook Form + shared Zod schemas; no tokens in browser storage.
- **Quality bar:** responsive from 360 px to 1440 px, WCAG 2.1 AA (labels, contrast, focus, keyboard), Lighthouse ≥ 90, SEO (titles, meta, Open Graph, LocalBusiness + Course JSON-LD, sitemap, robots), Hindi font support.

---

## 4. Team: agents and responsibilities

| Role (agent) | Owns | Main tools / skills | Hands over |
|---|---|---|---|
| **Product Manager** (me, the main session) | Plan, backlog, acceptance criteria, API contract sign-off, merging branches, phase reports | Plan agent for architecture review, `code-review` | Approved stories, merged releases, phase reports |
| **Frontend Developer** (sub-agent, own git worktree) | `apps/web`, `packages/config` | `ui-ux-pro-max` skill, Next.js docs, browser preview | Pages and components that meet the acceptance criteria, built against mocks (MSW) and then the real API |
| **Backend Developer** (sub-agent, own worktree) | `apps/api`, `prisma`, `packages/shared` contracts | NestJS, Prisma, OpenAPI | Endpoints with unit + integration tests, migrations, seed data |
| **QA / Tester** (sub-agent) | `tests/e2e`, `tests/load`, test reports | Playwright (desktop + mobile), Vitest/Jest, k6, `security-review` skill | Test report per phase: pass/fail with real output, bugs filed back to the right developer |
| **DevOps / Deployment** (sub-agent) | `infra/`, `.github/workflows`, environments | Vercel, Render, Neon, Cloudinary, Brevo, GitHub Actions, UptimeRobot | CI pipeline, staging + production, runbook, rollback steps |

**How they work together**
1. **Contract first:** PM + Backend write `packages/shared` (Zod schemas + types) and the OpenAPI spec for a phase **before** coding starts.
2. Frontend and Backend then work **in parallel** in separate worktrees. They touch separate folders, so there are no conflicts.
3. QA writes E2E tests from the acceptance criteria while the developers build, then runs them on the merged branch.
4. PM reviews (`code-review`), merges, and DevOps deploys to staging. You check staging, and production is updated only with your OK.

**Definition of Done (every story):** typecheck + lint clean · unit/integration tests pass · E2E for the flow passes on desktop + mobile · accessible (keyboard + labels) · no secrets in code · reviewed by PM.

---

## 5. Phases and backlog

| # | Phase | Frontend | Backend | QA | DevOps | Exit criteria |
|---|---|---|---|---|---|---|
| 0 | **Foundation** | Design system (colours, type, components), layout shell | Monorepo, Prisma schema v1, auth skeleton, seed (13 courses, ~30 services, 10 stamps) | Test harness setup | Local DB script, CI (lint, typecheck, test, build), deploy configs, runbook | Local DB + api + web run with npm scripts; all checks pass |
| 1 | **Public website** | Home, About, Computer Education, Courses + 13 details, Janseva Kendra, Stamps (+ order form), Gallery, Contact, Privacy, Terms, Verify page UI, 404 | Public read APIs, enquiries, stamp orders (+ upload), gallery | Link check, E2E for forms, Lighthouse, a11y | Staging deployed | All public pages match the site123 content; forms save to the DB |
| 2 | **Accounts** | Register (photo, Aadhaar consent, OTP), Login (email/Reg ID), Forgot password, Dashboard shell, Edit profile, Change password | Auth module, OTP, sessions, CSRF, rate limit, lockout, Aadhaar encryption, files | Auth E2E, brute-force + session tests | Brevo + Cloudinary connected | Student can register → verify → log in → edit profile |
| 3 | **Admissions** | Admission form, signature upload, My Admissions, printable A4 form | Admissions API, Admission No, PDF, admin approve/reject | E2E apply → approve; IDOR tests | n/a | Approved admission visible on the dashboard; form prints on A4 |
| 4 | **Exams & results** | Exam runner (timer, autosave, submit), Results page | Exam engine, random questions, server timer, grading, lazy expiry | Refresh mid-exam, double submit, late submit, one attempt, k6 on submit | n/a | Pass mark 40% applied; answers never sent before submit |
| 5 | **Certificates** | My Certificates, view/print, Email me, Verify page live + QR | Cert No, PDF + QR, 7-day release (date check), verify endpoint, revoke | Verify valid / revoked / not found, QR scan | n/a | Certificate downloadable after 7 days and verifiable by QR |
| 6 | **Admin panel** | Admin UI for all modules | Admin APIs, roles (admin, staff), audit log, CSV question import | Role-access tests on every route | n/a | Owner can run everything without code |
| 7 | **Hardening** | Performance, a11y, SEO polish | Security headers, `npm audit`, restore from backup tested | OWASP checks, load test 10 → 1,000 users on a local production build | UptimeRobot alerts, daily backup cron | Full test report; no high-severity issues open |
| 8 | **Go-live** | n/a | Production data seed, admin accounts | Smoke test on production | Production deploy on free tiers, subdomain (or your domain) + HTTPS, daily backups, uptime monitor, runbook | Live on your domain, with your approval |

Phases 2 to 6 build on each other. Inside every phase, frontend, backend and QA run in parallel.

---

## 6. Testing strategy
- **Unit:** services (grading, OTP, ID generators, validation). **Integration:** API + real Postgres in Docker. **E2E:** Playwright on Chrome desktop + mobile viewport for every user journey.
- **Adversarial:** empty and very long inputs, Hindi text, double submit, refresh or back during the exam, expired session, wrong OTP ×5, oversized or fake files.
- **Security:** XSS, SQL injection, CSRF, IDOR, session fixation, upload abuse, rate-limit bypass, dependency audit.
- **Load (local production build only, never the free hosts):** k6 at 10 / 50 / 100 / 500 / 1,000 virtual users on login, exam submit and certificate verify. Reports p95 latency, error rate and duplicate submissions.
- **Report** after every phase, with real command output.

---

## 7. Open questions for you
1. ~~Hosting~~ → **₹0 stack decided** (Vercel + Render + Neon + Cloudinary + Brevo + GitHub).
2. **Domain:** use the free `.vercel.app` subdomain, or do you already own a domain (and have DNS access)?
3. **Email sender:** which email address should send OTP codes and certificates? (This needs an email provider account in your name.)
4. **Exam questions:** who provides the MCQ question bank for the 13 courses, and how many questions per exam?
5. **Admission form:** which bank details should be printed for fee payment?
6. **Grades and certificate design:** confirm the grade bands and send a signature/seal image and logo if you have them.
7. **Photos:** real photos for the gallery and hero (otherwise placeholders are used).

You need to create the free accounts yourself (GitHub, Vercel, Render, Neon, Cloudinary, Brevo, UptimeRobot); none needs a card. I can't create accounts or enter passwords, but I will give you exact step-by-step instructions.
