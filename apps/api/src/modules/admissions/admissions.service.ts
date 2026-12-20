import { Injectable } from '@nestjs/common';
import type {
  AdminAdmissionRowDto,
  AdmissionDetailDto,
  AdmissionDto,
  Paginated,
  adminAdmissionsQuerySchema,
  admissionSchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { AadhaarCryptoService } from '../../common/crypto/aadhaar-crypto.service.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { IdGeneratorService } from '../../common/ids/id-generator.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import { AuditService } from '../audit/audit.service.js';
import { CertificatesService } from '../certificates/certificates.service.js';
import { ExamsService } from '../exams/exams.service.js';
import {
  FilesService,
  validateImage,
  type UploadedFileLike,
} from '../files/files.service.js';
import { MailService } from '../mail/mail.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  ADMISSION_SUMMARY_SELECT,
  isUuid,
  parseBankDetails,
  toAdmissionDto,
  whyNotDecided,
} from './admission-dto.js';

export type ApplyInput = z.output<typeof admissionSchema>;
export type AdminAdmissionsQuery = z.output<typeof adminAdmissionsQuerySchema>;
export type Decision = 'APPROVED' | 'REJECTED';

export const SIGNATURE_FOLDER = 'vc/signatures';
/** Name of the partial unique index: one PENDING or APPROVED admission per (student, course). */
export const ACTIVE_ADMISSION_INDEX = 'admissions_active_student_course_key';

const DUPLICATE_MESSAGE =
  'You already have a pending or approved admission for this course.';
const notFound = () => new ApiException('NOT_FOUND', 'Admission not found.');

const DETAIL_SELECT = {
  ...ADMISSION_SUMMARY_SELECT,
  qualification: true,
  signatureKey: true,
  course: {
    select: {
      slug: true,
      name: true,
      nameHi: true,
      durationMonths: true,
      fee: true,
    },
  },
  student: {
    select: {
      regNo: true,
      fullName: true,
      fatherName: true,
      motherName: true,
      dob: true,
      gender: true,
      mobile: true,
      address: true,
      district: true,
      state: true,
      pincode: true,
      aadhaarLast4: true,
      photoKey: true,
      user: { select: { email: true } },
    },
  },
} as const satisfies Prisma.AdmissionSelect;

type DetailRow = Prisma.AdmissionGetPayload<{ select: typeof DETAIL_SELECT }>;

/** A unique violation that is the "one active admission per course" index (not the admission number). */
export function isDuplicateActiveAdmission(err: unknown): boolean {
  return (
    isUniqueViolation(err, ACTIVE_ADMISSION_INDEX) ||
    (isUniqueViolation(err) && !isUniqueViolation(err, 'admission_no'))
  );
}

/**
 * Online admission: students apply for a course; admins/staff approve or reject.
 * Student reads are always keyed by the session's student, so another student's id is a 404.
 */
