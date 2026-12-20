import { Mailer, MailSendError, type MailMessage } from './mailer.js';

export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

export interface BrevoOptions {
  apiKey: string;
  from: string;
  fromName: string;
}

/** Brevo transactional email over HTTPS (works on Render's free plan, unlike SMTP). Global fetch, no SDK. */
export class BrevoMailer extends Mailer {
  readonly driver = 'brevo' as const;

  constructor(
    private readonly opts: BrevoOptions,
    private readonly fetchFn: typeof fetch = globalThis.fetch,
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    let res: Response;
    try {
      res = await this.fetchFn(BREVO_SEND_URL, {
        method: 'POST',
        headers: {
          'api-key': this.opts.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: this.opts.fromName, email: this.opts.from },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
          htmlContent: message.html,
          ...(message.attachments?.length
            ? {
                attachment: message.attachments.map((a) => ({
                  name: a.filename,
                  content: a.content.toString('base64'),
                })),
              }
            : {}),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new MailSendError(
        'brevo',
        err instanceof Error ? err.name : 'network error',
      );
    }
    if (!res.ok) {
      // The body may echo the recipient; report the status only.
      throw new MailSendError('brevo', `HTTP ${res.status}`);
    }
  }
}
