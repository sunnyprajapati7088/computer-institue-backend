# Phase 6 report: Admin panel

**Date:** 20 Dec 2026 · **Status:** Done. Staff and the admin now run the institute from `/admin`: daily work (admissions, students, results, certificates, enquiries, stamp orders, notifications) and, for the admin only, the site content (courses, exams and question bank, Janseva services, stamp types, gallery, bank and contact settings), staff accounts and the audit log. Students get a Notifications page with an unread badge. Every check passes.

## What was built
| Area | Owner | Result |
|---|---|---|
| Contract (`packages/shared`) | PM | Block "Phase 6: admin panel" in `api.ts`: every endpoint with its role (STAFF + ADMIN or ADMIN only), `STAMP_ORDER_FLOW`, CSV columns and limits, all admin DTOs, `DashboardDto.unreadNotifications`. New `schemas/admin.ts` with every query and body schema. |
| API (`apps/api`) | Backend agent | 80 endpoints in total (OpenAPI "0.7.0 (Phase 6)"). `@StaffOrAdmin()` / `@AdminOnly()` role decorators on the global guard. Stats, student list/detail (Aadhaar masked) and unlock, results and certificates lists, enquiries, stamp orders (status flow enforced, safe against two people changing one order), notifications to one student or all, courses, exam settings, questions with CSV import (dry run first) and export, Janseva services, stamp types, gallery upload/edit/delete, bank and contact settings, staff accounts (self and last-admin rules), audit log with India-time date filters, CSV exports of students and results (spreadsheet-formula safe). Student `GET /me/notifications` and mark-as-read. Own CSV reader/writer, no new package. |
| Pages: daily work (`apps/web`) | Frontend agent A | Admin dashboard with count cards linking to the filtered lists; lists with search, filters, paging and CSV download; student detail with unlock; enquiries; stamp orders (View dialog offering only the allowed next steps; cancel asks first); send notification (sending to all asks first); staff accounts; audit log; My Account. Menu grouped into Daily work / Content / Administration; staff see a clear "only administrators" panel on admin-only pages. Student Notifications page, badge in the menu and on the dashboard. |
| Pages: content (`apps/web`) | Frontend agent B | Courses (web address fixed once created), exams (settings, "no questions" warning), question bank (add, edit, switch off, delete only if never used, CSV import with preview or row errors, template, export), Janseva services, stamp types, gallery, settings (bank, contact). The header, footer, WhatsApp button and contact page now use the saved contact details, with the built-in ones as fallback. |
| Tests (`tests/`) | QA agent | 381 Phase 6 tests: the role matrix over 51 admin routes (no login, student, staff, admin; missing/wrong security token; bad and unknown IDs), every admin behaviour through the API, every page with a mocked API on desktop and phone, two real journeys (a course created in admin reaches the public site, gets CSV questions, a student sits it and receives a notification; staff kept out of settings), and accessibility (axe) on all 18 admin pages. |

## Fixes made by the PM while merging
| Problem | Kind | Fix |
|---|---|---|
| The "edit" input rules for courses, questions, services, stamp types and gallery were copies of the "create" rules including their defaults, so editing only the fee would also reset "active", "popular", order and syllabus | **Contract bug** (found by the backend agent) | Edit rules now have no defaults; new shared test. The API also keeps only the fields sent. |
| A delivered or cancelled stamp order could be "set" to the same status again (answered 200) although the contract says they are final | **App bug** | Only the moves in `STAMP_ORDER_FLOW` are accepted; a price-only change does not touch the status |
| The student detail's two-column list was not readable as label/value pairs by screen readers | **App (accessibility)** | Each column is its own list |
| `DELETE /admin/settings/bank` reply was not defined | Contract | Returns the settings after removal, like the other settings routes |
| Test helpers: "Save" button picked as "Add syllabus item"; edit-course test expected an input where the page shows the locked address as text; stamp-order actions expected in the row (they are in the View dialog); notification badge expected to stay after opening the page (opening marks the shown ones as read, by design); in-memory test file links (`memory://`) not accepted; a mocked value changed before it was compared | Test | Aligned with the built pages |

## Decisions (accepted)
- **Audit names** are `<entity>.<verb>` (e.g. `stamp_order.update`, `setting.update`). The log stores ids, changed field names and counts, never passwords, bank numbers, Aadhaar or message text.
- **Role change or password reset** ends that user's sessions (an admin resetting their own password stays signed in).
- **WhatsApp number** is stored with 91 (needed for wa.me links); the admin sees 10 digits.
- **Courses, services and stamp types** are switched off, never deleted, so old admissions and orders keep their names. Gallery images can be deleted (with a "permanent" warning).
- **New migration** `20261219070906_notification_batches` (three optional columns and an index on `notifications`). Applied to Neon on 20 Dec 2026.

## Checks (all real output, 20 Dec 2026)
| Check | Result |
|---|---|
| shared | 7/7 (new edit-rule test) |
| api: lint, typecheck, unit, build, e2e (local DB) | clean, clean, 266/266, OK, 134/134 |
| web: eslint, tsc, vitest | clean, clean, 229/229 |
| tests: tsc | clean |
| Phase 6 Playwright (isolated stack 3130/4001, local DB) | first run 366 passed / 15 failed (8 causes, fixed above); then 377 passed / 4 failed (2 test mistakes), those 4 then passed |
| Full Playwright suite (all phases) | 1001 passed, 0 failed, 18 skipped |
| Link checker | all internal links OK |
| Neon | migration applied |
| Live copy (3110 → 4000 → Neon) | rebuilt and restarted; health OK, `dbLocal: false`; `/` and `/contact` 200; `/admin`, `/admin/courses`, `/dashboard/notifications` redirect to login; admin API without login 401 |

The test stack and local database are stopped. Nothing was committed (the folder is not a git repository).

## Open owner items
1. **Admin account on the live site.** The panel is ready; an admin user must be created on Neon with your email and a strong password (I need your go-ahead and the email to use; you set the password).
2. **Bank details and contact details:** you can now enter them yourself in Admin → Settings.
3. **Gallery photos:** upload in Admin → Gallery once Cloudinary is connected at deployment.
4. Still open from earlier phases: certificate logo, signature, seal and signatory; Hindi spelling of Seohara; Brevo key; `WEB_ORIGIN` port; State/PIN editable; Privacy/Terms review; grade bands and exam settings; committing to git.
