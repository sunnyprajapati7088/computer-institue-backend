import { Injectable } from '@nestjs/common';
import {
  EXAM_RULES,
  SITE,
  type AdminCourseDto,
  type AdminExamDto,
  type AdminGalleryImageDto,
  type AdminJansevaServiceDto,
  type AdminQuestionDto,
  type AdminSettingsDto,
  type AdminStampTypeDto,
  type ContactSettingsDto,
  type Paginated,
  type QuestionImportResultDto,
  type adminQuestionsQuerySchema,
  type bankDetailsSchema,
  type contactSettingsSchema,
  type courseSchema,
  type courseUpdateSchema,
  type examSettingsSchema,
  type galleryImageSchema,
  type galleryImageUpdateSchema,
  type jansevaServiceSchema,
  type jansevaServiceUpdateSchema,
  type questionSchema,
  type questionUpdateSchema,
  type stampTypeSchema,
  type stampTypeUpdateSchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import type { CsvCell } from '../../common/csv/csv.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import { parseBankDetails } from '../admissions/admission-dto.js';
import { AuditService } from '../audit/audit.service.js';
import { toCourseDto } from '../courses/courses.service.js';
import { parseOptions } from '../exams/exam-dto.js';
import { FilesService, type UploadedFileLike } from '../files/files.service.js';
import {
  changedFields,
  ilike,
  isForeignKeyViolation,
  isUuid,
  notFound,
  pageArgs,
  searchOf,
  toPage,
} from './admin-common.js';
import { ADMIN_MESSAGES } from './admin-rules.js';
import {
  decodeCsvBytes,
  dropDuplicates,
  parseQuestionCsv,
  questionsToCsvRows,
} from './question-csv.js';

type Out<S extends z.ZodType> = z.output<S>;
export type QuestionsQuery = z.output<typeof adminQuestionsQuerySchema>;

export const GALLERY_FOLDER = 'vc/gallery';
const CONTACT_KEYS = ['phones', 'whatsapp', 'address', 'hours'] as const;

type Tx = Prisma.TransactionClient;

const COURSE_ADMIN_SELECT = {
  exam: { select: { id: true } },
  _count: { select: { admissions: true } },
} as const;

const QUESTION_SELECT = {
  id: true,
  examId: true,
  text: true,
  textHi: true,
  options: true,
  correctIndex: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { answers: true } },
} as const satisfies Prisma.QuestionSelect;

type QuestionRow = Prisma.QuestionGetPayload<{
  select: typeof QUESTION_SELECT;
}>;

const toQuestion = (q: QuestionRow): AdminQuestionDto => ({
  id: q.id,
  examId: q.examId,
  text: q.text,
  ...(q.textHi ? { textHi: q.textHi } : {}),
  options: parseOptions(q.options),
  correctIndex: q.correctIndex,
  isActive: q.isActive,
  used: q._count.answers,
  createdAt: q.createdAt.toISOString(),
  updatedAt: q.updatedAt.toISOString(),
});

/** "919084569937" (stored for wa.me links) → "9084569937". */
export const whatsappTenDigits = (v: unknown): string => {
  const d = typeof v === 'string' ? v.replace(/\D/g, '') : '';
  return d.length === 12 && d.startsWith('91') ? d.slice(2) : d;
};

/** Contact settings rows → ContactSettingsDto (falls back to the site defaults for anything missing). */
export function toContactSettings(
  values: Partial<Record<(typeof CONTACT_KEYS)[number], unknown>>,
): ContactSettingsDto {
  const str = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d);
  const phones = Array.isArray(values.phones)
    ? values.phones.filter((p): p is string => typeof p === 'string')
    : [];
  const a = (values.address ?? {}) as Record<string, unknown>;
  const h = (values.hours ?? {}) as Record<string, unknown>;
  const pincode =
    typeof a.pincode === 'string' && a.pincode ? a.pincode : undefined;
  return {
    phones: phones.length ? phones : [...SITE.phones],
    whatsapp:
      whatsappTenDigits(values.whatsapp) || whatsappTenDigits(SITE.whatsapp),
    address: {
      line1: str(a.line1, SITE.address.line1),
      town: str(a.town, SITE.address.town),
      district: str(a.district, SITE.address.district),
      state: str(a.state, SITE.address.state),
      country: str(a.country, SITE.address.country),
      ...(pincode ? { pincode } : {}),
    },
    hours: {
      short: str(h.short, SITE.hours),
      long: str(h.long, SITE.hoursLong),
    },
  };
}

