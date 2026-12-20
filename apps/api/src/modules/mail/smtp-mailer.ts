import nodemailer from 'nodemailer';
import { Mailer, MailSendError, type MailMessage } from './mailer.js';

export interface SmtpOptions {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  fromName: string;
}

/** The part of a Nodemailer transport this driver uses (lets tests pass a fake). */
export interface SmtpTransport {
  sendMail(mail: {
    from: { name: string; address: string };
    to: string;
    subject: string;
    text: string;
    html: string;
    attachments?: { filename: string; contentType: string; content: Buffer }[];
  }): Promise<unknown>;
}

/**
 * SMTP through Nodemailer (e.g. a Gmail app password). NOTE: Render's free plan blocks outbound
 * SMTP ports (25/465/587), so use MAIL_DRIVER=brevo there; SMTP is for other hosts or local use.
 */
export class SmtpMailer extends Mailer {
  readonly driver = 'smtp' as const;

  constructor(
    private readonly opts: SmtpOptions,
    private readonly transport: SmtpTransport = nodemailer.createTransport({
      host: opts.host,
      port: opts.port,
      secure: opts.secure,
      auth: { user: opts.user, pass: opts.pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    }),
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    try {
      await this.transport.sendMail({
        from: { name: this.opts.fromName, address: this.opts.from },
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                contentType: a.contentType,
                content: a.content,
              })),
            }
          : {}),
      });
    } catch (err) {
      // Only the error class/code: SMTP errors can echo the recipient address.
      const code = (err as { code?: unknown }).code;
      throw new MailSendError(
        'smtp',
        typeof code === 'string' ? code : 'send failed',
      );
    }
  }
}
