import { Injectable } from '@nestjs/common';
import type {
  AdminCertificateRowDto,
  AdminResultRowDto,
  AdminStatsDto,
  AdminStudentDetailDto,
  AdminStudentRowDto,
  Paginated,
  adminCertificatesQuerySchema,
  adminResultsQuerySchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { AadhaarCryptoService } from '../../common/crypto/aadhaar-crypto.service.js';
import type { CsvCell } from '../../common/csv/csv.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  ADMISSION_SUMMARY_SELECT,
  toAdmissionDto,
} from '../admissions/admission-dto.js';
import { AuditService } from '../audit/audit.service.js';
import {
  CERTIFICATE_SELECT,
  toCertificateDto,
} from '../certificates/certificate-status.js';
import { ATTEMPT_SELECT, toResultDto } from '../exams/exam-dto.js';
import { FilesService } from '../files/files.service.js';
import {
  CSV_EXPORT_MAX_ROWS,
  ilike,
  isUuid,
  istMonthStart,
  notFound,
  pageArgs,
  searchOf,
  toPage,
  type ListQuery,
} from './admin-common.js';

export type ResultsQuery = z.output<typeof adminResultsQuerySchema>;
export type CertificatesQuery = z.output<typeof adminCertificatesQuerySchema>;

const STUDENT_ROW_SELECT = {
  id: true,
  regNo: true,
  fullName: true,
  mobile: true,
  district: true,
  createdAt: true,
  user: { select: { email: true, lockedUntil: true, emailVerifiedAt: true } },
  _count: { select: { admissions: true } },
} as const satisfies Prisma.StudentSelect;

type StudentRow = Prisma.StudentGetPayload<{
  select: typeof STUDENT_ROW_SELECT;
}>;

const RESULT_SELECT = {
  ...ATTEMPT_SELECT,
  admission: {
    select: {
      id: true,
      admissionNo: true,
      student: { select: { id: true, regNo: true, fullName: true } },
    },
  },
} as const satisfies Prisma.ExamAttemptSelect;

type ResultRow = Prisma.ExamAttemptGetPayload<{
  select: typeof RESULT_SELECT;
}>;

const FINISHED = ['SUBMITTED', 'EXPIRED'] as const;