/**
 * ADMIN_ONLY content: courses, exams, questions (+ CSV), Janseva services, stamp types, gallery, settings.
 * Every write is audited in the same transaction ("<entity>.<verb>", changed field NAMES only).
 */
@Injectable()
export class AdminContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  private log(
    tx: Tx,
    actor: AuthUser,
    action: string,
    entity: string,
    entityId: string | null,
    meta: Prisma.InputJsonValue,
    ip?: string,
  ) {
    return this.audit.log(
      { actorId: actor.id, action, entity, entityId, meta, ip: ip ?? null },
      tx,
    );
  }

  // ---------- courses ----------

  private toCourse(
    c: Prisma.CourseGetPayload<{ include: typeof COURSE_ADMIN_SELECT }>,
  ): AdminCourseDto {
    return {
      ...toCourseDto(c),
      id: c.id,
      isActive: c.isActive,
      sort: c.sort,
      ...(c.exam ? { examId: c.exam.id } : {}),
      admissions: c._count.admissions,
    };
  }

  async courses(): Promise<AdminCourseDto[]> {
    const rows = await this.prisma.course.findMany({
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
      include: COURSE_ADMIN_SELECT,
    });
    return rows.map((c) => this.toCourse(c));
  }

  /** Creates the course and its exam (EXAM_RULES defaults) together. Duplicate slug → 409. */
  async createCourse(
    actor: AuthUser,
    input: Out<typeof courseSchema>,
    ip?: string,
  ): Promise<AdminCourseDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.course.create({
          data: {
            ...input,
            exam: {
              create: {
                durationMin: EXAM_RULES.durationMinutes,
                passPercent: EXAM_RULES.passPercent,
              },
            },
          },
          include: COURSE_ADMIN_SELECT,
        });
        await this.log(
          tx,
          actor,
          'course.create',
          'course',
          c.id,
          { slug: c.slug, examId: c.exam?.id ?? null },
          ip,
        );
        return this.toCourse(c);
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ApiException('CONFLICT', ADMIN_MESSAGES.courseSlugTaken, {
          slug: ADMIN_MESSAGES.courseSlugTaken,
        });
      throw err;
    }
  }

  async updateCourse(
    actor: AuthUser,
    slug: string,
    input: Out<typeof courseUpdateSchema>,
    ip?: string,
  ): Promise<AdminCourseDto> {
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.course.findUnique({
        where: { slug },
        select: { id: true },
      });
      if (!found) throw notFound('Course');
      const c = await tx.course.update({
        where: { id: found.id },
        data: input,
        include: COURSE_ADMIN_SELECT,
      });
      await this.log(
        tx,
        actor,
        'course.update',
        'course',
        c.id,
        { slug, fields: changedFields(input) },
        ip,
      );
      return this.toCourse(c);
    });
  }

  // ---------- exams ----------

  private examInclude = {
    course: { select: { slug: true, name: true, isActive: true } },
    _count: { select: { questions: true, attempts: true } },
  } as const;

  private async toExams(
    rows: Prisma.ExamGetPayload<{
      include: AdminContentService['examInclude'];
    }>[],
  ): Promise<AdminExamDto[]> {
    const active = await this.prisma.question.groupBy({
      by: ['examId'],
      where: { isActive: true, examId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    const activeBy = new Map(active.map((a) => [a.examId, a._count._all]));
    return rows.map((e) => ({
      id: e.id,
      courseSlug: e.course.slug,
      courseName: e.course.name,
      courseActive: e.course.isActive,
      durationMin: e.durationMin,
      questionCount: e.questionCount,
      passPercent: e.passPercent,
      isActive: e.isActive,
      activeQuestions: activeBy.get(e.id) ?? 0,
      totalQuestions: e._count.questions,
      attempts: e._count.attempts,
    }));
  }

  async exams(): Promise<AdminExamDto[]> {
    const rows = await this.prisma.exam.findMany({
      include: this.examInclude,
      orderBy: [{ course: { sort: 'asc' } }, { course: { name: 'asc' } }],
    });
    return this.toExams(rows);
  }

  private async examOr404(id: string, db: Tx | PrismaService = this.prisma) {
    if (!isUuid(id)) throw notFound('Exam');
    const e = await db.exam.findUnique({ where: { id }, select: { id: true } });
    if (!e) throw notFound('Exam');
    return e;
  }

  /** New settings apply to new attempts only (running attempts keep their deadline; results their pass mark). */
  async updateExam(
    actor: AuthUser,
    id: string,
    input: Out<typeof examSettingsSchema>,
    ip?: string,
  ): Promise<AdminExamDto> {
    await this.examOr404(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const e = await tx.exam.update({
        where: { id },
        data: input,
        include: this.examInclude,
      });
      await this.log(
        tx,
        actor,
        'exam.update',
        'exam',
        id,
        { courseSlug: e.course.slug, fields: changedFields(input) },
        ip,
      );
      return e;
    });
    return (await this.toExams([row]))[0]!;
  }

  // ---------- questions ----------

  async questions(
    examId: string,
    query: QuestionsQuery,
  ): Promise<Paginated<AdminQuestionDto>> {
    await this.examOr404(examId);
    const q = searchOf(query.q);
    const where: Prisma.QuestionWhereInput = {
      examId,
      ...(query.active ? { isActive: query.active === 'true' } : {}),
      ...(q ? { OR: [{ text: ilike(q) }, { textHi: ilike(q) }] } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.question.count({ where }),
      this.prisma.question.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
        select: QUESTION_SELECT,
      }),
    ]);
    return toPage(rows.map(toQuestion), query, total);
  }

  async createQuestion(
    actor: AuthUser,
    examId: string,
    input: Out<typeof questionSchema>,
    ip?: string,
  ): Promise<AdminQuestionDto> {
    await this.examOr404(examId);
    return this.prisma.$transaction(async (tx) => {
      const q = await tx.question.create({
        data: {
          examId,
          text: input.text,
          textHi: input.textHi ?? null,
          options: input.options,
          correctIndex: input.correctIndex,
          isActive: input.isActive,
        },
        select: QUESTION_SELECT,
      });
      await this.log(
        tx,
        actor,
        'question.create',
        'question',
        q.id,
        { examId },
        ip,
      );
      return toQuestion(q);
    });
  }

  async updateQuestion(
    actor: AuthUser,
    id: string,
    input: Out<typeof questionUpdateSchema>,
    ip?: string,
  ): Promise<AdminQuestionDto> {
    if (!isUuid(id)) throw notFound('Question');
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.question.findUnique({
        where: { id },
        select: { examId: true },
      });
      if (!found) throw notFound('Question');
      const q = await tx.question.update({
        where: { id },
        data: {
          ...(input.text !== undefined ? { text: input.text } : {}),
          ...('textHi' in input ? { textHi: input.textHi ?? null } : {}),
          ...(input.options !== undefined ? { options: input.options } : {}),
          ...(input.correctIndex !== undefined
            ? { correctIndex: input.correctIndex }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
        select: QUESTION_SELECT,
      });
      await this.log(
        tx,
        actor,
        'question.update',
        'question',
        id,
        { examId: found.examId, fields: changedFields(input) },
        ip,
      );
      return toQuestion(q);
    });
  }

  /** Only never-used questions can be deleted (also enforced by the RESTRICT foreign key). */
  async deleteQuestion(
    actor: AuthUser,
    id: string,
    ip?: string,
  ): Promise<void> {
    if (!isUuid(id)) throw notFound('Question');
    try {
      await this.prisma.$transaction(async (tx) => {
        const q = await tx.question.findUnique({
          where: { id },
          select: { examId: true, _count: { select: { answers: true } } },
        });
        if (!q) throw notFound('Question');
        if (q._count.answers > 0)
          throw new ApiException('CONFLICT', ADMIN_MESSAGES.questionUsed);
        await tx.question.delete({ where: { id } });
        await this.log(
          tx,
          actor,
          'question.delete',
          'question',
          id,
          { examId: q.examId },
          ip,
        );
      });
    } catch (err) {
      if (isForeignKeyViolation(err))
        throw new ApiException('CONFLICT', ADMIN_MESSAGES.questionUsed);
      throw err;
    }
  }

  /**
   * CSV import: every row is validated first (any error → 422, nothing saved). Rows whose text already
   * exists in the exam (trimmed, case-insensitive) or repeats in the file are skipped. The commit runs in
   * ONE transaction with the exam row locked, so two imports of the same file cannot both add the rows.
   */
  async importQuestions(
    actor: AuthUser,
    examId: string,
    file: UploadedFileLike,
    dryRun: boolean,
    ip?: string,
  ): Promise<QuestionImportResultDto> {
    await this.examOr404(examId);
    const rows = parseQuestionCsv(decodeCsvBytes(file.buffer));
    const plan = async (db: Tx | PrismaService) => {
      const existing = await db.question.findMany({
        where: { examId },
        select: { text: true },
      });
      return dropDuplicates(
        rows,
        existing.map((e) => e.text),
      );
    };
    const result = (
      keep: typeof rows,
      skipped: number,
    ): QuestionImportResultDto => ({
      dryRun,
      rows: rows.length,
      added: keep.length,
      skippedDuplicates: skipped,
      preview: keep
        .slice(0, 5)
        .map((r) => ({
          text: r.text,
          options: r.options,
          correctIndex: r.correctIndex,
        })),
    });
    if (dryRun) {
      const { keep, skipped } = await plan(this.prisma);
      return result(keep, skipped);
    }
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM exams WHERE id = ${examId}::uuid FOR UPDATE`;
        const { keep, skipped } = await plan(tx);
        if (keep.length)
          await tx.question.createMany({
            data: keep.map((r) => ({
              examId,
              text: r.text,
              textHi: r.textHi ?? null,
              options: r.options,
              correctIndex: r.correctIndex,
            })),
          });
        await this.log(
          tx,
          actor,
          'question.import',
          'exam',
          examId,
          { rows: rows.length, added: keep.length, skippedDuplicates: skipped },
          ip,
        );
        return result(keep, skipped);
      },
      { timeout: 30_000 },
    );
  }

  async exportQuestions(
    examId: string,
  ): Promise<{ slug: string; rows: CsvCell[][] }> {
    if (!isUuid(examId)) throw notFound('Exam');
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: {
        course: { select: { slug: true } },
        questions: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            text: true,
            textHi: true,
            options: true,
            correctIndex: true,
          },
        },
      },
    });
    if (!exam) throw notFound('Exam');
    return {
      slug: exam.course.slug,
      rows: questionsToCsvRows(
        exam.questions.map((q) => ({ ...q, options: parseOptions(q.options) })),
      ),
    };
  }

  // ---------- Janseva services ----------

  private toService(
    s: Prisma.JansevaServiceGetPayload<object>,
  ): AdminJansevaServiceDto {
    return {
      id: s.id,
      slug: s.slug,
      group: s.group,
      groupName: s.groupName,
      groupNameHi: s.groupNameHi,
      name: s.name,
      ...(s.nameHi ? { nameHi: s.nameHi } : {}),
      description: s.description,
      sort: s.sort,
      isActive: s.isActive,
    };
  }

  async services(): Promise<AdminJansevaServiceDto[]> {
    const rows = await this.prisma.jansevaService.findMany({
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
    });
    return rows.map((s) => this.toService(s));
  }

  async createService(
    actor: AuthUser,
    input: Out<typeof jansevaServiceSchema>,
    ip?: string,
  ): Promise<AdminJansevaServiceDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const s = await tx.jansevaService.create({
          data: { ...input, nameHi: input.nameHi ?? null },
        });
        await this.log(
          tx,
          actor,
          'janseva_service.create',
          'janseva_service',
          s.id,
          { slug: s.slug },
          ip,
        );
        return this.toService(s);
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ApiException('CONFLICT', ADMIN_MESSAGES.serviceSlugTaken, {
          slug: ADMIN_MESSAGES.serviceSlugTaken,
        });
      throw err;
    }
  }

  async updateService(
    actor: AuthUser,
    id: string,
    input: Out<typeof jansevaServiceUpdateSchema>,
    ip?: string,
  ): Promise<AdminJansevaServiceDto> {
    if (!isUuid(id)) throw notFound('Service');
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.jansevaService.findUnique({
        where: { id },
        select: { slug: true },
      });
      if (!found) throw notFound('Service');
      const s = await tx.jansevaService.update({
        where: { id },
        data: {
          ...input,
          ...('nameHi' in input ? { nameHi: input.nameHi ?? null } : {}),
        },
      });
      await this.log(
        tx,
        actor,
        'janseva_service.update',
        'janseva_service',
        id,
        { slug: found.slug, fields: changedFields(input) },
        ip,
      );
      return this.toService(s);
    });
  }

  // ---------- stamp types ----------

  private toStampType(
    t: Prisma.StampTypeGetPayload<object>,
  ): AdminStampTypeDto {
    return {
      id: t.id,
      name: t.name,
      size: t.size,
      price: t.price,
      description: t.description,
      sort: t.sort,
      isActive: t.isActive,
    };
  }

  async stampTypes(): Promise<AdminStampTypeDto[]> {
    const rows = await this.prisma.stampType.findMany({
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
    });
    return rows.map((t) => this.toStampType(t));
  }

  private stampNameTaken() {
    return new ApiException('CONFLICT', ADMIN_MESSAGES.stampNameTaken, {
      name: ADMIN_MESSAGES.stampNameTaken,
    });
  }

  async createStampType(
    actor: AuthUser,
    input: Out<typeof stampTypeSchema>,
    ip?: string,
  ): Promise<AdminStampTypeDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const t = await tx.stampType.create({ data: input });
        await this.log(
          tx,
          actor,
          'stamp_type.create',
          'stamp_type',
          t.id,
          { name: t.name },
          ip,
        );
        return this.toStampType(t);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw this.stampNameTaken();
      throw err;
    }
  }

  async updateStampType(
    actor: AuthUser,
    id: string,
    input: Out<typeof stampTypeUpdateSchema>,
    ip?: string,
  ): Promise<AdminStampTypeDto> {
    if (!isUuid(id)) throw notFound('Stamp type');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const found = await tx.stampType.findUnique({
          where: { id },
          select: { id: true },
        });
        if (!found) throw notFound('Stamp type');
        const t = await tx.stampType.update({ where: { id }, data: input });
        await this.log(
          tx,
          actor,
          'stamp_type.update',
          'stamp_type',
          id,
          { fields: changedFields(input) },
          ip,
        );
        return this.toStampType(t);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw this.stampNameTaken();
      throw err;
    }
  }

  // ---------- gallery ----------

  private toImage(
    g: Prisma.GalleryImageGetPayload<object>,
  ): AdminGalleryImageDto {
    return {
      id: g.id,
      url: this.files.publicUrl(g.imageKey),
      caption: g.caption,
      ...(g.captionHi ? { captionHi: g.captionHi } : {}),
      sort: g.sort,
      createdAt: g.createdAt.toISOString(),
    };
  }

  async gallery(): Promise<AdminGalleryImageDto[]> {
    const rows = await this.prisma.galleryImage.findMany({
      orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((g) => this.toImage(g));
  }

  /** Checks the image by its bytes (413/415), stores it publicly, then saves the row (a failed save deletes it). */
  async addImage(
    actor: AuthUser,
    input: Out<typeof galleryImageSchema>,
    file: UploadedFileLike,
    ip?: string,
  ): Promise<AdminGalleryImageDto> {
    const stored = await this.files.storeImage(file, GALLERY_FOLDER, 'public');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const g = await tx.galleryImage.create({
          data: {
            imageKey: stored.key,
            caption: input.caption,
            captionHi: input.captionHi ?? null,
            sort: input.sort,
          },
        });
        await this.log(
          tx,
          actor,
          'gallery_image.create',
          'gallery_image',
          g.id,
          {},
          ip,
        );
        return this.toImage(g);
      });
    } catch (err) {
      await this.files.deleteQuietly(stored.key, 'public');
      throw err;
    }
  }

  async updateImage(
    actor: AuthUser,
    id: string,
    input: Out<typeof galleryImageUpdateSchema>,
    ip?: string,
  ): Promise<AdminGalleryImageDto> {
    if (!isUuid(id)) throw notFound('Image');
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.galleryImage.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!found) throw notFound('Image');
      const g = await tx.galleryImage.update({
        where: { id },
        data: {
          ...input,
          ...('captionHi' in input
            ? { captionHi: input.captionHi ?? null }
            : {}),
        },
      });
      await this.log(
        tx,
        actor,
        'gallery_image.update',
        'gallery_image',
        id,
        { fields: changedFields(input) },
        ip,
      );
      return this.toImage(g);
    });
  }

  /** Deletes the row, then the stored file (a storage failure is logged; the image is already gone from the site). */
  async deleteImage(actor: AuthUser, id: string, ip?: string): Promise<void> {
    if (!isUuid(id)) throw notFound('Image');
    const key = await this.prisma.$transaction(async (tx) => {
      const g = await tx.galleryImage.findUnique({
        where: { id },
        select: { imageKey: true },
      });
      if (!g) throw notFound('Image');
      await tx.galleryImage.delete({ where: { id } });
      await this.log(
        tx,
        actor,
        'gallery_image.delete',
        'gallery_image',
        id,
        {},
        ip,
      );
      return g.imageKey;
    });
    await this.files.deleteQuietly(key, 'public');
  }

  // ---------- settings ----------

  async settings(): Promise<AdminSettingsDto> {
    const rows = await this.prisma.setting.findMany({
      where: { key: { in: ['bank', ...CONTACT_KEYS] } },
    });
    const value = (k: string) => rows.find((r) => r.key === k)?.value;
    const bank = parseBankDetails(value('bank'));
    return {
      ...(bank ? { bank } : {}),
      contact: toContactSettings({
        phones: value('phones'),
        whatsapp: value('whatsapp'),
        address: value('address'),
        hours: value('hours'),
      }),
      updatedAt: Object.fromEntries(
        rows.map((r) => [r.key, r.updatedAt.toISOString()]),
      ),
    };
  }

  async putBank(
    actor: AuthUser,
    input: Out<typeof bankDetailsSchema>,
    ip?: string,
  ): Promise<AdminSettingsDto> {
    const value: Record<string, string> = {
      accountName: input.accountName,
      bankName: input.bankName,
      accountNo: input.accountNo,
      ifsc: input.ifsc,
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.upiId ? { upiId: input.upiId } : {}),
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.setting.upsert({
        where: { key: 'bank' },
        create: { key: 'bank', value },
        update: { value },
      });
      await this.log(
        tx,
        actor,
        'setting.update',
        'setting',
        'bank',
        { fields: Object.keys(value).sort() },
        ip,
      );
    });
    return this.settings();
  }

  async deleteBank(actor: AuthUser, ip?: string): Promise<AdminSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.setting.deleteMany({ where: { key: 'bank' } });
      await this.log(
        tx,
        actor,
        'setting.delete',
        'setting',
        'bank',
        { deleted: count },
        ip,
      );
    });
    return this.settings();
  }

  /**
   * Stores the contact keys in the shape GET /settings/public already serves: phones (array),
   * whatsapp with the 91 country code (wa.me links), address (+ "full"), hours {short, long}.
   */
  async putContact(
    actor: AuthUser,
    input: Out<typeof contactSettingsSchema>,
    ip?: string,
  ): Promise<AdminSettingsDto> {
    const a = input.address;
    const full =
      [a.line1, a.town, a.district, a.state, a.country].join(', ') +
      (a.pincode ? ` - ${a.pincode}` : '');
    const values: Record<(typeof CONTACT_KEYS)[number], Prisma.InputJsonValue> =
      {
        phones: input.phones,
        whatsapp: `91${input.whatsapp}`,
        address: {
          line1: a.line1,
          town: a.town,
          district: a.district,
          state: a.state,
          country: a.country,
          ...(a.pincode ? { pincode: a.pincode } : {}),
          full,
        },
        hours: { short: input.hours.short, long: input.hours.long },
      };
    await this.prisma.$transaction(async (tx) => {
      for (const key of CONTACT_KEYS)
        await tx.setting.upsert({
          where: { key },
          create: { key, value: values[key] },
          update: { value: values[key] },
        });
      await this.log(
        tx,
        actor,
        'setting.update',
        'setting',
        'contact',
        { fields: [...CONTACT_KEYS] },
        ip,
      );
    });
    return this.settings();
  }
}
