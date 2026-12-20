# Phase 2 report: Student accounts

**Date:** 18 Dec 2026 · **Status:** Done. Students can register with a photo, confirm their email with a 6-digit code, log in by email or Registration ID, reset a forgotten password, and use the portal (dashboard, profile, change password). Every check passes. Production email needs a Brevo account from the owner (see "Owner actions").

## What was built
| Area | Owner | Result |
|---|---|---|
| Pages (`apps/web`) | Frontend agent | `/register` (details + photo + Aadhaar consent + password, then the code step on the same page), `/register/verify` (reload-safe, `?email=`), `/login` (email or Reg ID, Remember me, safe `?next=`), `/forgot-password` (email → code → new password), `/dashboard`, `/dashboard/profile` (view, edit, change photo), `/dashboard/password`. Route protection in `src/proxy.ts`; an expired session sends the student to `/login?next=…&session=expired`. Header shows Register/Login or the student's account. |
| API (`apps/api`) | Backend agent | `POST /auth/register` (multipart), `/auth/register/resend`, `/auth/register/verify`, `/auth/login`, `/auth/logout`, `GET /auth/me`, `/auth/password/forgot`, `/auth/password/verify`, `/auth/password/reset`, `GET/PATCH /me/profile`, `POST /me/photo`, `POST /me/password`. Codes: 6 digits, 10 minutes, 5 tries, resend after 60 s. Login lock: 5 wrong passwords → 15 minutes. Mail drivers `outbox` / `brevo` / `smtp`. Registration ID `VCS26-000123` is given only after the email is confirmed. |
| Tests (`tests/`) | QA agent | Playwright: form validation, code step, login/forgot/route protection (mocked), real journeys against the local API (register → code from the outbox → dashboard → logout → login by email and by Reg ID, forgot password, change password, edit profile, change photo, open-redirect), API security checks, axe accessibility on every account page. |

## Fixes made by the PM while merging
| Problem | Kind | Fix |
|---|---|---|
| On phones the whole student portal was wider than the screen (the browser zoomed out). The hidden "(coming soon)" text in the scrolling tab strip escaped the strip, and the page grid grew to fit every tab. | **App bug** | Tab strip is its own positioning box; the grid column can no longer grow past the screen. |
| The 44 px tap area around the consent checkbox did nothing (a plain box, not a label); only the 20 px square toggled it. | **App bug** (mobile usability) | The tap area is now a label, so a tap anywhere in it ticks the box. Applies to every checkbox on the site. |
| After a failed submit, fixing a field (e.g. the Aadhaar number) left its red message until the next submit. A valid new photo also kept the old photo message. | **App bug** (UX) | Register form re-checks a corrected field when the student leaves it (checkboxes and dropdowns at once); choosing a valid photo clears the photo message. |
| Wrong file type message said "Please choose a JPEG, PNG, WEBP file." | Wording | "Only JPEG, PNG or WEBP files are allowed." (also on the stamp order form) |
| Tests read only the first of the six code boxes | Test | Helper reads all six boxes |
| Tests expected `/register/verify?email=` to print the email as text | Test | It is prefilled in the email box; the test accepts either |
| Login test re-submitted after the form had (correctly) cleared the password | Test | Types the password again |
| Open-redirect test blocked any URL containing `evil.test`, which included our own `/login?next=https://evil.test` page | Test | Blocks by host name only |
| Same test: after clearing cookies, the open dashboard redirected itself and cancelled the next navigation | Test | Leaves the page first |
| Profile test expected the edit form immediately; the profile opens read-only with an "Edit Profile" button | Test | Clicks Edit Profile |
| Dashboard shows the mobile as `+91 81234 56789`; test looked for `8123456789` | Test | Accepts both |
| Clicks during the site's smooth scrolling missed their target | Test | Tests run with "reduced motion" (the site already turns smooth scrolling off for it) |
| Accessibility checks waited for "network idle", which never happens on portal pages (Next keeps a route-prefetch stream open) | Test | Waits for the page to load and its content to finish loading |
| Tests ticked boxes before the register form had finished loading | Test | Helper waits until the form is ready |

The proxy and `safeNextPath` already handled every off-site `?next=` correctly (checked by hand: `/login?next=/\evil.test` with a session → 307 to `/dashboard`).

## Backend decisions that differ from the plan (accepted)
- Registering again with the same pending email within 60 s returns **201** with the remaining wait; the earlier code stays valid. After 60 s a new code replaces it.
- If the code email cannot be sent, registration answers **500** (the student is told to try again), so nobody waits for a code that never comes.
- Resend answers **429** only for a pending account; for an unknown or already-verified email it answers like a success (no account discovery).
- Aadhaar: one number per **verified** student. An abandoned, unverified sign-up never blocks the real owner (partial unique index on `aadhaar_hash` where `reg_no` is set).
- Dashboard counts (courses, certificates) show 0 until Phase 3 adds admissions.

## Database
- Migration `20261212192343_student_aadhaar_hash`: adds `students.aadhaar_hash CHAR(64)` (HMAC of the number, for the duplicate check) plus an index and the partial unique index above. Additive only.
- **Applied to Neon on 18 Dec 2026** (`prisma migrate deploy`; Neon had no students). No seed or test was run against Neon.

## Checks (all real output, 18 Dec 2026)
| Check | Result |
|---|---|
| shared | 5/5 |
| api: lint, typecheck, unit, build, e2e (local DB) | clean, clean, 116/116, OK, 64/64 |
| web: lint, typecheck, unit, build | clean, clean, 84/84, 37/37 pages |
| Playwright, full suite (Phase 1 + 2, desktop + mobile) on the isolated test stack | **350 passed, 0 failed**, 77 skipped (by design: desktop-only or mobile-only checks) |
| Link checker | 55 pages, all internal links OK (`/register` and `/login` now exist) |
| Write guard | Same API instance behind the test website and `API_URL`; local DB, in-memory files, outbox mail all confirmed before writing |

## Running locally now
- Live copy: website http://localhost:3110 → API 4000 → **Neon**. Mail is `outbox` (no Brevo key yet), so a real registration there gets **no email**; its code is only visible at `GET /api/v1/dev/outbox?to=…`.
- Test stack (stopped): website 3130 built with `NEXT_DIST_DIR=.next-test API_URL=http://localhost:4001`, API 4001 on the local DB with `MAIL_DRIVER=outbox` and empty `CLOUDINARY_*`. `.next-test/` is git-ignored; the build re-adds two `.next-test` lines to `apps/web/tsconfig.json`, which should be removed afterwards.

## Owner actions
1. **Brevo (needed before go-live):** create a free Brevo account → Senders, Domains & Dedicated IPs → add and verify the sender email (or your domain) → SMTP & API → API keys → create a key. Put `MAIL_DRIVER=brevo`, `BREVO_API_KEY`, `MAIL_FROM` (the verified address) in Render's environment (and in `apps/api/.env` to try it locally). Free plan: 300 emails/day.
2. `WEB_ORIGIN` in `apps/api/.env` still says port 3000; the live copy is started with 3110 passed in directly. Set it to `http://localhost:3110` locally, and to the Vercel URL in production.
3. `ADMIN_EMAIL` / `ADMIN_PASSWORD` are empty (needed for Phase 4 admin).
4. Decide whether students may edit **State** and **PIN code** on their profile (now read-only; "contact the institute" note shown).
5. Still open from Phase 1: Hindi spelling of Seohara, gallery photos, Privacy/Terms wording review, the 9 local-test images left in Cloudinary (owner chose to keep).
6. Nothing is committed to git yet.
