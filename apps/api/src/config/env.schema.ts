import { MAIL_DRIVERS } from '@vc/shared';
import { z } from 'zod';

/** Empty strings in .env mean "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    schema.optional(),
  );

const ZERO_KEY = Buffer.alloc(32).toString('base64');

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z
      .string()
      .min(1, 'DATABASE_URL is required')
      .refine(
        (v) => /^postgres(ql)?:\/\//.test(v),
        'DATABASE_URL must be a postgresql:// URL',
      ),
    WEB_ORIGIN: z
      .string()
      .default('http://localhost:3000')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim().replace(/\/$/, ''))
          .filter(Boolean),
      )
      .pipe(
        z
          .array(
            z.url({
              message: 'WEB_ORIGIN must be a URL (comma-separate several)',
            }),
          )
          .min(1),
      ),
    AADHAAR_ENC_KEY: z
      .string()
      .min(1, 'AADHAAR_ENC_KEY is required')
      .refine(
        (v) =>
          /^[A-Za-z0-9+/]+={0,2}$/.test(v) &&
          Buffer.from(v, 'base64').length === 32,
        {
          message: 'AADHAAR_ENC_KEY must be 32 random bytes encoded as base64',
        },
      ),
    CRON_SECRET: z
      .string()
      .min(16, 'CRON_SECRET must be at least 16 characters'),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(1),
    SESSION_REMEMBER_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /** Local test runs only: multiplies every @RateLimit limit. Must stay 1 in production. */
    RATE_LIMIT_MULTIPLIER: z.coerce.number().int().min(1).max(1000).default(1),
    /**
     * outbox (memory, local only; default outside production) | smtp (Nodemailer) | brevo (HTTPS API).
     * Render's free plan blocks outbound SMTP ports, so production there must use brevo.
     */
    MAIL_DRIVER: optional(
      z.enum(MAIL_DRIVERS, {
        message: `MAIL_DRIVER must be one of: ${MAIL_DRIVERS.join(', ')}`,
      }),
    ),
    BREVO_API_KEY: optional(z.string()),
    MAIL_FROM: optional(
      z.email({ message: 'MAIL_FROM must be an email address' }),
    ),
    MAIL_FROM_NAME: optional(z.string().max(80)).transform(
      (v) => v ?? 'VISHAL COMPUTERS SEOHARA',
    ),
    SMTP_HOST: optional(z.string()),
    SMTP_PORT: optional(z.coerce.number().int().min(1).max(65535)).transform(
      (v) => v ?? 587,
    ),
    /** true = TLS from the start (port 465); false = STARTTLS (587). */
    SMTP_SECURE: optional(
      z.enum(['true', 'false', '1', '0'], {
        message: 'SMTP_SECURE must be true or false',
      }),
    ).transform((v) => v === 'true' || v === '1'),
    SMTP_USER: optional(z.string()),
    SMTP_PASS: optional(z.string()),
    CLOUDINARY_CLOUD_NAME: optional(z.string()),
    CLOUDINARY_API_KEY: optional(z.string()),
    CLOUDINARY_API_SECRET: optional(z.string()),
    ADMIN_EMAIL: optional(
      z.email({ message: 'ADMIN_EMAIL must be an email address' }),
    ),
    ADMIN_PASSWORD: optional(
      z.string().min(12, 'ADMIN_PASSWORD must be at least 12 characters'),
    ),
  })
  .superRefine((env, ctx) => {
    const missing = (key: string, why: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message: why });
    // A chosen real driver needs its settings, in every environment.
    if (env.MAIL_DRIVER === 'brevo') {
      if (!env.BREVO_API_KEY)
        missing(
          'BREVO_API_KEY',
          'BREVO_API_KEY is required when MAIL_DRIVER=brevo',
        );
      if (!env.MAIL_FROM)
        missing('MAIL_FROM', 'MAIL_FROM is required when MAIL_DRIVER=brevo');
    }
    if (env.MAIL_DRIVER === 'smtp') {
      for (const key of [
        'SMTP_HOST',
        'SMTP_USER',
        'SMTP_PASS',
        'MAIL_FROM',
      ] as const) {
        if (!env[key]) missing(key, `${key} is required when MAIL_DRIVER=smtp`);
      }
    }
    if (env.NODE_ENV !== 'production') return;
    if (!env.MAIL_DRIVER || env.MAIL_DRIVER === 'outbox') {
      missing(
        'MAIL_DRIVER',
        'Set MAIL_DRIVER to brevo, smtp or off in production (outbox keeps emails in memory and is for local testing only)',
      );
    }
    if (env.AADHAAR_ENC_KEY === ZERO_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['AADHAAR_ENC_KEY'],
        message: 'The example all-zero key is not allowed in production',
      });
    }
    if (env.CRON_SECRET.length < 32 || env.CRON_SECRET.startsWith('dev-')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CRON_SECRET'],
        message: 'Use a random secret of at least 32 characters in production',
      });
    }
    if (env.RATE_LIMIT_MULTIPLIER !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['RATE_LIMIT_MULTIPLIER'],
        message: 'RATE_LIMIT_MULTIPLIER must be 1 in production',
      });
    }
    if (env.WEB_ORIGIN.some((o) => !o.startsWith('https://'))) {
      ctx.addIssue({
        code: 'custom',
        path: ['WEB_ORIGIN'],
        message: 'WEB_ORIGIN must use https:// in production',
      });
    }
  });

export type Env = z.output<typeof envSchema>;

export class EnvValidationError extends Error {}

/** Parses and validates the environment. Throws a readable error listing every bad variable (never their values). */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`,
    );
    throw new EnvValidationError(
      `Invalid environment configuration:\n${lines.join('\n')}`,
    );
  }
  return result.data;
}
