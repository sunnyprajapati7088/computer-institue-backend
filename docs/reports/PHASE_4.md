# Phase 4 report: Exams & results

**Date:** 19 Dec 2026 · **Status:** Done. A student with an approved admission can take the online exam for that course: 20 questions, 15 minutes, one attempt. The exam page saves answers as they go and survives a refresh or a dropped connection, and it submits itself when time runs out. The student sees score, percentage, grade and pass/fail, and staff can reset an attempt. Every check passes. **One owner decision is open:** the live database (Neon) has no questions yet (see the end of this report).

## What was built
| Area | Owner | Result |
|---|---|---|
| Contract (`packages/shared`) | PM | Phase 4 endpoint rules (block "Phase 4: exams & results" in `api.ts`), `ExamSummaryDto`, `ExamState`, `SaveAnswersResultDto`, `AttemptSummaryDto`, extended `AttemptDto` / `ResultDto`, `AdmissionDetailDto.attempt`, `EXAM_RULES.graceSeconds` (15) and `autosaveSeconds` (5). |
| API (`apps/api`) | Backend agent | `GET /me/exams`, `POST /me/exams/:examId/attempts`, `GET /me/attempts/:id`, `PUT /me/attempts/:id/answers`, `POST /me/attempts/:id/submit`, `GET /me/results`, `POST /admin/attempts/:id/reset`. The server's clock is the only one that counts. Each attempt is marked exactly once, even when several submits, saves or the deadline arrive together (row lock + status check in one transaction). A pass moves the admission to COMPLETED and notifies the student. Correct answers are never sent; tests scan every response for them. Starter question bank: 25 questions × 13 courses (`prisma/seed-data/questions.ts`), inserted only into exams that have no questions. |
| Pages (`apps/web`) | Frontend agent | Online Examination (`/dashboard/exams`) with a start dialog stating the rules, exam page (`/dashboard/exams/attempt/<id>`), result view, Examination Results (`/dashboard/results`), dashboard exam card, and an attempt panel with a reset dialog on the admin admission page. |
| Tests (`tests/`) | QA agent | 96 Phase 4 tests: API rules, answer-key leak checks, concurrency, other students' attempts (404), grading with known answers (reads the local DB only, read-only), deadline tests, the exam page with a mocked API (timer, autosave, palette, submit, time-up), full journeys on the real stack, accessibility (axe). A k6 load script for many simultaneous submits (`tests/load/exam-submit.k6.js`, written, not run). |

## How the exam page behaves
- **Timer:** time left = deadline − server time, so a wrong phone clock does not matter. The timer changes colour at 5 minutes and 1 minute, and screen readers hear those two moments only.
- **Saving:** answers are sent 5 seconds after a change, and at once when moving between questions or leaving. On a network error it shows "Not saved — retrying" and retries. Unsent answers are kept in the browser, so a refresh loses nothing.
- **Grace:** the server accepts saves for 15 seconds after the deadline, to allow for a slow connection.
- **Time up:** the page submits once by itself. An attempt left open past its deadline is marked from the saved answers the next time anyone reads it.
- **Focus mode:** while the exam runs, the site header, footer, menu and WhatsApp button are hidden.
- **Results** never show the correct answers ("For the fairness of future exams…").

## Fixes made by the PM while merging
| Problem | Kind | Fix |
|---|---|---|
| The question's answer options were a plain group, so screen readers did not announce them as a choice of one | **App (a11y)** | The question is now a `radiogroup` |
| On phones the results table scrolls sideways but keyboard users could not reach it (axe "serious") | **App (a11y)** | The scroll box is focusable and named |
| Tests opened `/dashboard/exams/<id>`; the page is at `/dashboard/exams/attempt/<id>` | Test | Path and URL pattern aligned |
| Tests read the page's raw text, where "Score 3 / 5" + "60%" runs together as "3 / 560%" | Test | Result numbers are checked against the visible text |
| Two journeys used the student's API client before logging the student in | Test | Student fixture added |
| "Correct answers are not shown" tripped the "no correct answer on the page" check | Test | The check looks for an answer being stated |
| The empty-state link check found the portal menu's My Admission link first | Test | Checks the empty state's own link |
| Rare: after logout the next page load was cancelled by the app's own redirect | Test | The logout helper waits until the page has left the portal |

## Backend decisions that differ from the plan (accepted)
- **New migration** `20261218164957_exam_attempt_pass_percent` (adds one optional column): it stores the pass mark used when the attempt was marked, so changing an exam's pass mark later cannot change an old result. Applied to Neon on 19 Dec 2026.
- **"Overdue" means deadline + 15 s grace**, the same cut-off as saving, so a read in the grace window does not expire an attempt early. An expired attempt counts its saved answers.
- **Starting an exam twice** returns the same running attempt (refresh, second tab). Once finished: "already taken" or "already passed".
- **Reset** also notifies the student, and is refused (409) once a certificate exists.
- **Rate limits per student:** 10 starts/hour, 120 saves/minute, 30 submits/minute.

## Checks (all real output, 19 Dec 2026)
| Check | Result |
|---|---|
| shared | 5/5 |
| api: lint, typecheck, unit, build, e2e (local DB) | clean, clean, 207/207, OK, 99/99 |
| web: eslint, tsc, vitest | clean, clean, 139/139 |
| tests: tsc | clean |
| Phase 4 Playwright (isolated stack 3130/4001, local DB) | 93 passed, 3 skipped (the deadline tests, run separately below) |
| Deadline tests (`QA_SHORT_EXAMS=1`, exams set to 1 minute on the LOCAL DB, then back to 15) | 3/3 |
| Full Playwright suite | 546 passed, 1 failed (logout timing race, fixed above), 43 skipped; Phase 2 + 3 rerun after the fix: 218/218 |
| Link checker | all internal links OK |
| Neon | migration applied ("All migrations have been successfully applied") |
| Live copy (3110 → 4000 → Neon) | rebuilt and restarted; health OK, `dbLocal: false`; `/`, `/courses/dca` 200; `/dashboard/exams`, `/dashboard/results`, `/admin/admissions` redirect to login |

The test stack and local database are stopped. Nothing was committed (the folder is not a git repository).

## Open owner items
1. **Questions for the live site: done.** On the owner's go-ahead, the 25 starter questions per course (325 in all) were loaded into Neon on 19 Dec 2026; every exam now has 25. Nothing else changed: the seed only adds missing rows, and the admin step was skipped. The first attempt failed on a database connection error before writing anything; the second succeeded. Replace or edit the questions when your own bank is ready (plan question 4).
2. **Grade bands:** A+ ≥ 90, A ≥ 75, B ≥ 60, C ≥ 40, below 40 F; pass mark 40%. Please confirm.
3. **Exam settings:** 20 questions drawn from the bank, 15 minutes, one attempt (staff can reset). Please confirm.
4. Still open from earlier phases: admin account for Neon, bank details, Brevo key, `WEB_ORIGIN` port, State/PIN editable, Hindi spelling of Seohara, gallery photos, Privacy/Terms review, committing to git.