@Injectable()
export class AdmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ids: IdGeneratorService,
    private readonly files: FilesService,
    private readonly aadhaar: AadhaarCryptoService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
    private readonly exams: ExamsService,
    private readonly certificates: CertificatesService,
  ) {}

  /** The current user's verified student id (404 when the account has no student profile). */
  private async studentIdOf(user: AuthUser): Promise<string> {
    const row = await this.prisma.student.findUnique({
      where: { userId: user.id },
      select: { id: true, regNo: true },
    });
    if (!row?.regNo)
      throw new ApiException('NOT_FOUND', 'Student profile not found.');
    return row.id;
  }

  // ---------- student ----------

  /**
   * Checks the signature (413/415) and the course (404, active only), refuses a second PENDING/APPROVED
   * admission for the same course (409; the partial unique index decides under concurrency), stores the
   * signature privately, then inserts the admission with a fresh VCS/ADM/<year>/<seq> number in one
   * transaction (the number rolls back with a failed insert). A failed insert deletes the signature again.
   */
  async apply(
    user: AuthUser,
    input: ApplyInput,
    signature: UploadedFileLike | undefined,
  ): Promise<AdmissionDto> {
    if (signature) validateImage(signature);
    const studentId = await this.studentIdOf(user);
    const course = await this.prisma.course.findUnique({
      where: { slug: input.courseSlug },
      select: { id: true, isActive: true },
    });
    if (!course?.isActive)
      throw new ApiException(
        'NOT_FOUND',
        'This course is not available for admission.',
      );
    const active = await this.prisma.admission.findFirst({
      where: {
        studentId,
        courseId: course.id,
        status: { in: ['PENDING', 'APPROVED'] },
      },
      select: { id: true },
    });
    if (active) throw new ApiException('CONFLICT', DUPLICATE_MESSAGE);

    const stored = signature
      ? await this.files.storeImage(signature, SIGNATURE_FOLDER, 'private')
      : undefined;
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const admissionNo = await this.ids.nextAdmissionNo(tx);
        return tx.admission.create({
          data: {
            admissionNo,
            studentId,
            courseId: course.id,
            qualification: input.qualification,
            signatureKey: stored?.key ?? null,
          },
          select: ADMISSION_SUMMARY_SELECT,
        });
      });
      return toAdmissionDto(row);
    } catch (err) {
      if (stored) await this.files.deleteQuietly(stored.key, 'private');
      if (isDuplicateActiveAdmission(err))
        throw new ApiException('CONFLICT', DUPLICATE_MESSAGE);
      throw err;
    }
  }

  async listMine(user: AuthUser): Promise<AdmissionDto[]> {
    const studentId = await this.studentIdOf(user);
    const rows = await this.prisma.admission.findMany({
      where: { studentId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: ADMISSION_SUMMARY_SELECT,
    });
    return rows.map(toAdmissionDto);
  }

  async detailMine(user: AuthUser, id: string): Promise<AdmissionDetailDto> {
    if (!isUuid(id)) throw notFound();
    const studentId = await this.studentIdOf(user);
    const row = await this.prisma.admission.findFirst({
      where: { id, studentId },
      select: DETAIL_SELECT,
    });
    if (!row) throw notFound();
    return this.toDetail(row);
  }

  // ---------- admin / staff ----------

  async adminList(
    query: AdminAdmissionsQuery,
  ): Promise<Paginated<AdminAdmissionRowDto>> {
    const q = query.q?.trim();
    const where: Prisma.AdmissionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(q
        ? {
            OR: [
              { admissionNo: { contains: q, mode: 'insensitive' } },
              { student: { regNo: { contains: q, mode: 'insensitive' } } },
              { student: { fullName: { contains: q, mode: 'insensitive' } } },
              {
                student: {
                  user: { email: { contains: q, mode: 'insensitive' } },
                },
              },
            ],
          }
        : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.admission.count({ where }),
      this.prisma.admission.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          ...ADMISSION_SUMMARY_SELECT,
          student: {
            select: {
              regNo: true,
              fullName: true,
              mobile: true,
              user: { select: { email: true } },
            },
          },
        },
      }),
    ]);
    return {
      items: rows.map((r) => ({
        ...toAdmissionDto(r),
        regNo: r.student.regNo ?? '',
        studentName: r.student.fullName,
        email: r.student.user.email,
        mobile: r.student.mobile,
      })),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async adminDetail(id: string): Promise<AdmissionDetailDto> {
    if (!isUuid(id)) throw notFound();
    const row = await this.prisma.admission.findUnique({
      where: { id },
      select: DETAIL_SELECT,
    });
    if (!row) throw notFound();
    return this.toDetail(row);
  }

  /**
   * Approve or reject a PENDING admission. One conditional UPDATE ... WHERE status = 'PENDING' decides
   * the race: concurrent decisions get exactly one winner, the others 409. The audit row and the
   * student's notification commit in the same transaction; the email is sent afterwards, best effort.
   */
  async decide(
    actor: AuthUser,
    id: string,
    decision: Decision,
    remarks: string | undefined,
    ip?: string,
  ): Promise<AdmissionDto> {
    if (!isUuid(id)) throw notFound();
    const note = remarks?.trim() ? remarks.trim() : null;
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.admission.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: decision,
          remarks: note,
          reviewedById: actor.id,
          reviewedAt: new Date(),
        },
      });
      if (count === 0) {
        const current = await tx.admission.findUnique({
          where: { id },
          select: { status: true },
        });
        if (whyNotDecided(current?.status) === 'NOT_FOUND') throw notFound();
        throw new ApiException(
          'CONFLICT',
          `This admission was already ${current!.status.toLowerCase()}.`,
        );
      }
      const updated = await tx.admission.findUniqueOrThrow({
        where: { id },
        select: {
          ...ADMISSION_SUMMARY_SELECT,
          studentId: true,
          student: { select: { user: { select: { email: true } } } },
        },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action:
            decision === 'APPROVED' ? 'admission.approve' : 'admission.reject',
          entity: 'admission',
          entityId: id,
          meta: {
            admissionNo: updated.admissionNo,
            from: 'PENDING',
            to: decision,
            ...(note ? { remarks: note } : {}),
          },
          ip: ip ?? null,
        },
        tx,
      );
      await this.notifications.create(
        {
          studentId: updated.studentId,
          title:
            decision === 'APPROVED'
              ? 'Admission approved'
              : 'Admission not approved',
          body:
            decision === 'APPROVED'
              ? `Your admission ${updated.admissionNo} for ${updated.course.name} has been approved.${note ? ` Note: ${note}` : ''}`
              : `Your admission ${updated.admissionNo} for ${updated.course.name} was not approved. Reason: ${note ?? '-'}`,
        },
        tx,
      );
      return updated;
    });
    await this.mail.sendAdmissionDecision(row.student.user.email, decision, {
      admissionNo: row.admissionNo,
      courseName: row.course.name,
      remarks: note,
    });
    return toAdmissionDto(row);
  }

  // ---------- shared ----------

  private async toDetail(row: DetailRow): Promise<AdmissionDetailDto> {
    const bankRow = await this.prisma.setting.findUnique({
      where: { key: 'bank' },
      select: { value: true },
    });
    const bank = parseBankDetails(bankRow?.value);
    const attempt = await this.exams.summaryForAdmission(row.id);
    const certificate = attempt
      ? await this.certificates.forAdmission(row.id)
      : undefined;
    const s = row.student;
    return {
      ...toAdmissionDto(row),
      qualification: row.qualification,
      ...(row.signatureKey
        ? { signatureUrl: this.files.signedUrl(row.signatureKey) }
        : {}),
      student: {
        regNo: s.regNo ?? '',
        fullName: s.fullName,
        fatherName: s.fatherName,
        ...(s.motherName ? { motherName: s.motherName } : {}),
        dob: s.dob.toISOString().slice(0, 10),
        gender: s.gender,
        mobile: s.mobile,
        email: s.user.email,
        address: s.address,
        district: s.district,
        state: s.state,
        pincode: s.pincode,
        aadhaarMasked: this.aadhaar.mask(s.aadhaarLast4),
        ...(s.photoKey ? { photoUrl: this.files.signedUrl(s.photoKey) } : {}),
      },
      course: {
        slug: row.course.slug,
        name: row.course.name,
        nameHi: row.course.nameHi,
        durationMonths: row.course.durationMonths,
        fee: row.course.fee,
      },
      ...(bank ? { bank } : {}),
      ...(attempt ? { attempt } : {}),
      ...(certificate ? { certificate } : {}),
    };
  }
}
