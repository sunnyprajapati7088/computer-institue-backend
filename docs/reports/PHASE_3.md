# Phase 3 report: Admissions

**Date:** 18 Dec 2026 · **Status:** Done. A logged-in student can apply for a course, print the A4 admission form, and follow the status under My Admission. Staff approve or reject applications in a small admin area; the student sees the result on the dashboard and gets a notification and an email. Every check passes.

## What was built
| Area | Owner | Result |
|---|---|---|
| Contract (`packages/shared`) | PM | `AdmissionDetailDto`, `AdminAdmissionRowDto`, `BankDetailsDto`, `ADMISSION_SIGNATURE_FIELD`, `reviewAdmissionSchema`, `rejectAdmissionSchema`, `adminAdmissionsQuerySchema`, and the endpoint rules (in `api.ts`, block "Phase 3: admissions"). |
| API (`apps/api`) | Backend agent | `POST/GET /me/admissions`, `GET /me/admissions/:id`, `GET /admin/admissions` (status filter, search, pages), `GET /admin/admissions/:id`, `POST /admin/admissions/:id/approve` and `/reject`. Admission No `VCS/ADM/2026/0001`. Optional signature (checked by its real bytes, ≤ 2 MB, stored privately). One pending or approved admission per student and course, enforced by the database. Exactly one decision wins when two staff click at once. Every decision writes an audit-log row and a notification and sends an email (a mail failure never blocks the decision). Dashboard counts now come from admissions. |
| Pages (`apps/web`) | Frontend agent | My Admission (`/dashboard/admission`), admission form (`/dashboard/admission/new`, `?course=` preselects), printable A4 form (`/dashboard/admission/<id>/print`, "Print / Save as PDF"), dashboard admission card, "Apply now" on course cards and course pages, admin area (`/admin/admissions` list with filter, search and paging, detail page, approve/reject dialogs), admin protection in `src/proxy.ts`, admins sent to `/admin` after login. |
| Tests (`tests/`) | QA agent | 104 Phase 3 tests: API rules (incl. one student reading another's admission → 404, students on admin endpoints → 403, double decisions, signature limits), form and print page (print mode hides site chrome, A4 width), admin dialogs, full journeys with a real admin, accessibility (axe) on all new pages. |

## The printable form
A4 page with the institute header, Admission No, Registration No, date, status, photo box, personal details (Aadhaar masked), course with duration and fee, qualification, fee payment (bank details, or "Pay the fee at the institute office." until the owner adds them), declaration in English and Hindi, student signature (uploaded image or a blank line) and an office-use box. Students print it or save it as PDF from the browser.

**Decision:** no server-made PDF in Phase 3. The PDF library planned for the server cannot lay out Hindi text correctly; the browser can, costs nothing and works on phones.

## Fixes made by the PM while merging
| Problem | Kind | Fix |
|---|---|---|
| A signature file the picker refused (too big / wrong type) was silently dropped and the form was sent without it | **App bug** | The form is not sent while a refused file is shown; the summary says "Please choose a valid signature image or remove it." |
| On phones the admin area was wider than the screen (same hidden "(coming soon)" text problem fixed for the portal in Phase 2), so taps missed | **App bug** | Admin tab strip is its own positioning box |
| The course list placeholder read "Select a course", the same words as the error message | Wording | Placeholder is now "Choose a course…" |
| Web lint checked the test build folder (`.next-test`, ~11k findings) | Config | `.next-test/` and `.next-agent/` ignored by ESLint |
| Tests counted the "loading" marker of the previous page, which Next 16 keeps hidden in the page | Test | Only visible markers count |
| Print test clicked the sidebar link "Apply and print your form" instead of the Print button | Test | Looks for the button only |
| 409 test expected the server's wording; the form uses its own ("You have already applied for this course.", with a link to that admission) | Test | Accepts the form's wording |
| Link checker still allowed `/admin` to be missing | Test tool | Removed: a broken admin link now fails the check |

## Backend decisions that differ from the plan (accepted)
- **No new migration.** The "one pending or approved admission per student and course" index was already in the first migration; the tests prove the database itself refuses a duplicate.
- **"10 applications per hour" is counted per student**, inside the handler (the general rate limiter runs before the login check and cannot see the student).
- **A malformed admission id gives 404**, the same as someone else's, so nothing is revealed.
- **Seed fix:** an existing user promoted to admin by the seed is now marked email-verified, otherwise login would refuse them.

## Checks (all real output, 18 Dec 2026)
| Check | Result |
|---|---|
| shared | 5/5 |
| api: lint, typecheck, unit, build, e2e (local DB) | clean, clean, 135/135, OK, 84/84 |
| web: lint, typecheck, unit, build | clean, clean, 114/114, 43/43 pages |
| Playwright, full suite (Phases 1–3, desktop + mobile) on the isolated test stack | **454 passed, 0 failed**, 61 skipped (by design) |
| Link checker | 68 pages, all internal links OK |
| Print check | Screenshot of a real admission in print mode at A4 width: everything on one page, site header/footer/WhatsApp/buttons hidden |

## Database and live copy
- Neon: nothing to apply (`prisma migrate status`: up to date). No test or seed ran against Neon.
- Live copy restarted on the new code: website http://localhost:3110 → API 4000 → Neon. Mail is still the in-memory outbox.
- Test admin: exists only in the local test database; its login is in `tests/.env.local` (git-ignored). See `docs/TEST_PLAN.md` §14 for how to seed it.

## Owner actions
1. **Admin account for the real site:** set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` (12+ characters) in `apps/api/.env`, then the admin can be created in Neon with the seed. Until then nobody can approve admissions on the live copy. Tell me when the values are in and I'll run it.
2. **Bank details for the admission form** (optional): account name, bank, account no, IFSC, branch, UPI. Until a settings screen exists (Phase 6) I can add them for you.
3. Still open: Brevo key (emails), `WEB_ORIGIN` port, State/PIN editable or not, Hindi spelling of Seohara on the form header, gallery photos, Privacy/Terms review.
4. Nothing is committed to git yet.
