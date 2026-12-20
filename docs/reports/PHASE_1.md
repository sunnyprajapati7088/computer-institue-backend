# Phase 1 report: Public website

**Date:** 13 Dec 2026 · **Status:** Done. Every public page and form works and every check passes. One incident (test data reached the production database) was found, fixed at the root, and needs a cleanup decision from the owner (see "Incident").

## What was built
| Area | Owner | Result |
|---|---|---|
| Pages (`apps/web`) | Frontend agent | Home (all sections), About, Computer Education (13 courses, category filter), 13 course pages (`/courses/[slug]`), Janseva Kendra (5 groups, 26 services, "not an official government website" disclaimer), Stamps (10 types + order form with image upload), Gallery (empty state until photos are added), Contact (enquiry form, `?subject=` / `?service=` prefill), Privacy, Terms, Certificate Verification (`?certNo=` for QR codes), sitemap.xml, robots.txt, LocalBusiness + Course JSON-LD, unique titles / Open Graph on every page |
| API (`apps/api`) | Backend agent | `POST /enquiries`, `POST /stamp-orders` (multipart; image checked by its real bytes, ≤ 2 MB, stored privately in Cloudinary), `GET /gallery`, `GET /settings/public`, `GET /certificates/verify/:certNo`; honeypot, per-IP rate limits, hashed IPs only, CSRF now enforced on public forms too |
| Tests (`tests/`) | QA agent | Playwright: every page on desktop + mobile, both forms, certificate check, API contract (CSRF, 413/415/422, honeypot), axe accessibility on every page, link checker |

Content comes from the owner's site123 site (rewritten in our design; long paragraphs are close paraphrases because the fetch tool returns summaries). No other site was used as a reference.

## Fixes made by the PM while merging
| Problem | Fix |
|---|---|
| Typing in the contact form or certificate box before the page finished loading was wiped (the page swapped in a fresh form after reading the URL) | One form instance now reads `?subject=` / `?service=` / `?certNo=` after load and never overwrites what the visitor typed |
| Low colour contrast on the selected course-filter count | Full white text |
| Tests located fields by guessed label text | Tests use the field names (`name="phone"` etc.) |
| Test helper timed out choosing a stamp type (labels include size and price) | Helper matches the option value or label prefix |
| Write tests tripped the 5-per-10-minutes form limit | New `RATE_LIMIT_MULTIPLIER` (local test API only; the API refuses to start in production unless it is 1) |
| Test for an unknown course expected HTTP 404 | Course pages stream a "not found" page with `noindex` (HTTP 200) so admin-added courses won't need a redeploy; the test checks the message + `noindex` |

## Incident: test data reached the production database
- **What happened:** during merge testing, the web app used for tests had been built with its `/api` proxy pointing at the API that uses Neon. The web app's proxy target is fixed at build time, so the "test" website sent its form submissions there.
- **Effect:** 4 test enquiries and 4 test stamp orders (`VCS/STM/2026/0001`–`0004`) in Neon, all clearly marked `[QA automated test]` / name "QA Tester", plus 4 tiny test images in the private Cloudinary folder `vc/stamp-orders`. The next real stamp order would be numbered `0005`.
- **Root-cause fix:** `GET /health` now reports `instance` (random per process) and `dbLocal`. The Playwright global setup refuses `ALLOW_WRITES=1` unless the website's proxy and `API_URL` reach the same API on a local database. Verified: it refused the original setup, and a correct run left Neon unchanged.
- **Second leak found during cleanup:** the local test API also read the Cloudinary keys from `.env`, so test stamp orders saved in the *local* database uploaded 9 more test images (70-byte, 1×1 px) to the real Cloudinary folder. `GET /health` now also reports `filesLocal`, and the guard refuses writes unless uploads stay in memory (start the test API with empty `CLOUDINARY_*`). Verified: the old setup reports `filesLocal: false`, the safe one `true`.
- **Cleanup (owner approved, 13 Dec 2026):** done for Neon: 4 test enquiries and 4 test stamp orders deleted in one transaction (exact-count check), stamp-order counter reset so the first real order is `VCS/STM/2026/0001`; the 4 matching images deleted (Cloudinary answered `ok` for each). Neon now has 0 enquiries and 0 stamp orders. The 9 images from the local test runs are still in Cloudinary, pending the owner's OK.

## Verification (real results, run by the PM after merging)
| Check | Result |
|---|---|
| shared: build + tests | 5 / 5 passed |
| api: lint, typecheck, build | clean |
| api: unit tests | 92 / 92 passed |
| api: e2e (local Postgres) | 42 / 42 passed |
| web: lint, typecheck, build | clean; 30 pages generated |
| web: unit tests | 39 / 39 passed |
| tests: typecheck | clean |
| Playwright, full suite, desktop + mobile, writes on (local DB, guard on) | **236 passed, 0 failed**; 110 skipped = placeholders for phases 2–6; rate-limit test run separately (covered by API e2e: 6th request → 429) |
| Link checker | all internal links OK; only `/register` and `/login` missing (Phase 2) |
| Neon after the guarded run | unchanged (4 / 4 test rows from the incident only; since cleaned up: 0 / 0) |

## Open items
1. **Owner:** OK to delete the 9 remaining test images from Cloudinary (above).
2. **Deployment check (Phase 8):** the API trusts one proxy hop. Behind Vercel → Render it may see Vercel's address instead of the visitor's, which would make all visitors share one rate limit. Verify on staging and adjust `trust proxy` if needed.
3. **Owner content:** gallery photos; confirm the Hindi spelling of Seohara in the site name ("सेोहारा" looks malformed); Privacy/Terms wording is rebuilt from summaries, so please read it.
4. `apps/web/.env`: set `NEXT_PUBLIC_SITE_URL` to the real domain before go-live (used for sitemap, canonical links and Open Graph).
5. `apps/api/.env`: `WEB_ORIGIN` should be `http://localhost:3110` for local use (it says 3000, which is another project); `ADMIN_EMAIL` / `ADMIN_PASSWORD` still empty.

## Next
Phase 2: accounts (register with photo + email OTP, login, forgot password, dashboard). Needs a free Brevo account and a sender email address.
