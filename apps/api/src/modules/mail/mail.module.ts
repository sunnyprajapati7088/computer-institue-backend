import { Global, Logger, Module } from '@nestjs/common';
import type { MailDriver } from '@vc/shared';
import { AppConfig } from '../../config/app-config.js';
import type { Env } from '../../config/env.schema.js';
import { BrevoMailer } from './brevo-mailer.js';
import { DisabledMailer } from './disabled-mailer.js';
import { DevOutboxController } from './dev-outbox.controller.js';
import { MailService } from './mail.service.js';
import { Mailer } from './mailer.js';
import { OutboxMailer } from './outbox-mailer.js';
import { SmtpMailer } from './smtp-mailer.js';

/**
 * Which driver to use. Tests (NODE_ENV=test) always use the in-memory outbox, so a test run can never
 * send a real email even if .env has provider keys. Outside production the default is the outbox;
 * production must choose smtp or brevo (enforced by the env schema; re-checked here).
 */
export function resolveMailDriver(env: Env): MailDriver {
  if (env.NODE_ENV === 'test') return 'outbox';
  const driver = env.MAIL_DRIVER ?? 'outbox';
  if (driver === 'outbox' && env.NODE_ENV === 'production')
    throw new Error(
      'MAIL_DRIVER=outbox is not allowed in production (set brevo, smtp or off)',
    );
  return driver;
}

export function createMailer(config: AppConfig): Mailer {
  const env = config.env;
  const driver = resolveMailDriver(env);
  const fromName = env.MAIL_FROM_NAME;
  switch (driver) {
    case 'off':
      new Logger('Mail').warn(
        'Email is switched off (MAIL_DRIVER=off): registration and emailed codes are unavailable until a provider is set.',
      );
      return new DisabledMailer();
    case 'brevo':
      return new BrevoMailer({
        apiKey: env.BREVO_API_KEY!,
        from: env.MAIL_FROM!,
        fromName,
      });
    case 'smtp':
      return new SmtpMailer({
        host: env.SMTP_HOST!,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        user: env.SMTP_USER!,
        pass: env.SMTP_PASS!,
        from: env.MAIL_FROM!,
        fromName,
      });
    case 'outbox':
      if (env.NODE_ENV === 'development')
        new Logger('Mail').warn(
          'MAIL_DRIVER=outbox: emails are kept in memory (GET /api/v1/dev/outbox), nothing is sent.',
        );
      return new OutboxMailer();
  }
}

/** Email: OTP, password reset, notices (PROJECT_PLAN.md §3.4). Driver chosen by MAIL_DRIVER. */
@Global()
@Module({
  controllers: [DevOutboxController],
  providers: [
    { provide: Mailer, useFactory: createMailer, inject: [AppConfig] },
    MailService,
  ],
  exports: [MailService, Mailer],
})
export class MailModule {}
