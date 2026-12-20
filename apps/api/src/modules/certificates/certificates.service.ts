import { Injectable, Logger } from '@nestjs/common';
import type { CertificateDetailDto, CertificateDto } from '@vc/shared';
import type { AuthUser } from '../../common/auth-user.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { AppConfig } from '../../config/app-config.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isUuid } from '../admissions/admission-dto.js';
import { AuditService } from '../audit/audit.service.js';
import { FilesService } from '../files/files.service.js';
import { MailService } from '../mail/mail.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { CertificateIssuer } from './certificate-issuer.js';
import {
  buildCertificatePdf,
  PdfTextNotEncodableError,
} from './certificate-pdf.js';
import {
  CERT_MESSAGES,
  CERTIFICATE_SELECT,
  certificateStatus,
  pendingMessage,
  toCertificateDto,
} from './certificate-status.js';
import { istDate } from './verify-status.js';

const DETAIL_SELECT = {
  ...CERTIFICATE_SELECT,
  student: {
    select: {
      fullName: true,
      fatherName: true,
      regNo: true,
      gender: true,
      photoKey: true,
      user: { select: { email: true } },
    },
  },
  course: {
    select: { slug: true, name: true, nameHi: true, durationMonths: true },
  },
} as const satisfies Prisma.CertificateSelect;

type DetailRow = Prisma.CertificateGetPayload<{ select: typeof DETAIL_SELECT }>;

const notFound = () => new ApiException('NOT_FOUND', CERT_MESSAGES.notFound);

/** At most this many ready notices per cron run (the rest go out the next day). */
const READY_BATCH = 500;

export interface CertificateCronResult {
  issued: number;
  readyNotified: number;
  readyEmailFailed: number;
}

/**
 * Certificates: student reads (keyed by the session's student, another student's certificate is a 404),
 * the PDF made on request, admin revoke/restore, and the daily cron jobs (backfill + ready notices).
 * Release is always decided here with the server clock (`now()`).
 */
