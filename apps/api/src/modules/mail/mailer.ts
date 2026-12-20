import type { MailDriver } from '@vc/shared';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Optional files (e.g. the certificate PDF). Drivers must never log their content. */
  attachments?: MailAttachment[];
}

export interface MailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

/**
 * Sends one email. Injected with the Mailer class as the token (like FileStorage), so tests and
 * local development use the in-memory OutboxMailer and never reach a real provider.
 * Implementations must never log the recipient, the body or any code in it.
 */
export abstract class Mailer {
  abstract readonly driver: MailDriver;
  abstract send(message: MailMessage): Promise<void>;
}

export class MailSendError extends Error {
  constructor(driver: MailDriver, detail: string) {
    super(`${driver}: ${detail}`);
    this.name = 'MailSendError';
  }
}
