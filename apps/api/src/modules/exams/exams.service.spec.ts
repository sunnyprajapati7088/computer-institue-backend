import { EXAM_RULES } from '@vc/shared';
import type { AuthUser } from '../../common/auth-user.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { CertificateIssuer } from '../certificates/certificate-issuer.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { ExamClock } from './exam-clock.js';
import { ExamsService } from './exams.service.js';

const ATTEMPT_ID = '0190f5c2-7a3b-7c11-8d2e-123456789abc';
const student: AuthUser = {
  id: 'u1',
  email: 's@example.test',
  role: 'STUDENT',
  sessionId: 's1',
};
const STARTED = new Date('2026-12-18T10:00:00.000Z');
const DEADLINE = new Date('2026-12-18T10:15:00.000Z');

/** A small stateful stand-in for Prisma holding one attempt of 5 questions (correct answer = index 1). */
function setup(
  opts: { selected?: (number | null)[]; passPercent?: number } = {},
) {
  const selected = opts.selected ?? [1, 1, 0, null, 1];
  const state = {
    attempt: {
      id: ATTEMPT_ID,
      admissionId: 'adm1',
      examId: 'ex1',
      startedAt: STARTED,
      deadlineAt: DEADLINE,
      submittedAt: null as Date | null,
      score: null as number | null,
      total: 5,
      percent: null as number | null,
      grade: null as string | null,
      passPercent: null as number | null,
      status: 'IN_PROGRESS' as string,
    },
    admissionStatus: 'APPROVED',
    answers: selected.map((s, i) => ({
      questionId: `q${i}`,
      position: i + 1,
      selectedIndex: s,
      correctIndex: 1,
    })),
    markUpdates: 0,
  };
  const examPass = opts.passPercent ?? 40;
  const row = () => ({
    ...state.attempt,
    exam: {
      passPercent: examPass,
      course: { slug: 'dca', name: 'DCA' },
    },
    admission: { studentId: 'st1', admissionNo: 'VCS/ADM/2026/0001' },
  });
  const db = {
    student: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: 'st1', regNo: 'VCS26-000001' }),
    },
    examAttempt: {
      findFirst: vi.fn(async () => row()),
      findUnique: vi.fn(async () => row()),
      findUniqueOrThrow: vi.fn(async () => row()),
      updateMany: vi.fn(
        async (args: {
          where: { status: string };
          data: Record<string, unknown>;
        }) => {
          if (state.attempt.status !== args.where.status) return { count: 0 };
          Object.assign(state.attempt, args.data);
          state.markUpdates++;
          return { count: 1 };
        },
      ),
    },
    attemptAnswer: {
      findMany: vi.fn(async () =>
        state.answers.map((a) => ({
          questionId: a.questionId,
          position: a.position,
          selectedIndex: a.selectedIndex,
          question: {
            id: a.questionId,
            text: `Question ${a.position}`,
            textHi: null,
            options: ['A', 'B', 'C', 'D'],
            correctIndex: a.correctIndex,
          },
        })),
      ),
      update: vi.fn(
        async (args: {
          where: { attemptId_questionId: { questionId: string } };
          data: { selectedIndex: number | null };
        }) => {
          const a = state.answers.find(
            (x) => x.questionId === args.where.attemptId_questionId.questionId,
          )!;
          a.selectedIndex = args.data.selectedIndex;
        },
      ),
    },
    admission: {
      updateMany: vi.fn(async () => {
        if (state.admissionStatus !== 'APPROVED') return { count: 0 };
        state.admissionStatus = 'COMPLETED';
        return { count: 1 };
      }),
    },
    $queryRaw: vi.fn(async () => [
      {
        status: state.attempt.status,
        deadline_at: state.attempt.deadlineAt,
        total: state.attempt.total,
      },
    ]),
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) =>
    fn(db),
  );
  let now = new Date('2026-12-18T10:05:00.000Z');
  const clock = { now: () => now } as ExamClock;
  const notifications = { create: vi.fn().mockResolvedValue(undefined) };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const issuer = {
    issueForAttempt: vi.fn(async () => ({
      id: 'cert1',
      certNo: 'VCS-2026-7K3QX9',
      availableAt: new Date('2026-12-25T10:05:00.000Z'),
    })),
  };
  const service = new ExamsService(
    db as unknown as PrismaService,
    clock,
    audit as unknown as AuditService,
    notifications as unknown as NotificationsService,
    issuer as unknown as CertificateIssuer,
  );
  return {
    service,
    db,
    state,
    notifications,
    issuer,
    setNow: (d: Date) => {
      now = d;
    },
  };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof ApiException
      ? (e.getResponse() as { error: { code: string } }).error.code
      : String(e);
  }
};

