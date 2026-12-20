# Environment variables

Every setting the apps read from the environment. **Secrets never go in git, chat, screenshots or email.**
They live only in: Render (API), Vercel (web), GitHub repository secrets (cron + backup), and your password manager.

For local development, copy `apps/api/.env.example` to `apps/api/.env` and `apps/web/.env.example` to `apps/web/.env.local` (these files are git-ignored).

## How to generate a secret

Run in any terminal that has Node.js:

```bash
# 32 random bytes, base64 (AADHAAR_ENC_KEY, also fine for CRON_SECRET / BACKUP_PASSPHRASE)
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# 32 random bytes, hex (CRON_SECRET alternative; safe in URLs/headers)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copy the output straight into the service's settings page and into your password manager. Do not paste it anywhere else.

## API (`apps/api`, hosted on Render)

| Variable | Required | Example / format | Notes |
|---|---|---|---|
| `NODE_ENV` | yes | `production` (Render), `development` (local), `test` (CI) | |
| `PORT` | yes | `4000` locally | **Render sets this itself**, do not add it there. App must listen on `0.0.0.0:$PORT`. |
| `DATABASE_URL` | yes | `postgresql://user:pass@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require` | From Neon → Connect. Use the **direct** (non-pooled) string, i.e. host without `-pooler`, so `prisma migrate deploy` works. Locally: your local Postgres. |
| `WEB_ORIGIN` | yes | `https://vishal-computers.vercel.app` | Exact public URL of the website, no trailing slash. Used for CORS/CSRF origin checks and links in emails. Comma-separated if more than one is ever needed (API must support that). |
| `AADHAAR_ENC_KEY` | yes | 44-char base64 string (32 bytes) | AES-256-GCM key for Aadhaar numbers. **Never change or lose it once real data exists**: encrypted Aadhaar numbers become unreadable. Keep a copy in the password manager. Different value per environment. |
| `CRON_SECRET` | yes | 64 hex chars | Protects `POST /api/v1/internal/cron` (header `x-cron-secret`). Render generates it; copy the same value to the GitHub secret `CRON_SECRET`. |
| `SESSION_TTL_DAYS` | yes | `1` | Normal login session length (days). |
| `SESSION_REMEMBER_DAYS` | yes | `30` | Session length when "Remember me" is ticked. |
| `RATE_LIMIT_MULTIPLIER` | no | `1` | Local test runs only: multiplies every rate limit so the Playwright suite can submit many forms. The API refuses to start in production unless it is 1. |
| `MAIL_DRIVER` | yes (prod) | `brevo` | `outbox` (emails kept in memory, readable at `GET /api/v1/dev/outbox`; default when unset; **refused in production**), `brevo` (Brevo HTTPS API: use this on Render, whose free plan blocks SMTP ports) or `smtp` (Nodemailer) or `off` (email switched off, allowed in production: nothing is sent, online registration answers "not open yet", forgot-password codes are not sent, notices are skipped). |
| `BREVO_API_KEY` | with `brevo` | `xkeysib-...` | Brevo → SMTP & API → API keys. |
| `MAIL_FROM` | with `brevo`/`smtp` | `no-reply@your-domain.example` | Sender address only (the name is `MAIL_FROM_NAME`). Must be a **verified sender or domain** in Brevo. |
| `MAIL_FROM_NAME` | no | `VISHAL COMPUTERS SEOHARA` | Display name on emails. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | with `smtp` | `smtp.gmail.com`, `587`, `false`, … | Only for `MAIL_DRIVER=smtp` (local or a host that allows SMTP). 587 = STARTTLS (`SMTP_SECURE=false`), 465 = TLS (`true`). |
| `CLOUDINARY_CLOUD_NAME` | yes (prod) | `dxxxxxxx` | Cloudinary dashboard → Product environment credentials. |
| `CLOUDINARY_API_KEY` | yes (prod) | digits | Same place. |
| `CLOUDINARY_API_SECRET` | yes (prod) | string | Same place (click "reveal"). Secret. |
| `ADMIN_EMAIL` | yes | `owner@example.com` | First admin account created by the seed script. |
| `ADMIN_PASSWORD` | yes | strong password, 12+ chars | Used only when the seed creates the admin. Change it after the first login. |

In CI (`.github/workflows/ci.yml`) the provider keys are set to `ci-placeholder` and `AADHAAR_ENC_KEY` / `CRON_SECRET` are random per run. The API must not call Brevo or Cloudinary when `NODE_ENV=test` or the keys are placeholders (log instead).

## Web (`apps/web`, hosted on Vercel)

| Variable | Required | Example | Notes |
|---|---|---|---|
| `API_URL` | yes | `https://vishal-computers-api.onrender.com` | Server-side only. Next.js rewrites `/api/:path*` → `${API_URL}/api/:path*`, so the browser only talks to the website's own origin (cookies stay first-party). No trailing slash. Locally `http://localhost:4000`. |
| `NEXT_PUBLIC_SITE_URL` | yes | `https://vishal-computers.vercel.app` | Public URL, used for canonical links, sitemap, Open Graph. Baked into the build: redeploy after changing it. |

## GitHub repository secrets (Settings → Secrets and variables → Actions)

| Secret | Used by | Value |
|---|---|---|
| `API_BASE` | `cron.yml` | Render API URL, e.g. `https://vishal-computers-api.onrender.com` (no trailing slash) |
| `CRON_SECRET` | `cron.yml` | Same value as `CRON_SECRET` on Render |
| `NEON_DATABASE_URL_DIRECT` | `backup.yml` | Neon **direct** connection string for production (`sslmode=require`) |
| `BACKUP_PASSPHRASE` | `backup.yml` | Long random passphrase. Also store it in your password manager: without it backups cannot be restored. |

## End-to-end tests (`tests`, CI only)

| Variable | Value in CI |
|---|---|
| `BASE_URL` | `http://localhost:3000` (website) |
| `API_BASE_URL` | `http://localhost:4000` (API) |