/** Stats, students, results and certificates for STAFF and ADMIN (read mostly). */
@Injectable()
export class AdminPeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly aadhaar: AadhaarCryptoService,
    private readonly audit: AuditService,
  ) {}

  // ---------- stats ----------

  async stats(now = new Date()): Promise<AdminStatsDto> {
    const month = istMonthStart(now);
    const p = this.prisma;
    const [
      admissions,
      studentsTotal,
      studentsNew,
      examRows,
      certPending,
      certAvailable,
      certRevoked,
      enquiriesNew,
      stampOpen,
      activeCourses,
      examsWithoutQuestions,
    ] = await Promise.all([
      p.admission.groupBy({ by: ['status'], _count: { _all: true } }),
      p.student.count({ where: { regNo: { not: null } } }),
      p.student.count({
        where: { regNo: { not: null }, createdAt: { gte: month } },
      }),
      p.$queryRaw<
        { in_progress: number; finished: number; passed: number }[]
      >`SELECT
          count(*) FILTER (WHERE a.status = 'IN_PROGRESS')::int AS in_progress,
          count(*) FILTER (WHERE a.status <> 'IN_PROGRESS' AND coalesce(a.submitted_at, a.deadline_at) >= ${month})::int AS finished,
          count(*) FILTER (WHERE a.status <> 'IN_PROGRESS' AND coalesce(a.submitted_at, a.deadline_at) >= ${month}
                           AND a.percent >= coalesce(a.pass_percent, e.pass_percent))::int AS passed
        FROM exam_attempts a JOIN exams e ON e.id = a.exam_id`,
      p.certificate.count({
        where: { revokedAt: null, availableAt: { gt: now } },
      }),
      p.certificate.count({
        where: { revokedAt: null, availableAt: { lte: now } },
      }),
      p.certificate.count({ where: { revokedAt: { not: null } } }),
      p.enquiry.count({ where: { status: 'NEW' } }),
      p.stampOrder.count({
        where: { status: { in: ['NEW', 'CONFIRMED', 'READY'] } },
      }),
      p.course.count({ where: { isActive: true } }),
      p.exam.count({
        where: {
          course: { isActive: true },
          questions: { none: { isActive: true } },
        },
      }),
    ]);
    const byStatus = (s: string) =>
      admissions.find((a) => a.status === s)?._count._all ?? 0;
    const ex = examRows[0] ?? { in_progress: 0, finished: 0, passed: 0 };
    return {
      admissions: {
        pending: byStatus('PENDING'),
        approved: byStatus('APPROVED'),
        completed: byStatus('COMPLETED'),
        rejected: byStatus('REJECTED'),
      },
      students: { total: studentsTotal, newThisMonth: studentsNew },
      exams: {
        inProgress: ex.in_progress,
        finishedThisMonth: ex.finished,
        passedThisMonth: ex.passed,
      },
      certificates: {
        pending: certPending,
        available: certAvailable,
        revoked: certRevoked,
      },
      enquiries: { new: enquiriesNew },
      stampOrders: { open: stampOpen },
      content: { activeCourses, examsWithoutQuestions },
    };
  }

  // ---------- students ----------

  private studentWhere(qRaw: string | undefined): Prisma.StudentWhereInput {
    const q = searchOf(qRaw);
    return {
      regNo: { not: null },
      ...(q
        ? {
            OR: [
              { fullName: ilike(q) },
              { regNo: ilike(q) },
              { mobile: { contains: q } },
              { user: { email: ilike(q) } },
            ],
          }
        : {}),
    };
  }

  private toStudentRow(r: StudentRow, now: Date): AdminStudentRowDto {
    return {
      id: r.id,
      regNo: r.regNo ?? '',
      fullName: r.fullName,
      email: r.user.email,
      mobile: r.mobile,
      district: r.district,
      createdAt: r.createdAt.toISOString(),
      admissions: r._count.admissions,
      locked: !!r.user.lockedUntil && r.user.lockedUntil > now,
    };
  }

  async students(query: ListQuery): Promise<Paginated<AdminStudentRowDto>> {
    const where = this.studentWhere(query.q);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.student.count({ where }),
      this.prisma.student.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
        select: STUDENT_ROW_SELECT,
      }),
    ]);
    const now = new Date();
    return toPage(
      rows.map((r) => this.toStudentRow(r, now)),
      query,
      total,
    );
  }

  async studentsCsv(q: string | undefined): Promise<CsvCell[][]> {
    const rows = await this.prisma.student.findMany({
      where: this.studentWhere(q),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: CSV_EXPORT_MAX_ROWS,
      select: STUDENT_ROW_SELECT,
    });
    const now = new Date();
    return [
      [
        'regNo',
        'fullName',
        'email',
        'mobile',
        'district',
        'createdAt',
        'admissions',
        'locked',
      ],
      ...rows.map((r) => {
        const s = this.toStudentRow(r, now);
        return [
          s.regNo,
          s.fullName,
          s.email,
          s.mobile,
          s.district,
          s.createdAt,
          s.admissions,
          s.locked ? 'yes' : 'no',
        ];
      }),
    ];
  }

  async student(id: string): Promise<AdminStudentDetailDto> {
    if (!isUuid(id)) throw notFound('Student');
    const row = await this.prisma.student.findUnique({
      where: { id },
      select: {
        ...STUDENT_ROW_SELECT,
        fatherName: true,
        motherName: true,
        dob: true,
        gender: true,
        address: true,
        state: true,
        pincode: true,
        aadhaarLast4: true,
        photoKey: true,
      },
    });
    if (!row?.regNo) throw notFound('Student');
    const now = new Date();
    const [admissions, attempts, certificates] = await Promise.all([
      this.prisma.admission.findMany({
        where: { studentId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: ADMISSION_SUMMARY_SELECT,
      }),
      this.prisma.examAttempt.findMany({
        where: { admission: { studentId: id }, status: { in: [...FINISHED] } },
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        select: ATTEMPT_SELECT,
      }),
      this.prisma.certificate.findMany({
        where: { studentId: id },
        orderBy: [{ resultAt: 'desc' }, { id: 'desc' }],
        select: CERTIFICATE_SELECT,
      }),
    ]);
    return {
      ...this.toStudentRow(row, now),
      fatherName: row.fatherName,
      ...(row.motherName ? { motherName: row.motherName } : {}),
      dob: row.dob.toISOString().slice(0, 10),
      gender: row.gender,
      address: row.address,
      state: row.state,
      pincode: row.pincode,
      aadhaarMasked: this.aadhaar.mask(row.aadhaarLast4),
      ...(row.photoKey ? { photoUrl: this.files.signedUrl(row.photoKey) } : {}),
      ...(row.user.emailVerifiedAt
        ? { emailVerifiedAt: row.user.emailVerifiedAt.toISOString() }
        : {}),
      admissionsList: admissions.map(toAdmissionDto),
      results: attempts.flatMap((a) => {
        const r = toResultDto(a);
        return r ? [r] : [];
      }),
      certificates: certificates.map((c) => toCertificateDto(c, now)),
    };
  }

  /** Clears failed logins and the lockout of a verified student. */
  async unlockStudent(actor: AuthUser, id: string, ip?: string): Promise<void> {
    if (!isUuid(id)) throw notFound('Student');
    const row = await this.prisma.student.findUnique({
      where: { id },
      select: { regNo: true, userId: true },
    });
    if (!row?.regNo) throw notFound('Student');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: row.userId },
        data: { failedLogins: 0, lockedUntil: null },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'student.unlock',
          entity: 'student',
          entityId: id,
          meta: { regNo: row.regNo },
          ip: ip ?? null,
        },
        tx,
      );
    });
  }

  // ---------- results ----------

  private async resultWhere(
    query: Omit<ResultsQuery, 'page' | 'limit'>,
  ): Promise<Prisma.ExamAttemptWhereInput> {
    const q = searchOf(query.q);
    const and: Prisma.ExamAttemptWhereInput[] = [
      { status: query.status ? query.status : { in: [...FINISHED] } },
    ];
    if (query.courseSlug)
      and.push({ exam: { course: { slug: query.courseSlug } } });
    if (q)
      and.push({
        OR: [
          { admission: { admissionNo: ilike(q) } },
          { admission: { student: { regNo: ilike(q) } } },
          { admission: { student: { fullName: ilike(q) } } },
        ],
      });
    if (query.passed) {
      // Passed = percent >= the pass mark stored with the attempt (or the exam's, for older rows).
      const passedIds = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT a.id FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
        WHERE a.status <> 'IN_PROGRESS' AND a.percent >= coalesce(a.pass_percent, e.pass_percent)`;
      const ids = passedIds.map((r) => r.id);
      and.push(
        query.passed === 'true' ? { id: { in: ids } } : { id: { notIn: ids } },
      );
    }
    return { AND: and };
  }

  private toResultRow(r: ResultRow): AdminResultRowDto | undefined {
    const result = toResultDto(r);
    if (!result) return undefined;
    return {
      ...result,
      attemptId: r.id,
      admissionId: r.admission.id,
      admissionNo: r.admission.admissionNo,
      studentId: r.admission.student.id,
      regNo: r.admission.student.regNo ?? '',
      studentName: r.admission.student.fullName,
    };
  }

  private readonly resultOrder: Prisma.ExamAttemptOrderByWithRelationInput[] = [
    { submittedAt: { sort: 'desc', nulls: 'last' } },
    { deadlineAt: 'desc' },
    { id: 'desc' },
  ];

  async results(query: ResultsQuery): Promise<Paginated<AdminResultRowDto>> {
    const where = await this.resultWhere(query);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.examAttempt.count({ where }),
      this.prisma.examAttempt.findMany({
        where,
        orderBy: this.resultOrder,
        ...pageArgs(query),
        select: RESULT_SELECT,
      }),
    ]);
    return toPage(
      rows.flatMap((r) => {
        const row = this.toResultRow(r);
        return row ? [row] : [];
      }),
      query,
      total,
    );
  }

  async resultsCsv(
    query: Omit<ResultsQuery, 'page' | 'limit'>,
  ): Promise<CsvCell[][]> {
    const rows = await this.prisma.examAttempt.findMany({
      where: await this.resultWhere(query),
      orderBy: this.resultOrder,
      take: CSV_EXPORT_MAX_ROWS,
      select: RESULT_SELECT,
    });
    return [
      [
        'admissionNo',
        'regNo',
        'studentName',
        'courseSlug',
        'courseName',
        'score',
        'total',
        'percent',
        'grade',
        'passed',
        'passPercent',
        'status',
        'submittedAt',
      ],
      ...rows.flatMap((r) => {
        const x = this.toResultRow(r);
        return x
          ? [
              [
                x.admissionNo,
                x.regNo,
                x.studentName,
                x.courseSlug,
                x.courseName,
                x.score,
                x.total,
                x.percent,
                x.grade,
                x.passed ? 'yes' : 'no',
                x.passPercent,
                x.status,
                x.submittedAt,
              ],
            ]
          : [];
      }),
    ];
  }

  // ---------- certificates ----------

  async certificates(
    query: CertificatesQuery,
  ): Promise<Paginated<AdminCertificateRowDto>> {
    const now = new Date();
    const q = searchOf(query.q);
    const and: Prisma.CertificateWhereInput[] = [];
    if (query.status === 'REVOKED') and.push({ revokedAt: { not: null } });
    if (query.status === 'PENDING')
      and.push({ revokedAt: null, availableAt: { gt: now } });
    if (query.status === 'AVAILABLE')
      and.push({ revokedAt: null, availableAt: { lte: now } });
    if (q)
      and.push({
        OR: [
          { certNo: ilike(q) },
          { student: { fullName: ilike(q) } },
          { student: { regNo: ilike(q) } },
        ],
      });
    const where: Prisma.CertificateWhereInput = { AND: and };
    const select = {
      ...CERTIFICATE_SELECT,
      student: { select: { id: true, regNo: true, fullName: true } },
      attempt: { select: { percent: true, admissionId: true } },
    } as const satisfies Prisma.CertificateSelect;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.certificate.count({ where }),
      this.prisma.certificate.findMany({
        where,
        orderBy: [{ resultAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
        select,
      }),
    ]);
    return toPage(
      rows.map((r) => ({
        ...toCertificateDto(r, now),
        studentId: r.student.id,
        regNo: r.student.regNo ?? '',
        studentName: r.student.fullName,
        admissionId: r.attempt.admissionId,
      })),
      query,
      total,
    );
  }
}