@Injectable()
export class CertificatesService {
  private readonly logger = new Logger('Certificates');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly files: FilesService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly issuer: CertificateIssuer,
  ) {}

  /** The server clock (replaceable in unit tests). */
  now(): Date {
    return new Date();
  }

  /** First WEB_ORIGIN, without a trailing slash. */
  get siteUrl(): string {
    return (this.config.env.WEB_ORIGIN[0] ?? '').replace(/\/+$/, '');
  }

  verifyUrl(certNo: string): string {
    return `${this.siteUrl}/certificate-verification?id=${encodeURIComponent(certNo)}`;
  }

  private async studentIdOf(user: AuthUser): Promise<string> {
    const row = await this.prisma.student.findUnique({
      where: { userId: user.id },
      select: { id: true, regNo: true },
    });
    if (!row?.regNo)
      throw new ApiException('NOT_FOUND', 'Student profile not found.');
    return row.id;
  }

  private async ownRow(user: AuthUser, id: string): Promise<DetailRow> {
    if (!isUuid(id)) throw notFound();
    const studentId = await this.studentIdOf(user);
    const row = await this.prisma.certificate.findFirst({
      where: { id, studentId },
      select: DETAIL_SELECT,
    });
    if (!row) throw notFound();
    return row;
  }

  /** 403 unless AVAILABLE (pending → the release date; revoked → contact the institute). */
  private assertAvailable(row: DetailRow): void {
    const status = certificateStatus(row, this.now());
    if (status === 'REVOKED')
      throw new ApiException('FORBIDDEN', CERT_MESSAGES.revoked);
    if (status === 'PENDING')
      throw new ApiException('FORBIDDEN', pendingMessage(row.availableAt));
  }

  private toDetail(row: DetailRow): CertificateDetailDto {
    const s = row.student;
    return {
      ...toCertificateDto(row, this.now()),
      student: {
        fullName: s.fullName,
        fatherName: s.fatherName,
        regNo: s.regNo ?? '',
        ...(s.photoKey ? { photoUrl: this.files.signedUrl(s.photoKey) } : {}),
      },
      course: {
        slug: row.course.slug,
        name: row.course.name,
        nameHi: row.course.nameHi,
        durationMonths: row.course.durationMonths,
      },
      issuedOn: istDate(row.issuedAt ?? row.availableAt),
      verifyUrl: this.verifyUrl(row.certNo),
    };
  }

  // ---------- student ----------

  async listMine(user: AuthUser): Promise<CertificateDto[]> {
    const studentId = await this.studentIdOf(user);
    const rows = await this.prisma.certificate.findMany({
      where: { studentId },
      orderBy: [{ resultAt: 'desc' }, { id: 'desc' }],
      select: CERTIFICATE_SELECT,
    });
    const now = this.now();
    return rows.map((r) => toCertificateDto(r, now));
  }

  async detailMine(user: AuthUser, id: string): Promise<CertificateDetailDto> {
    const row = await this.ownRow(user, id);
    this.assertAvailable(row);
    return this.toDetail(row);
  }

  /** The PDF of my AVAILABLE certificate (403 otherwise; 409 when a field cannot be drawn). */
  async pdfMine(
    user: AuthUser,
    id: string,
  ): Promise<{
    certNo: string;
    courseName: string;
    email: string;
    pdf: Buffer;
  }> {
    const row = await this.ownRow(user, id);
    this.assertAvailable(row);
    const d = this.toDetail(row);
    try {
      const pdf = await buildCertificatePdf({
        certNo: d.certNo,
        studentName: d.student.fullName,
        fatherName: d.student.fatherName,
        gender: row.student.gender,
        regNo: d.student.regNo,
        courseName: d.course.name,
        durationMonths: d.course.durationMonths,
        marks: d.marks,
        percent: d.percent,
        grade: d.grade,
        issuedOn: d.issuedOn,
        verifyUrl: d.verifyUrl,
      });
      return {
        certNo: d.certNo,
        courseName: d.course.name,
        email: row.student.user.email,
        pdf,
      };
    } catch (err) {
      if (err instanceof PdfTextNotEncodableError)
        throw new ApiException('CONFLICT', CERT_MESSAGES.notEncodable);
      throw err;
    }
  }

  /** Emails the PDF to the account email; 500 with a friendly message when the provider fails. */
  async emailPdf(made: {
    certNo: string;
    courseName: string;
    email: string;
    pdf: Buffer;
  }): Promise<void> {
    try {
      await this.mail.sendCertificatePdf(
        made.email,
        {
          certNo: made.certNo,
          courseName: made.courseName,
          siteUrl: this.siteUrl,
        },
        made.pdf,
      );
    } catch {
      throw new ApiException('INTERNAL', CERT_MESSAGES.emailFailed);
    }
  }

  /** AdmissionDetailDto.certificate (student and admin views). */
  async forAdmission(admissionId: string): Promise<CertificateDto | undefined> {
    const row = await this.prisma.certificate.findFirst({
      where: { attempt: { admissionId } },
      select: CERTIFICATE_SELECT,
    });
    return row ? toCertificateDto(row, this.now()) : undefined;
  }

  // ---------- admin / staff ----------

  /**
   * Revoke (reason shown to the student) or restore. One conditional UPDATE decides concurrent calls;
   * the audit row and the student's notification commit in the same transaction.
   */
  async setRevoked(
    actor: AuthUser,
    id: string,
    revoke: { reason: string } | null,
    ip?: string,
  ): Promise<CertificateDto> {
    if (!isUuid(id)) throw notFound();
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.certificate.updateMany({
        where: revoke
          ? { id, revokedAt: null }
          : { id, revokedAt: { not: null } },
        data: revoke
          ? { revokedAt: this.now(), revokeReason: revoke.reason }
          : { revokedAt: null, revokeReason: null },
      });
      if (count === 0) {
        const exists = await tx.certificate.count({ where: { id } });
        if (!exists) throw notFound();
        throw new ApiException(
          'CONFLICT',
          revoke ? CERT_MESSAGES.alreadyRevoked : CERT_MESSAGES.notRevoked,
        );
      }
      const updated = await tx.certificate.findUniqueOrThrow({
        where: { id },
        select: CERTIFICATE_SELECT,
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: revoke ? 'certificate.revoke' : 'certificate.restore',
          entity: 'certificate',
          entityId: id,
          meta: {
            certNo: updated.certNo,
            ...(revoke ? { reason: revoke.reason } : {}),
          },
          ip: ip ?? null,
        },
        tx,
      );
      await this.notifications.create(
        {
          studentId: updated.studentId,
          title: revoke
            ? `Certificate revoked: ${updated.course.name}`
            : `Certificate restored: ${updated.course.name}`,
          body: revoke
            ? `Your certificate ${updated.certNo} for ${updated.course.name} has been revoked by the institute. Reason: ${revoke.reason}`
            : `Your certificate ${updated.certNo} for ${updated.course.name} is valid again.`,
        },
        tx,
      );
      return updated;
    });
    return toCertificateDto(row, this.now());
  }

  // ---------- daily cron ----------

  /** Creates the missing certificate of every passed attempt (idempotent; safe with concurrent runs). */
  async backfill(): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT a."id"::text AS "id"
      FROM "exam_attempts" a
      JOIN "exams" e ON e."id" = a."exam_id"
      LEFT JOIN "certificates" c ON c."attempt_id" = a."id"
      WHERE c."id" IS NULL
        AND a."status" IN ('SUBMITTED', 'EXPIRED')
        AND a."score" IS NOT NULL
        AND a."percent" >= COALESCE(a."pass_percent", e."pass_percent")`;
    let issued = 0;
    for (const { id } of rows) {
      const cert = await this.prisma.$transaction((tx) =>
        this.issuer.issueForAttempt(tx, id),
      );
      if (cert) issued++;
    }
    return issued;
  }

  /**
   * Tells each student once that their certificate is ready: claims the row (ready_notified_at,
   * conditional update) together with the in-app notification, then sends the email best effort
   * (a mail failure is logged without personal data and never retried or blocking).
   */
  async notifyReady(
    now = this.now(),
  ): Promise<{ notified: number; emailFailed: number }> {
    const due = await this.prisma.certificate.findMany({
      where: {
        availableAt: { lte: now },
        revokedAt: null,
        readyNotifiedAt: null,
      },
      orderBy: { availableAt: 'asc' },
      take: READY_BATCH,
      select: {
        id: true,
        certNo: true,
        studentId: true,
        course: { select: { name: true } },
        student: { select: { user: { select: { email: true } } } },
      },
    });
    let notified = 0;
    let emailFailed = 0;
    for (const c of due) {
      const claimed = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.certificate.updateMany({
          where: { id: c.id, readyNotifiedAt: null, revokedAt: null },
          data: { readyNotifiedAt: now },
        });
        if (count === 0) return false;
        await this.notifications.create(
          {
            studentId: c.studentId,
            title: `Certificate ready: ${c.course.name}`,
            body: `Your certificate ${c.certNo} for ${c.course.name} is ready. You can view, download, print or email it from your dashboard.`,
          },
          tx,
        );
        return true;
      });
      if (!claimed) continue;
      notified++;
      const sent = await this.mail.sendCertificateReady(c.student.user.email, {
        certNo: c.certNo,
        courseName: c.course.name,
        siteUrl: this.siteUrl,
      });
      if (!sent) emailFailed++;
    }
    if (emailFailed > 0)
      this.logger.warn(
        `Certificate-ready emails failed for ${emailFailed} of ${notified} certificates`,
      );
    return { notified, emailFailed };
  }

  async runDaily(now = this.now()): Promise<CertificateCronResult> {
    const issued = await this.backfill();
    const { notified, emailFailed } = await this.notifyReady(now);
    return { issued, readyNotified: notified, readyEmailFailed: emailFailed };
  }
}
