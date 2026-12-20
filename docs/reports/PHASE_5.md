# Phase 5 report: Certificates

**Date:** 19 Dec 2026 · **Status:** Done. Passing an exam now issues a certificate that becomes available 7 days after the result. The student can view and print it, download a PDF made by the server, or email it to themself. Anyone can check it on the verify page by its Certificate ID or by scanning its QR code. Staff can revoke a certificate and restore it. Every check passes.

## What was built
| Area | Owner | Result |
|---|---|---|
| Contract (`packages/shared`) | PM | Block "Phase 5: certificates" in `api.ts`: `CertificateStatus`, extended `CertificateDto`, `CertificateDetailDto`, `AdmissionDetailDto.certificate`, `revokeCertificateSchema`, attachment details on `OutboxEmailDto`. |
| API (`apps/api`) | Backend agent | Issues the certificate inside the transaction that marks a passed attempt: exactly once, random ID `VCS-2026-XXXXXX`, available at result + 7 days. `GET /me/certificates`, `GET /me/certificates/:id`, `GET /me/certificates/:id/pdf` (A4 landscape, pdf-lib + QR, made on request, never stored), `POST /me/certificates/:id/email` (PDF attached, 3 per hour), `POST /admin/certificates/:id/revoke` and `/restore` (audit log + student notification). The daily cron now also issues any missing certificate and sends a one-time "certificate ready" notification and email. Email attachments work in all three mail drivers. Dashboard "certificates" counts available ones. |
| Pages (`apps/web`) | Frontend agent | My Certificates (`/dashboard/certificates`) with pending / available / revoked cards. Certificate page (`/dashboard/certificates/<id>`): printable A4 landscape certificate with the QR drawn on the page, Print / Save as PDF, Download PDF, Email me. The exam result and dashboard show the real certificate date. Admin certificate panel with Revoke (reason required) and Restore dialogs. The verify page accepts the QR link (`?id=`) as well as old `?certNo=` links. |
| Tests (`tests/`) | QA agent | 75 Phase 5 tests: issuing (also with simultaneous submits), the 7-day release, PDF and email, the verify page returning only the five public fields, revoke and restore, other students' certificates (404), staff-only routes, the pages with a mocked API, a real journey that **scans the QR code from the screen** and opens the verify page, and accessibility (axe). Plus a k6 script for the verify endpoint (written, not run). |

## The certificate
Contents: institute name (English and Hindi) and address, "Certificate of Completion / प्रमाण पत्र", student name, father's name, Registration No, course (with its Hindi name), duration, marks, percentage, grade, Certificate ID, issue date, QR code with the verify link, a seal placeholder and an "Authorised Signatory" line.
- **Web page:** prints correctly in any script, including Hindi.
- **Server PDF:** English only, because the PDF fonts cannot draw Hindi. A student whose name is in Hindi script is told to use Print / Save as PDF instead (409).
- **Waiting period:** a certificate cannot be opened before its release date, and the verify page answers "not found" until then. The waiting card does not show the Certificate ID yet.
- **Revoked:** the verify page says it is revoked and not valid, and the student sees the reason.

## Fixes made by the PM while merging
| Problem | Kind | Fix |
|---|---|---|
| Times were stored 5½ hours off on a database whose time zone is not UTC (the local test database runs in India time). Released certificates still showed as waiting. | **App bug** | The API and seed now set every database session to UTC. Neon already uses UTC, so live data was not affected. |
| The waiting card showed a Certificate ID that the verify page would not recognise until release | **App (clarity)** | The ID is shown only after release |
| The verify page read only `?certNo=`; the QR codes use `?id=` | **App** | Reads both (fixed by the frontend agent at the PM's request) |
| `OutboxEmailDto` had no attachment field | Contract | Added (filename, type, size; never the bytes) |
| Several verify-page checks matched the help text ("A valid result shows…") instead of the result | Test | They now check the result box's status |
| The admin Restore test checked for "AVAILABLE" before the request was sent (the label "Available from" matched) | Test | Checks the panel's status attribute |
| Phase 4 journey: the answer-key scanner failed on a reply the browser had already discarded after a reload | Test | Unreadable bodies are skipped; the API spec scans every body |

## Backend decisions (accepted)
- **"Ready" notice:** the notification is recorded first, then the email is sent, so it is never sent twice. A failed email is counted, not retried.
- **Pass rule in the backfill:** percent ≥ the pass mark stored with the attempt.
- **Wording:** S/o or D/o in the PDF from the student's gender ("Son/Daughter of" for Other). The web page says "son / daughter of".
- **The student's photo** is shown on the web certificate but not in the PDF.
- **New migration** `20261219021104_certificate_ready_notified` (one optional column). Applied to Neon on 19 Dec 2026.

## Checks (all real output, 19 Dec 2026)
| Check | Result |
|---|---|
| shared | 5/5 |
| api: lint, typecheck, unit, build, e2e (local DB) | clean, clean, 233/233, OK, 107/107 (rerun after the UTC fix) |
| web: eslint, tsc, vitest | clean, clean, 160/160 |
| tests: tsc | clean |
| Phase 5 Playwright (isolated stack 3130/4001, local DB) | 74 passed, 1 skipped (run separately below) |
| Email limit test against a test API with normal limits | 1/1 (the 4th email in an hour is refused) |
| Full Playwright suite | 619 passed, 1 failed (Phase 4 scanner race, fixed above), 27 skipped; exam journeys rerun twice: 12/12 |
| Link checker | all internal links OK |
| Neon | migration applied |
| Live copy (3110 → 4000 → Neon) | rebuilt and restarted; health OK, `dbLocal: false`; verify page 200, verify API answers NOT_FOUND for an unknown ID; `/dashboard/certificates` and `/admin/admissions` redirect to login |

**Server PDF appearance:** no PDF viewer is available in this environment, so a real PDF from the test stack was sent to the owner, who approved it on 19 Dec 2026 ("Looks good"). The web certificate's print view was checked by screenshot.

The test stack and local database are stopped. Nothing was committed (the folder is not a git repository).

## Open owner items
1. **Certificate design:** logo, signature image, seal image and the signatory's name or title. Placeholders are used until then.
2. **Hindi spelling** of the institute name on the certificate header (same as the admission form).
3. **Daily job:** the "certificate ready" email goes out when the daily cron runs (a GitHub Actions schedule, set up at deployment).
4. Still open from earlier phases: admin account for Neon, bank details, Brevo key, `WEB_ORIGIN` port, State/PIN editable, gallery photos, Privacy/Terms review, grade bands and exam settings, committing to git.
