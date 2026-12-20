import type {
  AttemptDto,
  AttemptStatus,
  AttemptSummaryDto,
  ExamQuestionDto,
  ResultDto,
} from '@vc/shared';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Prisma selects and DTO mappers for the exam engine.
 * Nothing here selects or copies `correctIndex`: the answer key never leaves the server.
 */

export const ATTEMPT_SELECT = {
  id: true,
  admissionId: true,
  examId: true,
  startedAt: true,
  deadlineAt: true,
  submittedAt: true,
  score: true,
  total: true,
  percent: true,
  grade: true,
  passPercent: true,
  status: true,
  exam: {
    select: {
      passPercent: true,
      course: { select: { slug: true, name: true } },
    },
  },
} as const satisfies Prisma.ExamAttemptSelect;

export type AttemptRow = Prisma.ExamAttemptGetPayload<{
  select: typeof ATTEMPT_SELECT;
}>;

/** The drawn questions of an attempt, in order, WITHOUT the answer key. */
export const QUESTION_VIEW_SELECT = {
  position: true,
  selectedIndex: true,
  question: {
    select: { id: true, text: true, textHi: true, options: true },
  },
} as const satisfies Prisma.AttemptAnswerSelect;

export type QuestionViewRow = Prisma.AttemptAnswerGetPayload<{
  select: typeof QUESTION_VIEW_SELECT;
}>;

export const isFinished = (status: AttemptStatus): boolean =>
  status === 'SUBMITTED' || status === 'EXPIRED';

/** options jsonb → string[] (defensive: anything malformed becomes an empty list). */
export function parseOptions(value: Prisma.JsonValue): string[] {
  return Array.isArray(value)
    ? value.map((o) => (typeof o === 'string' ? o : JSON.stringify(o)))
    : [];
}

export function toQuestionDto(row: QuestionViewRow): ExamQuestionDto {
  return {
    id: row.question.id,
    position: row.position,
    text: row.question.text,
    ...(row.question.textHi ? { textHi: row.question.textHi } : {}),
    options: parseOptions(row.question.options),
    selectedIndex: row.selectedIndex,
  };
}

/** Pass mark the attempt was judged by (stored at marking; the exam's current one before that). */
export const passPercentOf = (row: AttemptRow): number =>
  row.passPercent ?? row.exam.passPercent;

const percentOf = (row: AttemptRow): number => Number(row.percent ?? 0);

/** Result of a finished attempt (undefined while IN_PROGRESS). */
export function toResultDto(row: AttemptRow): ResultDto | undefined {
  if (!isFinished(row.status) || row.score === null) return undefined;
  const percent = percentOf(row);
  const passPercent = passPercentOf(row);
  return {
    attemptId: row.id,
    courseSlug: row.exam.course.slug,
    courseName: row.exam.course.name,
    score: row.score,
    total: row.total,
    percent,
    grade: row.grade ?? 'F',
    passed: percent >= passPercent,
    passPercent,
    status: row.status,
    submittedAt: (row.submittedAt ?? row.deadlineAt).toISOString(),
  };
}

/** Minutes the attempt was given (from its own start and deadline, not today's exam setting). */
export const durationMinOf = (row: AttemptRow): number =>
  Math.round((row.deadlineAt.getTime() - row.startedAt.getTime()) / 60_000);

export function toAttemptDto(
  row: AttemptRow,
  questions: QuestionViewRow[],
  now: Date,
): AttemptDto {
  const result = toResultDto(row);
  return {
    id: row.id,
    examId: row.examId,
    courseName: row.exam.course.name,
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    deadlineAt: row.deadlineAt.toISOString(),
    serverNow: now.toISOString(),
    durationMin: durationMinOf(row),
    questions: row.status === 'IN_PROGRESS' ? questions.map(toQuestionDto) : [],
    ...(result ? { result } : {}),
  };
}

export function toAttemptSummaryDto(row: AttemptRow): AttemptSummaryDto {
  const result = toResultDto(row);
  return {
    id: row.id,
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    deadlineAt: row.deadlineAt.toISOString(),
    total: row.total,
    ...(result
      ? {
          score: result.score,
          percent: result.percent,
          grade: result.grade,
          passed: result.passed,
          submittedAt: result.submittedAt,
        }
      : {}),
  };
}
