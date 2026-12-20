import { EnvValidationError, loadEnv } from './env.schema.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
  AADHAAR_ENC_KEY: Buffer.alloc(32, 7).toString('base64'),
  CRON_SECRET: 'a'.repeat(40),
};
const brevo = {
  MAIL_DRIVER: 'brevo',
  BREVO_API_KEY: 'xkeysib-test-not-real',
  MAIL_FROM: 'noreply@example.test',
};
const prod = {
  ...base,
  ...brevo,
  NODE_ENV: 'production',
  WEB_ORIGIN: 'https://vc.vercel.app',
};

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv(base);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      SESSION_TTL_DAYS: 1,
      SESSION_REMEMBER_DAYS: 30,
    });
    expect(env.WEB_ORIGIN).toEqual(['http://localhost:3000']);
    expect(env.BREVO_API_KEY).toBeUndefined();
  });

  it('treats empty optional values as unset and splits WEB_ORIGIN', () => {
    const env = loadEnv({
      ...base,
      BREVO_API_KEY: '',
      ADMIN_EMAIL: '',
      WEB_ORIGIN: 'http://a.test, http://b.test/',
    });
    expect(env.ADMIN_EMAIL).toBeUndefined();
    expect(env.WEB_ORIGIN).toEqual(['http://a.test', 'http://b.test']);
  });

  it('fails fast listing every bad variable without echoing values', () => {
    try {
      loadEnv({
        DATABASE_URL: 'mysql://x',
        AADHAAR_ENC_KEY: 'c2hvcnQ=',
        CRON_SECRET: 'short-secret',
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvValidationError);
      const msg = (e as Error).message;
      expect(msg).toContain('DATABASE_URL');
      expect(msg).toContain('AADHAAR_ENC_KEY');
      expect(msg).toContain('CRON_SECRET');
      expect(msg).not.toContain('short-secret');
    }
  });

  it('refuses development placeholders in production', () => {
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: 'production',
        AADHAAR_ENC_KEY: Buffer.alloc(32).toString('base64'),
        CRON_SECRET: 'dev-cron-secret-change-me',
        WEB_ORIGIN: 'http://insecure.test',
      }),
    ).toThrow(/AADHAAR_ENC_KEY[\s\S]*CRON_SECRET[\s\S]*WEB_ORIGIN/);
    expect(loadEnv(prod).NODE_ENV).toBe('production');
  });

  it('allows a rate-limit multiplier only outside production', () => {
    expect(loadEnv(base).RATE_LIMIT_MULTIPLIER).toBe(1);
    expect(
      loadEnv({ ...base, RATE_LIMIT_MULTIPLIER: '50' }).RATE_LIMIT_MULTIPLIER,
    ).toBe(50);
    expect(() => loadEnv({ ...prod, RATE_LIMIT_MULTIPLIER: '50' })).toThrow(
      /RATE_LIMIT_MULTIPLIER/,
    );
  });

  describe('mail settings', () => {
    it('defaults: no driver (outbox outside production), sender name, SMTP port 587', () => {
      const env = loadEnv(base);
      expect(env.MAIL_DRIVER).toBeUndefined();
      expect(env.MAIL_FROM_NAME).toBe('VISHAL COMPUTERS SEOHARA');
      expect(env.SMTP_PORT).toBe(587);
      expect(env.SMTP_SECURE).toBe(false);
      expect(loadEnv({ ...base, SMTP_SECURE: 'true' }).SMTP_SECURE).toBe(true);
    });

    it('refuses outbox (or no driver) in production', () => {
      const { MAIL_DRIVER: _d, ...noDriver } = prod;
      expect(() => loadEnv(noDriver)).toThrow(/MAIL_DRIVER/);
      expect(() => loadEnv({ ...prod, MAIL_DRIVER: 'outbox' })).toThrow(
        /MAIL_DRIVER/,
      );
      expect(() => loadEnv({ ...base, MAIL_DRIVER: 'carrier-pigeon' })).toThrow(
        /MAIL_DRIVER/,
      );
    });

    it('brevo and smtp need their settings, listed without values', () => {
      try {
        loadEnv({ ...prod, BREVO_API_KEY: '', MAIL_FROM: '' });
        expect.unreachable();
      } catch (e) {
        expect((e as Error).message).toMatch(/BREVO_API_KEY[\s\S]*MAIL_FROM/);
      }
      try {
        loadEnv({
          ...base,
          MAIL_DRIVER: 'smtp',
          SMTP_PASS: 'super-secret-pass',
        });
        expect.unreachable();
      } catch (e) {
        const msg = (e as Error).message;
        expect(msg).toMatch(/SMTP_HOST[\s\S]*SMTP_USER[\s\S]*MAIL_FROM/);
        expect(msg).not.toContain('SMTP_PASS');
        expect(msg).not.toContain('super-secret-pass');
      }
      expect(
        loadEnv({
          ...prod,
          MAIL_DRIVER: 'smtp',
          SMTP_HOST: 'smtp.example.test',
          SMTP_USER: 'u',
          SMTP_PASS: 'p',
        }).MAIL_DRIVER,
      ).toBe('smtp');
    });
  });
});
