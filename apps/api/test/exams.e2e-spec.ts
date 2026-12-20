import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AdmissionDetailDto,
  ApiError,
  AttemptDto,
  DashboardDto,
  ExamSummaryDto,
  MeDto,
  ResultDto,
} from '@vc/shared';
import { EXAM_RULES } from '@vc/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Phase 4 exams & results against the LOCAL database. Each run makes its own course, exam and question
 * bank (correct answer always index 2) so marks are predictable, plus its own students and admissions.
 * Time: an attempt is made overdue by moving its deadline_at into the past in the database (the server
 * compares it with its own clock), which is exactly what happens 15 minutes after a real start.
 */
const RUN = `e2eexm${Date.now().toString(36)}`;
const P = '/api/v1';
const IP_PREFIX = `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
let ipSeq = 0;
const nextIp = () => `${IP_PREFIX}::${(++ipSeq).toString(16)}`;
const PASSWORD = 'Secret123';
const MISSING_ID = '00000000-0000-7000-8000-000000000000';
const CORRECT = 2;
const QUESTION_COUNT = 5;

const tokenOf = (res: request.Response): string => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith('vc_session='));
  if (!c) throw new Error('no session cookie');
  return c.split(';')[0]!.slice('vc_session='.length);
};

interface Account {
  token: string;
  userId: string;
  studentId?: string;
}

describe('Phase 4 exams & results (e2e, local Postgres)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let csrf: string;
  let courseId: string;
  let examId: string;
  let emptyCourseId: string;
  let emptyExamId: string;
  let staff: Account;
  let seq = 0;
  /** Every response body seen in this file; none may contain the answer key. */
  const bodies: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({
      bodyParser: false,
      logger: ['error'],
    });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    http = request(app.getHttpServer());
    csrf = (await http.get(`${P}/auth/csrf`).expect(200)).body
      .csrfToken as string;

    const course = await prisma.course.create({
      data: {
        slug: `${RUN}-course`,
        name: `Exam Test Course ${RUN}`,
        nameHi: 'परीक्षा कोर्स',
        category: 'BASIC',
        durationMonths: 1,
        fee: 100,
        description: 'e2e',
        exam: {
          create: {
            durationMin: EXAM_RULES.durationMinutes,
            questionCount: QUESTION_COUNT,
            passPercent: 40,
          },
        },
      },
      select: { id: true, exam: { select: { id: true } } },
    });
    courseId = course.id;
    examId = course.exam!.id;
    await prisma.question.createMany({
      data: Array.from({ length: 8 }, (_, i) => ({
        examId,
        text: `${RUN} question ${i + 1}`,
        textHi: i === 0 ? 'प्रश्न एक' : null,
        options: ['w', 'x', 'right', 'z'],
        correctIndex: CORRECT,
        isActive: i < 7, // one inactive question is never drawn
      })),
    });
    const empty = await prisma.course.create({
      data: {
        slug: `${RUN}-empty`,
        name: 'Course without questions',
        nameHi: 'खाली',
        category: 'BASIC',
        durationMonths: 1,
        fee: 100,
        description: 'e2e',
        exam: { create: {} },
      },
      select: { id: true, exam: { select: { id: true } } },
    });
    emptyCourseId = empty.id;
    emptyExamId = empty.exam!.id;
    staff = await account('staff', 'STAFF');
  });

  afterAll(async () => {
    const mine = { student: { user: { email: { startsWith: RUN } } } };
    const admissionIds = (
      await prisma.admission.findMany({ where: mine, select: { id: true } })
    ).map((a) => a.id);
    const attemptIds = (
      await prisma.examAttempt.findMany({
        where: { admissionId: { in: admissionIds } },
        select: { id: true },
      })
    ).map((a) => a.id);
    await prisma.certificate.deleteMany({
      where: { attemptId: { in: attemptIds } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: [...attemptIds, ...admissionIds] } },
    });
    await prisma.examAttempt.deleteMany({
      where: { id: { in: attemptIds } },
    });
    await prisma.admission.deleteMany({ where: mine });
    await prisma.course.deleteMany({
      where: { id: { in: [courseId, emptyCourseId] } },
    });
    const users = await prisma.user.findMany({
      where: { email: { startsWith: RUN } },
      select: { id: true },
    });
    await prisma.rateLimit.deleteMany({
      where: {
        OR: [
          { key: { contains: IP_PREFIX } },
          ...users.map((u) => ({ key: { endsWith: `:user:${u.id}` } })),
        ],
      },
    });
    await prisma.auditLog.deleteMany({
      where: { actorId: { in: users.map((u) => u.id) } },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await app.close();
  });

  afterAll(() => {
    expect(bodies.length).toBeGreaterThan(30);
    for (const b of bodies) {
      expect(b).not.toContain('correctIndex');
      expect(b).not.toMatch(/"correct/i);
    }
  });

  const record = (res: request.Response) => {
    bodies.push(res.text ?? JSON.stringify(res.body));
    return res;
  };
  const cookie = (session?: string) =>
    [`vc_csrf=${csrf}`, ...(session ? [`vc_session=${session}`] : [])].join(
      '; ',
    );
  const post = (path: string, session?: string, withCsrf = true) => {
    const req = http
      .post(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', cookie(session));
    return withCsrf ? req.set('x-csrf-token', csrf) : req;
  };
  const put = (path: string, session: string) =>
    http
      .put(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', cookie(session))
      .set('x-csrf-token', csrf);
  const get = (path: string, session?: string) =>
    http
      .get(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', session ? `vc_session=${session}` : '');

  const expectError = (
    res: request.Response,
    code: ApiError['error']['code'],
  ) => {
    const body = res.body as ApiError;
    expect(body.error.code).toBe(code);
    expect(body.error.message.length).toBeGreaterThan(5);
  };

  /** Verified account created directly, then a real login (registration itself is covered in Phase 2). */
  async function account(
    tag: string,
    role: 'STUDENT' | 'STAFF' | 'ADMIN' = 'STUDENT',
  ): Promise<Account> {
    const email = `${RUN}-${tag}@example.test`;
    const user = await prisma.user.create({
      data: {
        email,
        role,
        passwordHash: await hashPassword(PASSWORD),
        emailVerifiedAt: new Date(),
      },
    });
    let studentId: string | undefined;
    if (role === 'STUDENT') {
      const student = await prisma.student.create({
        data: {
          userId: user.id,
          regNo: `T${Date.now().toString(36).slice(-6)}${++seq}`.slice(0, 16),
          fullName: `Exam ${tag}`,
          fatherName: 'Father',
          dob: new Date('2004-05-06'),
          gender: 'MALE',
          mobile: '9876543210',
          address: 'Seohara',
          district: 'Bijnor',
          state: 'Uttar Pradesh',
          pincode: '246746',
          aadhaarEnc: 'not-used-in-this-test',
          aadhaarLast4: '1234',
          aadhaarConsentAt: new Date(),
        },
      });
      studentId = student.id;
    }
    const res = await post('/auth/login')
      .send({ userId: email, password: PASSWORD })
      .expect(200);
    expect((res.body as MeDto).role).toBe(role);
    return { token: tokenOf(res), userId: user.id, studentId };
  }

  async function admit(
    s: Account,
    status: 'PENDING' | 'APPROVED' | 'COMPLETED' = 'APPROVED',
    course = courseId,
  ): Promise<string> {
    const a = await prisma.admission.create({
      data: {
        admissionNo: `T/${RUN.slice(-8)}/${++seq}`,
        studentId: s.studentId!,
        courseId: course,
        qualification: '12th',
        status,
      },
    });
    return a.id;
  }

  async function approvedStudent(tag: string) {
    const s = await account(tag);
    const admissionId = await admit(s);
    return { ...s, admissionId };
  }

  const start = (s: Account, exam = examId) =>
    post(`/me/exams/${exam}/attempts`, s.token).then(record);
  const attemptOf = (res: request.Response) => res.body as AttemptDto;
  const answerAll = (a: AttemptDto, right: number) =>
    a.questions.map((q, i) => ({
      questionId: q.id,
      selectedIndex: i < right ? CORRECT : 0,
    }));
  const overdue = (attemptId: string, deadlineAt: Date) =>
    prisma.examAttempt.update({
      where: { id: attemptId },
      data: { deadlineAt },
    });

  describe('start', () => {
    it('403 without an APPROVED admission (none, or only PENDING); CSRF required', async () => {
      const s = await account('noadm');
      expectError(record(await start(s).then((r) => r)), 'FORBIDDEN');
      await admit(s, 'PENDING');
      const res = await start(s);
      expect(res.status).toBe(403);
      expectError(res, 'FORBIDDEN');
      const list = record(await get('/me/exams', s.token).expect(200));
      expect(list.body).toEqual([]);
      const noCsrf = await post(`/me/exams/${examId}/attempts`, s.token, false);
      expect(noCsrf.status).toBe(403);
      expectError(noCsrf, 'CSRF_FAILED');
    });

    it('404 for an unknown or malformed exam id; 401 without a session; 403 for staff', async () => {
      const s = await approvedStudent('ids');
      expectError(
        await post(`/me/exams/${MISSING_ID}/attempts`, s.token).expect(404),
        'NOT_FOUND',
      );
      await post('/me/exams/not-a-uuid/attempts', s.token).expect(404);
      await get('/me/exams').expect(401);
      await get('/me/exams', staff.token).expect(403);
    });

    it('201 with random active questions and no answer key, then 200 with the same attempt (refresh-safe)', async () => {
      const s = await approvedStudent('start');
      const list = record(await get('/me/exams', s.token).expect(200));
      const summary = (list.body as ExamSummaryDto[])[0]!;
      expect(summary).toMatchObject({
        examId,
        admissionId: s.admissionId,
        state: 'AVAILABLE',
        questionCount: QUESTION_COUNT,
        durationMin: 15,
        passPercent: 40,
      });

      const before = Date.now();
      const first = await start(s);
      expect(first.status).toBe(201);
      const a = attemptOf(first);
      expect(a.status).toBe('IN_PROGRESS');
      expect(a.questions).toHaveLength(QUESTION_COUNT);
      expect(a.questions.map((q) => q.position)).toEqual([1, 2, 3, 4, 5]);
      expect(new Set(a.questions.map((q) => q.id)).size).toBe(QUESTION_COUNT);
      for (const q of a.questions) {
        expect(Object.keys(q).sort()).toEqual(
          q.textHi === undefined
            ? ['id', 'options', 'position', 'selectedIndex', 'text']
            : ['id', 'options', 'position', 'selectedIndex', 'text', 'textHi'],
        );
        expect(q.selectedIndex).toBeNull();
        expect(q.options).toEqual(['w', 'x', 'right', 'z']);
        expect(q.text).not.toBe(`${RUN} question 8`); // the inactive one
      }
      expect(a.result).toBeUndefined();
      const deadline = new Date(a.deadlineAt).getTime();
      const started = new Date(a.startedAt).getTime();
      expect(deadline - started).toBe(15 * 60_000);
      expect(started).toBeGreaterThanOrEqual(before - 2000);
      expect(
        Math.abs(new Date(a.serverNow).getTime() - Date.now()),
      ).toBeLessThan(5000);

      const again = await start(s);
      expect(again.status).toBe(200);
      expect(attemptOf(again).id).toBe(a.id);
      expect(attemptOf(again).questions.map((q) => q.id)).toEqual(
        a.questions.map((q) => q.id),
      );
      const listed = record(await get('/me/exams', s.token).expect(200));
      expect((listed.body as ExamSummaryDto[])[0]).toMatchObject({
        state: 'IN_PROGRESS',
        attemptId: a.id,
        deadlineAt: a.deadlineAt,
      });
      expect(
        await prisma.examAttempt.count({
          where: { admissionId: s.admissionId },
        }),
      ).toBe(1);
    });

    it('concurrent starts create exactly one attempt (DB unique admission_id)', async () => {
      const s = await approvedStudent('race-start');
      const results = await Promise.all(
        Array.from({ length: 4 }, () => start(s)),
      );
      const statuses = results.map((r) => r.status).sort((x, y) => x - y);
      expect(statuses.filter((x) => x === 201)).toHaveLength(1);
      expect(statuses.filter((x) => x === 200)).toHaveLength(3);
      expect(new Set(results.map((r) => attemptOf(r).id)).size).toBe(1);
      expect(
        await prisma.examAttempt.count({
          where: { admissionId: s.admissionId },
        }),
      ).toBe(1);
    });

    it('409 when the exam has no questions or is inactive', async () => {
      const s = await account('empty');
      await admit(s, 'APPROVED', emptyCourseId);
      const list = record(await get('/me/exams', s.token).expect(200));
      expect((list.body as ExamSummaryDto[])[0]).toMatchObject({
        examId: emptyExamId,
        state: 'UNAVAILABLE',
        questionCount: 0,
      });
      expectError(await start(s, emptyExamId).then((r) => r), 'CONFLICT');

      const t = await approvedStudent('inactive');
      await prisma.exam.update({
        where: { id: examId },
        data: { isActive: false },
      });
      try {
        const res = await start(t);
        expect(res.status).toBe(409);
        const hidden = record(await get('/me/exams', t.token).expect(200));
        expect(hidden.body).toEqual([]);
      } finally {
        await prisma.exam.update({
          where: { id: examId },
          data: { isActive: true },
        });
      }
    });
  });

  describe('answers, submit and results', () => {
    it("another student's attempt is 404 for read, save and submit (IDOR)", async () => {
      const owner = await approvedStudent('owner');
      const other = await approvedStudent('other');
      const a = attemptOf(await start(owner));
      expectError(
        record(await get(`/me/attempts/${a.id}`, other.token).expect(404)),
        'NOT_FOUND',
      );
      await put(`/me/attempts/${a.id}/answers`, other.token)
        .send({ answers: [] })
        .expect(404);
      await post(`/me/attempts/${a.id}/submit`, other.token)
        .send({})
        .expect(404);
      await get(`/me/attempts/${MISSING_ID}`, owner.token).expect(404);
      const still = await prisma.examAttempt.findUniqueOrThrow({
        where: { id: a.id },
      });
      expect(still.status).toBe('IN_PROGRESS');
    });

    it('autosave: 200 {savedAt, serverNow}; partial; null clears; foreign question 422; bad body 422', async () => {
      const s = await approvedStudent('save');
      const a = attemptOf(await start(s));
      const [q1, q2] = a.questions;
      const saved = record(
        await put(`/me/attempts/${a.id}/answers`, s.token)
          .send({
            answers: [
              { questionId: q1!.id, selectedIndex: 3 },
              { questionId: q2!.id, selectedIndex: 1 },
            ],
          })
          .expect(200),
      );
      expect(Object.keys(saved.body as object).sort()).toEqual([
        'savedAt',
        'serverNow',
      ]);
      await put(`/me/attempts/${a.id}/answers`, s.token)
        .send({ answers: [{ questionId: q2!.id, selectedIndex: null }] })
        .expect(200);
      const view = attemptOf(
        record(await get(`/me/attempts/${a.id}`, s.token).expect(200)),
      );
      expect(view.questions[0]!.selectedIndex).toBe(3);
      expect(view.questions[1]!.selectedIndex).toBeNull();

      const otherQuestion = await prisma.question.findFirstOrThrow({
        where: { examId, id: { notIn: a.questions.map((q) => q.id) } },
        select: { id: true },
      });
      const foreign = record(
        await put(`/me/attempts/${a.id}/answers`, s.token)
          .send({
            answers: [{ questionId: otherQuestion.id, selectedIndex: 0 }],
          })
          .expect(422),
      );
      expectError(foreign, 'VALIDATION_FAILED');
      await put(`/me/attempts/${a.id}/answers`, s.token)
        .send({ answers: [{ questionId: q1!.id, selectedIndex: 4 }] })
        .expect(422);
      await put(`/me/attempts/${a.id}/answers`, s.token).send({}).expect(422);
    });

    it('submit marks once (idempotent); later saves and starts are 409; pass → admission COMPLETED + dashboard', async () => {
      const s = await approvedStudent('pass');
      const a = attemptOf(await start(s));
      // 3 of 5 right = 60% → B, passed (pass mark 40%)
      const res = record(
        await post(`/me/attempts/${a.id}/submit`, s.token)
          .send({ answers: answerAll(a, 3) })
          .expect(200),
      );
      const done = attemptOf(res);
      expect(done.status).toBe('SUBMITTED');
      expect(done.questions).toEqual([]);
      expect(done.result).toMatchObject({
        attemptId: a.id,
        courseSlug: `${RUN}-course`,
        score: 3,
        total: 5,
        percent: 60,
        grade: 'B',
        passed: true,
        passPercent: 40,
        status: 'SUBMITTED',
      });

      const again = record(
        await post(`/me/attempts/${a.id}/submit`, s.token)
          .send({ answers: answerAll(a, 5) })
          .expect(200),
      );
      expect(attemptOf(again).result).toEqual(done.result);
      const late = record(
        await put(`/me/attempts/${a.id}/answers`, s.token)
          .send({ answers: answerAll(a, 5) })
          .expect(409),
      );
      expectError(late, 'CONFLICT');
      // admission is COMPLETED now → "already passed"
      expectError(await start(s).then((r) => r), 'CONFLICT');

      const adm = await prisma.admission.findUniqueOrThrow({
        where: { id: s.admissionId },
      });
      expect(adm.status).toBe('COMPLETED');
      const dash = (
        record(await get('/me/dashboard', s.token).expect(200))
          .body as DashboardDto
      ).counts;
      expect(dash).toMatchObject({
        totalCourses: 1,
        activeCourses: 0,
        completedCourses: 1,
      });
      const notes = await prisma.notification.findMany({
        where: { studentId: s.studentId },
      });
      expect(notes).toHaveLength(1);
      expect(notes[0]!.body).toContain('3/5');

      const list = record(await get('/me/exams', s.token).expect(200));
      expect((list.body as ExamSummaryDto[])[0]).toMatchObject({
        state: 'FINISHED',
        attemptId: a.id,
        result: done.result,
      });
      const detail = record(
        await get(`/me/admissions/${s.admissionId}`, s.token).expect(200),
      ).body as AdmissionDetailDto;
      expect(detail.attempt).toMatchObject({
        id: a.id,
        status: 'SUBMITTED',
        score: 3,
        total: 5,
        percent: 60,
        grade: 'B',
        passed: true,
      });
      const adminDetail = record(
        await get(`/admin/admissions/${s.admissionId}`, staff.token).expect(
          200,
        ),
      ).body as AdmissionDetailDto;
      expect(adminDetail.attempt?.id).toBe(a.id);
    });

    it('a fail leaves the admission APPROVED; start is then 409 (one attempt)', async () => {
      const s = await approvedStudent('fail');
      const a = attemptOf(await start(s));
      const done = attemptOf(
        record(
          await post(`/me/attempts/${a.id}/submit`, s.token)
            .send({ answers: answerAll(a, 1) })
            .expect(200),
        ),
      );
      expect(done.result).toMatchObject({
        score: 1,
        percent: 20,
        grade: 'F',
        passed: false,
      });
      const adm = await prisma.admission.findUniqueOrThrow({
        where: { id: s.admissionId },
      });
      expect(adm.status).toBe('APPROVED');
      const res = await start(s);
      expect(res.status).toBe(409);
      expect((res.body as ApiError).error.message).toMatch(/already taken/i);
    });

    it('concurrent submits mark exactly once and all return the same result', async () => {
      const s = await approvedStudent('race-submit');
      const a = attemptOf(await start(s));
      const results = await Promise.all(
        Array.from({ length: 4 }, (_, i) =>
          post(`/me/attempts/${a.id}/submit`, s.token)
            .send({ answers: answerAll(a, i + 1) })
            .then(record),
        ),
      );
      for (const r of results) expect(r.status).toBe(200);
      const first = attemptOf(results[0]!).result;
      for (const r of results) expect(attemptOf(r).result).toEqual(first);
      expect(
        await prisma.notification.count({ where: { studentId: s.studentId } }),
      ).toBe(1);
    });

    it('save after the deadline (+ grace) is 409 and the attempt is marked EXPIRED with its saved answers', async () => {
      const s = await approvedStudent('late');
      const a = attemptOf(await start(s));
      await put(`/me/attempts/${a.id}/answers`, s.token)
        .send({ answers: answerAll(a, 2) })
        .expect(200);
      // Within the grace window a save is still accepted.
      await overdue(a.id, new Date(Date.now() - 2_000));
      await put(`/me/attempts/${a.id}/answers`, s.token)
        .send({ answers: answerAll(a, 2) })
        .expect(200);
      const deadline = new Date(
        Date.now() - (EXAM_RULES.graceSeconds + 30) * 1000,
      );
      await overdue(a.id, deadline);
      const res = record(
        await put(`/me/attempts/${a.id}/answers`, s.token)
          .send({ answers: answerAll(a, 5) })
          .expect(409),
      );
      expectError(res, 'CONFLICT');
      expect((res.body as ApiError).error.message).toMatch(/time is up/i);
      const view = attemptOf(
        record(await get(`/me/attempts/${a.id}`, s.token).expect(200)),
      );
      expect(view.status).toBe('EXPIRED');
      expect(view.result).toMatchObject({
        score: 2,
        percent: 40,
        grade: 'C',
        passed: true,
        status: 'EXPIRED',
        submittedAt: deadline.toISOString(),
      });
    });

    it('lazy expiry on read: GET attempt, GET /me/exams and GET /me/results mark overdue attempts', async () => {
      const s = await approvedStudent('lazy');
      const a = attemptOf(await start(s));
      const deadline = new Date(Date.now() - 60 * 60_000);
      await overdue(a.id, deadline);
      const results = record(await get('/me/results', s.token).expect(200));
      const list = results.body as ResultDto[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        attemptId: a.id,
        status: 'EXPIRED',
        score: 0,
        grade: 'F',
        passed: false,
        submittedAt: deadline.toISOString(),
      });

      const t = await approvedStudent('lazy2');
      const b = attemptOf(await start(t));
      await overdue(b.id, new Date(Date.now() - 60 * 60_000));
      const exams = record(await get('/me/exams', t.token).expect(200));
      expect((exams.body as ExamSummaryDto[])[0]).toMatchObject({
        state: 'FINISHED',
        result: { status: 'EXPIRED' },
      });
      // submit after expiry returns the stored (expired) result, late answers ignored
      const sub = attemptOf(
        record(
          await post(`/me/attempts/${b.id}/submit`, t.token)
            .send({ answers: answerAll(b, 5) })
            .expect(200),
        ),
      );
      expect(sub.result).toMatchObject({ status: 'EXPIRED', score: 0 });
      // and starting again is 409 (overdue attempts are marked first)
      expect((await start(t)).status).toBe(409);
    });

    it('results list is newest first and only has finished attempts', async () => {
      const s = await account('many');
      const other = await prisma.course.findFirstOrThrow({
        where: { slug: 'basic-computer' },
        select: { id: true, exam: { select: { id: true } } },
      });
      await admit(s, 'APPROVED');
      await admit(s, 'APPROVED', other.id);
      const a = attemptOf(await start(s));
      await post(`/me/attempts/${a.id}/submit`, s.token).send({}).expect(200);
      const b = attemptOf(await start(s, other.exam!.id));
      expect(b.questions.length).toBeGreaterThan(0); // seeded starter questions
      expect(
        record(await get('/me/results', s.token).expect(200)).body,
      ).toHaveLength(1);
      await post(`/me/attempts/${b.id}/submit`, s.token).send({}).expect(200);
      const list = record(await get('/me/results', s.token).expect(200))
        .body as ResultDto[];
      expect(list.map((r) => r.attemptId)).toEqual([b.id, a.id]);
    });
  });

  describe('admin reset', () => {
    it('student 403; staff resets (audit, admission back to APPROVED); then the student can start again', async () => {
      const s = await approvedStudent('reset');
      const a = attemptOf(await start(s));
      await post(`/me/attempts/${a.id}/submit`, s.token)
        .send({ answers: answerAll(a, 5) })
        .expect(200);
      expect(
        (
          await prisma.admission.findUniqueOrThrow({
            where: { id: s.admissionId },
          })
        ).status,
      ).toBe('COMPLETED');
      // Phase 5: the pass created a certificate, which blocks a reset; remove it to test the reset itself.
      expect(
        await prisma.certificate.deleteMany({ where: { attemptId: a.id } }),
      ).toEqual({ count: 1 });

      await post(`/admin/attempts/${a.id}/reset`, s.token).expect(403);
      await post(`/admin/attempts/${a.id}/reset`, staff.token, false).expect(
        403,
      );
      const res = record(
        await post(`/admin/attempts/${a.id}/reset`, staff.token).expect(200),
      );
      expect(res.body).toEqual({ ok: true });
      expect(await prisma.examAttempt.count({ where: { id: a.id } })).toBe(0);
      expect(
        await prisma.attemptAnswer.count({ where: { attemptId: a.id } }),
      ).toBe(0);
      expect(
        (
          await prisma.admission.findUniqueOrThrow({
            where: { id: s.admissionId },
          })
        ).status,
      ).toBe('APPROVED');
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: a.id, action: 'attempt.reset' },
      });
      expect(audit.actorId).toBe(staff.userId);
      await post(`/admin/attempts/${a.id}/reset`, staff.token).expect(404);
      await post('/admin/attempts/nope/reset', staff.token).expect(404);

      const fresh = await start(s);
      expect(fresh.status).toBe(201);
      expect(attemptOf(fresh).id).not.toBe(a.id);
    });

    it('409 when a certificate exists for the attempt', async () => {
      const s = await approvedStudent('cert');
      const a = attemptOf(await start(s));
      await post(`/me/attempts/${a.id}/submit`, s.token)
        .send({ answers: answerAll(a, 5) })
        .expect(200);
      // Phase 5: the pass issued the certificate in the marking transaction.
      expect(
        await prisma.certificate.count({ where: { attemptId: a.id } }),
      ).toBe(1);
      const res = record(
        await post(`/admin/attempts/${a.id}/reset`, staff.token).expect(409),
      );
      expectError(res, 'CONFLICT');
      expect(await prisma.examAttempt.count({ where: { id: a.id } })).toBe(1);
    });
  });
});
