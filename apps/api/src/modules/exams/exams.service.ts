import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  AttemptDto,
  AttemptSummaryDto,
  ExamSummaryDto,
  ResultDto,
  SaveAnswersResultDto,
  saveAnswersSchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import { isUuid } from '../admissions/admission-dto.js';
import { AuditService } from '../audit/audit.service.js';
import { CertificateIssuer } from '../certificates/certificate-issuer.js';
import { displayDate } from '../certificates/certificate-status.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ExamClock } from './exam-clock.js';
import {
  ATTEMPT_SELECT,
  QUESTION_VIEW_SELECT,
  toAttemptDto,
  toAttemptSummaryDto,
  toResultDto,
  type AttemptRow,
} from './exam-dto.js';
import {
  countCorrect,
  deadlineFor,
  drawRandom,
  gradeAttempt,
  isPastGrace,
  type RandomInt,
} from './grading.js';

export type SaveAnswersInput = z.output<typeof saveAnswersSchema>;
type AnswerInput = SaveAnswersInput['answers'][number];
type Tx = Prisma.TransactionClient;

export const MESSAGES = {
  attemptNotFound: 'Exam attempt not found.',
  examNotFound: 'Exam not found.',
  needApproval:
    'You can take this exam once your admission for this course is approved.',
  alreadyPassed: 'You have already passed this exam.',
  alreadyTaken:
    'You have already taken this exam. Please contact the institute if you need to take it again.',
  examClosed: 'This exam is not open at the moment.',
  noQuestions: 'This exam has no questions yet. Please try again later.',
  finished: 'This exam has already finished; answers can no longer be changed.',
  timeUp:
    'Time is up for this exam; answers can no longer be changed. Your saved answers have been marked.',
  foreignQuestion:
    'One or more answers are for questions that are not part of this exam.',
  certificateExists:
    'A certificate has been issued for this attempt, so it cannot be reset.',
  resetBlocked:
    'The student already has another pending or approved admission for this course, so this attempt cannot be reset.',
} as const;

const attemptNotFound = () =>
  new ApiException('NOT_FOUND', MESSAGES.attemptNotFound);

/** The FK error when a certificate row (Restrict) still points at the attempt. */
function isForeignKeyViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003'
  );
}

/**
 * Online exam engine (PROJECT_PLAN.md §3.5): start (random questions, server deadline), autosave, submit,
 * server-side marking and lazy expiry. The server is the only clock (ExamClock). Marking happens exactly
 * once: the attempt row is locked (SELECT ... FOR UPDATE) and moved out of IN_PROGRESS by a conditional
 * update, so concurrent submits, saves and expiry serialise; later calls read the stored result.
 * Student reads are keyed by the session's student: another student's attempt is a 404.
 */
