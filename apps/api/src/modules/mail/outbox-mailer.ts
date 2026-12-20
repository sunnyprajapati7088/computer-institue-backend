import type { OutboxEmailDto } from '@vc/shared';
import { Mailer, type MailMessage } from './mailer.js';

/** Attachment metadata kept by the outbox (never the bytes). */
export interface OutboxAttachment {
  filename: string;
  contentType: string;
  size: number;
}

/** OutboxEmailDto plus attachment metadata (only present when the email had attachments). */
export type OutboxEmail = OutboxEmailDto & { attachments?: OutboxAttachment[] };

export const OUTBOX_SIZE = 200;

/** Keeps the last OUTBOX_SIZE emails in process memory (GET /dev/outbox). Local testing only. */
export class OutboxMailer extends Mailer {
  readonly driver = 'outbox' as const;
  private readonly emails: OutboxEmail[] = [];

  send(message: MailMessage): Promise<void> {
    this.emails.push({
      to: message.to.toLowerCase(),
      subject: message.subject,
      text: message.text,
      createdAt: new Date().toISOString(),
      ...(message.attachments?.length
        ? {
            attachments: message.attachments.map((a) => ({
              filename: a.filename,
              contentType: a.contentType,
              size: a.content.length,
            })),
          }
        : {}),
    });
    if (this.emails.length > OUTBOX_SIZE)
      this.emails.splice(0, this.emails.length - OUTBOX_SIZE);
    return Promise.resolve();
  }

  /** Newest first, optionally only those sent to `to` (case-insensitive). */
  list(to?: string): OutboxEmail[] {
    const wanted = to?.trim().toLowerCase();
    return this.emails
      .filter((e) => !wanted || e.to === wanted)
      .reverse()
      .map((e) => ({
        ...e,
        ...(e.attachments
          ? { attachments: e.attachments.map((a) => ({ ...a })) }
          : {}),
      }));
  }

  clear(): void {
    this.emails.length = 0;
  }
}
