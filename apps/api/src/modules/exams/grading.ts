import { EXAM_RULES, gradeFor } from '@vc/shared';

export interface GradeResult {
  score: number;
  total: number;
  /** 0-100, two decimals */
  percent: number;
  grade: string;
  passed: boolean;
}

/** Server-side marking: percent from score/total, grade from the shared bands, pass at EXAM_RULES.passPercent. */
export function gradeAttempt(
  score: number,
  total: number,
  passPercent: number = EXAM_RULES.passPercent,
): GradeResult {
  if (
    !Number.isInteger(score) ||
    !Number.isInteger(total) ||
    total <= 0 ||
    score < 0 ||
    score > total
  ) {
    throw new RangeError('Invalid score/total');
  }
  const percent = Math.round((score / total) * 10_000) / 100;
  const passed = percent >= passPercent;
  return {
    score,
    total,
    percent,
    grade: passed ? gradeFor(percent) : 'F',
    passed,
  };
}

/** One drawn question of an attempt with the student's choice and the key (server only). */
export interface MarkedAnswer {
  selectedIndex: number | null;
  correctIndex: number;
}

/** Number of correct answers; unanswered questions count as wrong. */
export function countCorrect(answers: readonly MarkedAnswer[]): number {
  return answers.filter(
    (a) => a.selectedIndex !== null && a.selectedIndex === a.correctIndex,
  ).length;
}

/** Uniform random integer in [0, max): crypto.randomInt in production, injectable in tests. */
export type RandomInt = (max: number) => number;

/**
 * Picks `count` distinct items in random order (partial Fisher–Yates with the given RNG).
 * Returns fewer when fewer exist; never mutates the input.
 */
export function drawRandom<T>(
  items: readonly T[],
  count: number,
  randomInt: RandomInt,
): T[] {
  const pool = [...items];
  const n = Math.max(0, Math.min(count, pool.length));
  for (let i = 0; i < n; i++) {
    const j = i + randomInt(pool.length - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, n);
}

/** Deadline of an attempt started at `startedAt`. */
export const deadlineFor = (startedAt: Date, durationMin: number): Date =>
  new Date(startedAt.getTime() + durationMin * 60_000);

/** True once answers are no longer accepted: after the deadline plus the network grace. */
export const isPastGrace = (
  deadlineAt: Date,
  now: Date,
  graceSeconds: number = EXAM_RULES.graceSeconds,
): boolean => now.getTime() > deadlineAt.getTime() + graceSeconds * 1000;