@Injectable()
export class ExamsService {
  /** Crypto RNG for drawing questions (replaceable in unit tests). */
  random: RandomInt = (max) => randomInt(max);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ExamClock,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly certificates: CertificateIssuer,
  ) {}

  private async studentIdOf(user: AuthUser): Promise<string> {
    const row = await this.prisma.student.findUnique({
      where: { userId: user.id },
      select: { id: true, regNo: true },
    });
    if (!row?.regNo)
      throw new ApiException('NOT_FOUND', 'Student profile not found.');
    return row.id;
  }

  private async ownAttempt(studentId: string, id: string): Promise<AttemptRow> {
    if (!isUuid(id)) throw attemptNotFound();
    const row = await this.prisma.examAttempt.findFirst({
      where: { id, admission: { studentId } },
      select: ATTEMPT_SELECT,
    });
    if (!row) throw attemptNotFound();
    return row;
  }

  private readAttempt(id: string): Promise<AttemptRow> {
    return this.prisma.examAttempt.findUniqueOrThrow({
      where: { id },
      select: ATTEMPT_SELECT,
    });
  }

  /** Lazy expiry: an IN_PROGRESS attempt past deadline + grace is marked now with its saved answers. */
  private async settle(row: AttemptRow): Promise<AttemptRow> {
    if (
      row.status !== 'IN_PROGRESS' ||
      !isPastGrace(row.deadlineAt, this.clock.now())
    )
      return row;
    await this.mark(row.id);
    return this.readAttempt(row.id);
  }

  /** Marks every overdue attempt of this student (before lists are built). */
  private async expireOverdueOf(studentId: string): Promise<void> {
    const rows = await this.prisma.examAttempt.findMany({
      where: { status: 'IN_PROGRESS', admission: { studentId } },
      select: { id: true, deadlineAt: true },
    });
    const now = this.clock.now();
    for (const r of rows)
      if (isPastGrace(r.deadlineAt, now)) await this.mark(r.id);
  }

  private async attemptView(row: AttemptRow): Promise<AttemptDto> {
    const questions =
      row.status === 'IN_PROGRESS'
        ? await this.prisma.attemptAnswer.findMany({
            where: { attemptId: row.id },
            orderBy: { position: 'asc' },
            select: QUESTION_VIEW_SELECT,
          })
        : [];
    return toAttemptDto(row, questions, this.clock.now());
  }

  /** Locks the attempt row for the rest of the transaction. */
  private async lock(tx: Tx, id: string) {
    const rows = await tx.$queryRaw<
      { status: string; deadline_at: Date; total: number }[]
    >`SELECT "status"::text AS "status", "deadline_at", "total" FROM "exam_attempts" WHERE "id" = ${id}::uuid FOR UPDATE`;
    return rows[0];
  }

  /** Writes answers (last one wins per question). 422 for questions that were not drawn for this attempt. */
  private async applyAnswers(
    tx: Tx,
    attemptId: string,
    answers: readonly AnswerInput[],
  ): Promise<void> {
    if (answers.length === 0) return;
    const drawn = new Set(
      (
        await tx.attemptAnswer.findMany({
          where: { attemptId },
          select: { questionId: true },
        })
      ).map((a) => a.questionId),
    );
    const latest = new Map<string, number | null>();
    for (const a of answers) {
      if (!drawn.has(a.questionId))
        throw new ApiException('VALIDATION_FAILED', MESSAGES.foreignQuestion, {
          answers: MESSAGES.foreignQuestion,
        });
      latest.set(a.questionId, a.selectedIndex);
    }
    for (const [questionId, selectedIndex] of latest)
      await tx.attemptAnswer.update({
        where: { attemptId_questionId: { attemptId, questionId } },
        data: { selectedIndex },
      });
  }

  /**
   * Marks an attempt once. Inside one transaction: lock the row; if it is no longer IN_PROGRESS, do
   * nothing (someone else marked it); apply the last answers if still within deadline + grace; grade on
   * the server; conditional update WHERE status = 'IN_PROGRESS'; on a pass move the admission
   * APPROVED → COMPLETED and create the certificate (exactly once: unique attempt_id); add the result notification. Past deadline + grace → EXPIRED, submittedAt = deadline.
   */
  private async mark(
    id: string,
    lastAnswers?: readonly AnswerInput[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, id);
      if (!locked || locked.status !== 'IN_PROGRESS') return;
      const now = this.clock.now();
      const expired = isPastGrace(locked.deadline_at, now);
      if (!expired && lastAnswers) await this.applyAnswers(tx, id, lastAnswers);

      const attempt = await tx.examAttempt.findUniqueOrThrow({
        where: { id },
        select: {
          admissionId: true,
          exam: {
            select: { passPercent: true, course: { select: { name: true } } },
          },
          admission: { select: { studentId: true, admissionNo: true } },
        },
      });
      const answers = await tx.attemptAnswer.findMany({
        where: { attemptId: id },
        select: {
          selectedIndex: true,
          question: { select: { correctIndex: true } },
        },
      });
      const total = Math.max(locked.total, answers.length);
      const result = gradeAttempt(
        countCorrect(
          answers.map((a) => ({
            selectedIndex: a.selectedIndex,
            correctIndex: a.question.correctIndex,
          })),
        ),
        total,
        attempt.exam.passPercent,
      );
      const status = expired ? 'EXPIRED' : 'SUBMITTED';
      const { count } = await tx.examAttempt.updateMany({
        where: { id, status: 'IN_PROGRESS' },
        data: {
          status,
          submittedAt: expired ? locked.deadline_at : now,
          score: result.score,
          total,
          percent: result.percent,
          grade: result.grade,
          passPercent: attempt.exam.passPercent,
        },
      });
      if (count === 0) return;
      let certificateDate: Date | undefined;
      if (result.passed) {
        await tx.admission.updateMany({
          where: { id: attempt.admissionId, status: 'APPROVED' },
          data: { status: 'COMPLETED' },
        });
        const cert = await this.certificates.issueForAttempt(tx, id);
        certificateDate = cert?.availableAt;
      }
      const course = attempt.exam.course.name;
      await this.notifications.create(
        {
          studentId: attempt.admission.studentId,
          title: result.passed
            ? `Exam passed: ${course}`
            : `Exam result: ${course}`,
          body:
            `${expired ? 'Time ran out, so your saved answers were marked. ' : ''}` +
            `You scored ${result.score}/${result.total} (${result.percent}%), grade ${result.grade}. ` +
            (result.passed
              ? `You passed (pass mark ${attempt.exam.passPercent}%). ` +
                (certificateDate
                  ? `Your certificate will be available on ${displayDate(certificateDate)} in your dashboard.`
                  : 'Your certificate will be prepared by the institute.')
              : `The pass mark is ${attempt.exam.passPercent}%. Please contact the institute about a re-test.`),
        },
        tx,
      );
    });
  }

  // ---------- student ----------

  async listExams(user: AuthUser): Promise<ExamSummaryDto[]> {
    const studentId = await this.studentIdOf(user);
    await this.expireOverdueOf(studentId);
    const admissions = await this.prisma.admission.findMany({
      where: {
        studentId,
        status: { in: ['APPROVED', 'COMPLETED'] },
        course: { exam: { isNot: null } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        admissionNo: true,
        status: true,
        course: {
          select: {
            slug: true,
            name: true,
            exam: {
              select: {
                id: true,
                isActive: true,
                durationMin: true,
                questionCount: true,
                passPercent: true,
                _count: {
                  select: { questions: { where: { isActive: true } } },
                },
              },
            },
          },
        },
        attempts: { select: ATTEMPT_SELECT, take: 1 },
      },
    });
    const out: ExamSummaryDto[] = [];
    for (const a of admissions) {
      const exam = a.course.exam;
      const attempt = a.attempts[0];
      if (!exam || (!exam.isActive && !attempt)) continue;
      const available = Math.min(exam.questionCount, exam._count.questions);
      const base = {
        examId: exam.id,
        admissionId: a.id,
        admissionNo: a.admissionNo,
        courseSlug: a.course.slug,
        courseName: a.course.name,
        durationMin: exam.durationMin,
        questionCount: attempt ? attempt.total : available,
        passPercent: attempt
          ? (attempt.passPercent ?? exam.passPercent)
          : exam.passPercent,
      };
      if (attempt && attempt.status === 'IN_PROGRESS') {
        out.push({
          ...base,
          state: 'IN_PROGRESS',
          attemptId: attempt.id,
          deadlineAt: attempt.deadlineAt.toISOString(),
        });
      } else if (attempt) {
        const result = toResultDto(attempt);
        out.push({
          ...base,
          state: 'FINISHED',
          attemptId: attempt.id,
          ...(result ? { result } : {}),
        });
      } else {
        out.push({
          ...base,
          state:
            a.status === 'APPROVED' && exam.isActive && available > 0
              ? 'AVAILABLE'
              : 'UNAVAILABLE',
        });
      }
    }
    return out;
  }

  /**
   * Start (or resume) the exam. Returns `created: true` for a new attempt (201), false when an
   * IN_PROGRESS attempt is returned again (200). One attempt per admission is enforced by the DB.
   */
  async start(
    user: AuthUser,
    examId: string,
  ): Promise<{ created: boolean; attempt: AttemptDto }> {
    if (!isUuid(examId))
      throw new ApiException('NOT_FOUND', MESSAGES.examNotFound);
    const studentId = await this.studentIdOf(user);
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: {
        id: true,
        courseId: true,
        isActive: true,
        durationMin: true,
        questionCount: true,
      },
    });
    if (!exam) throw new ApiException('NOT_FOUND', MESSAGES.examNotFound);

    const admissions = await this.prisma.admission.findMany({
      where: {
        studentId,
        courseId: exam.courseId,
        status: { in: ['APPROVED', 'COMPLETED'] },
      },
      select: { id: true, status: true },
    });
    const approved = admissions.find((a) => a.status === 'APPROVED');
    if (!approved) {
      if (admissions.length > 0)
        throw new ApiException('CONFLICT', MESSAGES.alreadyPassed);
      throw new ApiException('FORBIDDEN', MESSAGES.needApproval);
    }

    const resume = async (): Promise<{
      created: boolean;
      attempt: AttemptDto;
    } | null> => {
      const existing = await this.prisma.examAttempt.findUnique({
        where: { admissionId: approved.id },
        select: ATTEMPT_SELECT,
      });
      if (!existing) return null;
      const row = await this.settle(existing);
      if (row.status !== 'IN_PROGRESS')
        throw new ApiException('CONFLICT', MESSAGES.alreadyTaken);
      return { created: false, attempt: await this.attemptView(row) };
    };

    const resumed = await resume();
    if (resumed) return resumed;
    if (!exam.isActive) throw new ApiException('CONFLICT', MESSAGES.examClosed);
    const pool = await this.prisma.question.findMany({
      where: { examId: exam.id, isActive: true },
      select: { id: true },
    });
    if (pool.length === 0)
      throw new ApiException('CONFLICT', MESSAGES.noQuestions);
    const drawn = drawRandom(
      pool.map((q) => q.id),
      exam.questionCount,
      this.random,
    );
    const startedAt = this.clock.now();
    try {
      const row = await this.prisma.examAttempt.create({
        data: {
          admissionId: approved.id,
          examId: exam.id,
          startedAt,
          deadlineAt: deadlineFor(startedAt, exam.durationMin),
          total: drawn.length,
          answers: {
            createMany: {
              data: drawn.map((questionId, i) => ({
                questionId,
                position: i + 1,
              })),
            },
          },
        },
        select: ATTEMPT_SELECT,
      });
      return { created: true, attempt: await this.attemptView(row) };
    } catch (err) {
      // A concurrent start won the unique(admission_id) race: hand back that attempt.
      if (isUniqueViolation(err)) {
        const again = await resume();
        if (again) return again;
      }
      throw err;
    }
  }

  async getAttempt(user: AuthUser, id: string): Promise<AttemptDto> {
    const studentId = await this.studentIdOf(user);
    const row = await this.settle(await this.ownAttempt(studentId, id));
    return this.attemptView(row);
  }

  /** Autosave. 409 once finished or past deadline + grace (an overdue attempt is marked first). */
  async saveAnswers(
    user: AuthUser,
    id: string,
    input: SaveAnswersInput,
  ): Promise<SaveAnswersResultDto> {
    const studentId = await this.studentIdOf(user);
    await this.ownAttempt(studentId, id);
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, id);
      if (!locked) throw attemptNotFound();
      if (locked.status !== 'IN_PROGRESS') return 'FINISHED' as const;
      const now = this.clock.now();
      if (isPastGrace(locked.deadline_at, now)) return 'OVERDUE' as const;
      await this.applyAnswers(tx, id, input.answers);
      return now;
    });
    if (outcome === 'FINISHED')
      throw new ApiException('CONFLICT', MESSAGES.finished);
    if (outcome === 'OVERDUE') {
      await this.mark(id);
      throw new ApiException('CONFLICT', MESSAGES.timeUp);
    }
    const serverNow = this.clock.now();
    return {
      savedAt: outcome.toISOString(),
      serverNow: serverNow.toISOString(),
    };
  }

  /** Submit (idempotent): marks once, then always returns the stored result. */
  async submit(
    user: AuthUser,
    id: string,
    input: SaveAnswersInput | undefined,
  ): Promise<AttemptDto> {
    const studentId = await this.studentIdOf(user);
    const row = await this.ownAttempt(studentId, id);
    if (row.status === 'IN_PROGRESS') await this.mark(id, input?.answers);
    return this.attemptView(await this.readAttempt(id));
  }

  async listResults(user: AuthUser): Promise<ResultDto[]> {
    const studentId = await this.studentIdOf(user);
    await this.expireOverdueOf(studentId);
    const rows = await this.prisma.examAttempt.findMany({
      where: {
        admission: { studentId },
        status: { in: ['SUBMITTED', 'EXPIRED'] },
      },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      select: ATTEMPT_SELECT,
    });
    return rows.flatMap((r) => {
      const dto = toResultDto(r);
      return dto ? [dto] : [];
    });
  }

  /** AdmissionDetailDto.attempt (student and admin views); overdue attempts are marked first. */
  async summaryForAdmission(
    admissionId: string,
  ): Promise<AttemptSummaryDto | undefined> {
    const row = await this.prisma.examAttempt.findUnique({
      where: { admissionId },
      select: ATTEMPT_SELECT,
    });
    if (!row) return undefined;
    return toAttemptSummaryDto(await this.settle(row));
  }

  // ---------- admin / staff ----------

  /**
   * Deletes the attempt and its answers so the student can sit the exam again; a COMPLETED admission goes
   * back to APPROVED. 409 when a certificate exists (also if one appears concurrently: the FK is RESTRICT).
   */
  async reset(actor: AuthUser, id: string, ip?: string): Promise<void> {
    if (!isUuid(id)) throw attemptNotFound();
    try {
      await this.prisma.$transaction(async (tx) => {
        const attempt = await tx.examAttempt.findUnique({
          where: { id },
          select: {
            id: true,
            status: true,
            score: true,
            total: true,
            admissionId: true,
            certificate: { select: { id: true } },
            admission: {
              select: {
                status: true,
                admissionNo: true,
                studentId: true,
                course: { select: { name: true } },
              },
            },
          },
        });
        if (!attempt) throw attemptNotFound();
        if (attempt.certificate)
          throw new ApiException('CONFLICT', MESSAGES.certificateExists);
        const { count } = await tx.examAttempt.deleteMany({ where: { id } });
        if (count === 0) throw attemptNotFound();
        const reopened = attempt.admission.status === 'COMPLETED';
        if (reopened)
          await tx.admission.update({
            where: { id: attempt.admissionId },
            data: { status: 'APPROVED' },
          });
        await this.audit.log(
          {
            actorId: actor.id,
            action: 'attempt.reset',
            entity: 'exam_attempt',
            entityId: id,
            meta: {
              admissionId: attempt.admissionId,
              admissionNo: attempt.admission.admissionNo,
              status: attempt.status,
              ...(attempt.score !== null
                ? { marks: `${attempt.score}/${attempt.total}` }
                : {}),
              ...(reopened ? { admission: 'COMPLETED → APPROVED' } : {}),
            },
            ip: ip ?? null,
          },
          tx,
        );
        await this.notifications.create(
          {
            studentId: attempt.admission.studentId,
            title: `Exam reset: ${attempt.admission.course.name}`,
            body: `Your exam for ${attempt.admission.course.name} has been reset by the institute. You can take it again from your dashboard.`,
          },
          tx,
        );
      });
    } catch (err) {
      if (isForeignKeyViolation(err))
        throw new ApiException('CONFLICT', MESSAGES.certificateExists);
      if (isUniqueViolation(err))
        throw new ApiException('CONFLICT', MESSAGES.resetBlocked);
      throw err;
    }
  }
}
