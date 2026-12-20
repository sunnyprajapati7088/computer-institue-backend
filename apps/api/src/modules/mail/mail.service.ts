import { Injectable, Logger } from '@nestjs/common';
import {
  admissionApprovedEmail,
  admissionRejectedEmail,
  certificatePdfEmail,
  certificateReadyEmail,
  type CertificateMailInfo,
  passwordChangedEmail,
  type AdmissionMailInfo,
  registrationCodeEmail,
  resetCodeEmail,
  type MailContent,
} from './mail-templates.js';
import { Mailer, type MailAttachment } from './mailer.js';

/** The emails the API sends. Never logs addresses, codes or bodies. */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');

  constructor(private readonly mailer: Mailer) {}

  get driver(): Mailer['driver'] {
    return this.mailer.driver;
  }

  /** Throws if the provider fails (the caller decides what the user sees). */
  sendRegistrationCode(to: string, code: string): Promise<void> {
    return this.send(to, registrationCodeEmail(code), 'registration code');
  }

  sendResetCode(to: string, code: string): Promise<void> {
    return this.send(to, resetCodeEmail(code), 'reset code');
  }

  /** Best effort: a failed notice must not undo a password change. */
  async sendPasswordChanged(to: string): Promise<void> {
    await this.send(
      to,
      passwordChangedEmail(),
      'password-changed notice',
    ).catch(() => undefined);
  }

  /**
   * Best effort: the decision is already saved. Resolves false (and logs, without the address)
   * when the provider fails; never throws.
   */
  async sendAdmissionDecision(
    to: string,
    decision: 'APPROVED' | 'REJECTED',
    info: AdmissionMailInfo,
  ): Promise<boolean> {
    const mail =
      decision === 'APPROVED'
        ? admissionApprovedEmail(info)
        : admissionRejectedEmail(info);
    return this.send(to, mail, `admission ${decision.toLowerCase()} notice`)
      .then(() => true)
      .catch(() => false);
  }

  /** Best effort (daily cron): resolves false and logs without the address when the provider fails. */
  async sendCertificateReady(
    to: string,
    info: CertificateMailInfo,
  ): Promise<boolean> {
    return this.send(
      to,
      certificateReadyEmail(info),
      'certificate-ready notice',
    )
      .then(() => true)
      .catch(() => false);
  }

  /** "Email me my certificate": throws if the provider fails (the caller answers with an error). */
  sendCertificatePdf(
    to: string,
    info: CertificateMailInfo,
    pdf: Buffer,
  ): Promise<void> {
    return this.send(to, certificatePdfEmail(info), 'certificate PDF', [
      {
        filename: `${info.certNo}.pdf`,
        contentType: 'application/pdf',
        content: pdf,
      },
    ]);
  }

  private async send(
    to: string,
    mail: MailContent,
    kind: string,
    attachments?: MailAttachment[],
  ): Promise<void> {
    try {
      await this.mailer.send({
        to,
        ...mail,
        ...(attachments ? { attachments } : {}),
      });
    } catch (err) {
      this.logger.warn(
        `Could not send ${kind} via ${this.mailer.driver}: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      throw err;
    }
  }
}
