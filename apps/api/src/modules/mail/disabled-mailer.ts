import { Mailer, MailSendError, type MailMessage } from './mailer.js';

/**
 * MAIL_DRIVER=off: the owner has not set up an email provider yet. Every send fails, so callers react as
 * they do to a provider outage (best-effort notices are skipped, codes are not issued). Logs nothing about
 * the message.
 */
export class DisabledMailer extends Mailer {
  readonly driver = 'off' as const;

  send(_message: MailMessage): Promise<void> {
    return Promise.reject(
      new MailSendError('off', 'email is switched off (MAIL_DRIVER=off)'),
    );
  }
}