describe('ExamsService marking', () => {
  it('submit marks on the server: 3/5 = 60% B, passed, admission COMPLETED, notification', async () => {
    const { service, state, notifications, issuer, db } = setup();
    const dto = await service.submit(student, ATTEMPT_ID, undefined);
    expect(dto.status).toBe('SUBMITTED');
    expect(dto.questions).toEqual([]);
    expect(dto.result).toMatchObject({
      score: 3,
      total: 5,
      percent: 60,
      grade: 'B',
      passed: true,
      passPercent: 40,
      status: 'SUBMITTED',
      submittedAt: '2026-12-18T10:05:00.000Z',
    });
    expect(state.admissionStatus).toBe('COMPLETED');
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(dto)).not.toContain('correctIndex');
    // The certificate is created in the marking transaction; the notification names its date (IST).
    expect(issuer.issueForAttempt).toHaveBeenCalledTimes(1);
    expect(issuer.issueForAttempt).toHaveBeenCalledWith(db, ATTEMPT_ID);
    expect(
      (notifications.create.mock.calls[0]![0] as { body: string }).body,
    ).toContain('Your certificate will be available on 25 December 2026');
  });

  it('is idempotent: a second submit returns the stored result and never marks again', async () => {
    const { service, state, db, notifications } = setup();
    const first = await service.submit(student, ATTEMPT_ID, undefined);
    const second = await service.submit(student, ATTEMPT_ID, {
      answers: [{ questionId: 'q3', selectedIndex: 1 }],
    });
    expect(second.result).toEqual(first.result);
    expect(state.markUpdates).toBe(1);
    expect(db.attemptAnswer.update).not.toHaveBeenCalled();
    expect(notifications.create).toHaveBeenCalledTimes(1);
  });

  it('a mark that finds the attempt already finished (lost race) changes nothing', async () => {
    const { service, state, db } = setup();
    db.examAttempt.findFirst.mockImplementationOnce(async () => ({
      ...(await db.examAttempt.findUnique()),
      status: 'IN_PROGRESS',
    }));
    state.attempt.status = 'SUBMITTED';
    state.attempt.score = 5;
    state.attempt.percent = 100;
    state.attempt.grade = 'A+';
    state.attempt.submittedAt = new Date('2026-12-18T10:04:00.000Z');
    const dto = await service.submit(student, ATTEMPT_ID, undefined);
    expect(dto.result?.score).toBe(5);
    expect(db.examAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('applies the last answers given with submit before marking', async () => {
    const { service } = setup();
    const dto = await service.submit(student, ATTEMPT_ID, {
      answers: [
        { questionId: 'q2', selectedIndex: 1 },
        { questionId: 'q3', selectedIndex: 1 },
      ],
    });
    expect(dto.result?.score).toBe(5);
    expect(dto.result?.grade).toBe('A+');
  });

  it('a failed attempt leaves the admission APPROVED (grade F)', async () => {
    const { service, state, issuer } = setup({
      selected: [1, 0, 0, null, null],
    });
    const dto = await service.submit(student, ATTEMPT_ID, undefined);
    expect(issuer.issueForAttempt).not.toHaveBeenCalled();
    expect(dto.result).toMatchObject({
      score: 1,
      percent: 20,
      grade: 'F',
      passed: false,
    });
    expect(state.admissionStatus).toBe('APPROVED');
  });

  it('uses and stores the exam pass mark', async () => {
    const { service, state } = setup({ passPercent: 70 });
    const dto = await service.submit(student, ATTEMPT_ID, undefined);
    expect(dto.result).toMatchObject({
      percent: 60,
      passed: false,
      passPercent: 70,
      grade: 'F',
    });
    expect(state.attempt.passPercent).toBe(70);
  });
});

describe('ExamsService lazy expiry and deadlines', () => {
  const afterGrace = () =>
    new Date(DEADLINE.getTime() + (EXAM_RULES.graceSeconds + 1) * 1000);

  it('reading an overdue attempt marks it EXPIRED with its saved answers; submittedAt = deadline', async () => {
    const { service, setNow } = setup();
    setNow(afterGrace());
    const dto = await service.getAttempt(student, ATTEMPT_ID);
    expect(dto.status).toBe('EXPIRED');
    expect(dto.result).toMatchObject({
      score: 3,
      status: 'EXPIRED',
      submittedAt: DEADLINE.toISOString(),
    });
  });

  it('an attempt within the deadline is returned with questions and no answer key', async () => {
    const { service } = setup();
    const dto = await service.getAttempt(student, ATTEMPT_ID);
    expect(dto.status).toBe('IN_PROGRESS');
    expect(dto.questions).toHaveLength(5);
    expect(dto.questions[0]).toEqual({
      id: 'q0',
      position: 1,
      text: 'Question 1',
      options: ['A', 'B', 'C', 'D'],
      selectedIndex: 1,
    });
    expect(dto.durationMin).toBe(15);
    expect(JSON.stringify(dto)).not.toContain('correctIndex');
  });

  it('submit after deadline + grace ignores the late answers and marks EXPIRED', async () => {
    const { service, setNow, db } = setup();
    setNow(afterGrace());
    const dto = await service.submit(student, ATTEMPT_ID, {
      answers: [{ questionId: 'q2', selectedIndex: 1 }],
    });
    expect(dto.result).toMatchObject({ score: 3, status: 'EXPIRED' });
    expect(db.attemptAnswer.update).not.toHaveBeenCalled();
  });

  it('submit inside the grace window is accepted as SUBMITTED', async () => {
    const { service, setNow } = setup();
    setNow(new Date(DEADLINE.getTime() + 5_000));
    const dto = await service.submit(student, ATTEMPT_ID, undefined);
    expect(dto.result?.status).toBe('SUBMITTED');
  });

  it('save: 200 before the deadline, 409 after deadline + grace (and the attempt is marked)', async () => {
    const { service, setNow, state } = setup();
    const ok = await service.saveAnswers(student, ATTEMPT_ID, {
      answers: [{ questionId: 'q3', selectedIndex: 2 }],
    });
    expect(ok.savedAt).toBe('2026-12-18T10:05:00.000Z');
    expect(state.answers[3]!.selectedIndex).toBe(2);
    setNow(afterGrace());
    expect(
      await codeOf(
        service.saveAnswers(student, ATTEMPT_ID, {
          answers: [{ questionId: 'q3', selectedIndex: 1 }],
        }),
      ),
    ).toBe('CONFLICT');
    expect(state.attempt.status).toBe('EXPIRED');
    expect(state.answers[3]!.selectedIndex).toBe(2);
  });

  it('save: a question that is not part of the attempt is 422', async () => {
    const { service } = setup();
    expect(
      await codeOf(
        service.saveAnswers(student, ATTEMPT_ID, {
          answers: [{ questionId: 'other', selectedIndex: 0 }],
        }),
      ),
    ).toBe('VALIDATION_FAILED');
  });

  it('non-UUID ids are 404 without a query', async () => {
    const { service, db } = setup();
    expect(await codeOf(service.getAttempt(student, 'abc'))).toBe('NOT_FOUND');
    expect(db.examAttempt.findFirst).not.toHaveBeenCalled();
  });
});
