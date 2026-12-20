import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type {
  AdmissionDetailDto,
  ApiError,
  AttemptDto,
  CertificateDetailDto,
  CertificateDto,
  CertificateVerifyDto,
  DashboardDto,
  MeDto,
} from '@vc/shared';
import { EXAM_RULES } from '@vc/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AppConfig } from '../src/config/app-config.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { CERT_MESSAGES } from '../src/modules/certificates/certificate-status.js';
import { Mailer } from '../src/modules/mail/mailer.js';
import { OutboxMailer } from '../src/modules/mail/outbox-mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Phase 5 certificates against the LOCAL database. Each run makes its own course, exam (correct answer
 * always index 2), students and admissions. Release time: available_at is moved into the past in the
 * database (the server compares it with its own clock), exactly what happens 7 days after the result.
 */
const RUN = `e2ecrt${Date.now().toString(36)}`;
const P = '/api/v1';
const IP_PREFIX = `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
let ipSeq = 0;
const nextIp = () => `${IP_PREFIX}::${(++ipSeq).toString(16)}`;
const PASSWORD = 'Secret123';
const MISSING_ID = '00000000-0000-7000-8000-000000000000';
const CORRECT = 2;
const DAY = 86_400_000;

const tokenOf = (res: request.Response): string => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith('vc_session='));
  if (!c) throw new Error('no session cookie');
  return c.split(';')[0]!.slice('vc_session='.length);
};

interface Account {
  token: string;
  userId: string;
  email: string;
  studentId?: string;
}

describe('Phase 5 certificates (e2e, local Postgres)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let outbox: OutboxMailer;
  let config: AppConfig;
  let csrf: string;
  let courseId: string;
  let examId: string;
  let staff: Account;
  let seq = 0;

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
    config = app.get(AppConfig);
    outbox = app.get(Mailer) as OutboxMailer;
    expect(outbox).toBeInstanceOf(OutboxMailer);
    http = request(app.getHttpServer());
    csrf = (await http.get(`${P}/auth/csrf`).expect(200)).body
      .csrfToken as string;

    const course = await prisma.course.create({
      data: {
        slug: `${RUN}-course`,
        name: `Certificate Course ${RUN}`,
        nameHi: 'प्रमाणपत्र कोर्स',
        category: 'BASIC',
        durationMonths: 3,
        fee: 100,
        description: 'e2e',
        exam: {
          create: {
            durationMin: EXAM_RULES.durationMinutes,
            questionCount: 5,
            passPercent: 40,
          },
        },
      },
      select: { id: true, exam: { select: { id: true } } },
    });
    courseId = course.id;
    examId = course.exam!.id;
    await prisma.question.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        examId,
        text: `${RUN} question ${i + 1}`,
        options: ['w', 'x', 'right', 'z'],
        correctIndex: CORRECT,
      })),
    });
    staff = await account('staff', 'STAFF');
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: RUN } },
      select: { id: true, student: { select: { id: true } } },
    });
    const studentIds = users.flatMap((u) => (u.student ? [u.student.id] : []));
    const certIds = (
      await prisma.certificate.findMany({
        where: { studentId: { in: studentIds } },
        select: { id: true },
      })
    ).map((c) => c.id);
    await prisma.certificate.deleteMany({ where: { id: { in: certIds } } });
    const admissionIds = (
      await prisma.admission.findMany({
        where: { studentId: { in: studentIds } },
        select: { id: true },
      })
    ).map((a) => a.id);
    await prisma.examAttempt.deleteMany({
      where: { admissionId: { in: admissionIds } },
    });
    await prisma.admission.deleteMany({ where: { id: { in: admissionIds } } });
    await prisma.course.deleteMany({ where: { id: courseId } });
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { entityId: { in: certIds } },
          { actorId: { in: users.map((u) => u.id) } },
        ],
      },
    });
    await prisma.rateLimit.deleteMany({
      where: {
        OR: [
          { key: { contains: IP_PREFIX } },
          ...users.map((u) => ({ key: { endsWith: `:user:${u.id}` } })),
        ],
      },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await app.close();
  });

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
  const get = (path: string, session?: string) =>
    http
      .get(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', session ? `vc_session=${session}` : '');
  const cron = () =>
    http
      .post(`${P}/internal/cron`)
      .set('X-Forwarded-For', nextIp())
      .set('x-cron-secret', config.env.CRON_SECRET)
      .expect(200);

  const expectError = (
    res: request.Response,
    code: ApiError['error']['code'],
    message?: string,
  ) => {
    const body = res.body as ApiError;
    expect(body.error.code).toBe(code);
    if (message) expect(body.error.message).toBe(message);
    else expect(body.error.message.length).toBeGreaterThan(5);
  };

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
          regNo: `C${Date.now().toString(36).slice(-6)}${++seq}`.slice(0, 16),
          fullName: `Cert ${tag}`,
          fatherName: 'Father Name',
          dob: new Date('2004-05-06'),
          gender: 'FEMALE',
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
    return { token: tokenOf(res), userId: user.id, email, studentId };
  }

  async function admitted(tag: string) {
    const s = await account(tag);
    const a = await prisma.admission.create({
      data: {
        admissionNo: `C/${RUN.slice(-8)}/${++seq}`,
        studentId: s.studentId!,
        courseId,
        qualification: '12th',
        status: 'APPROVED',
      },
    });
    return { ...s, admissionId: a.id };
  }

  /** Starts the exam and returns the attempt with `right` correct answers prepared. */
  async function sit(s: Account, right: number) {
    const a = (await post(`/me/exams/${examId}/attempts`, s.token).expect(201))
      .body as AttemptDto;
    const answers = a.questions.map((q, i) => ({
      questionId: q.id,
      selectedIndex: i < right ? CORRECT : 0,
    }));
    return { attempt: a, answers };
  }

  const releaseNow = (certId: string) =>
    prisma.certificate.update({
      where: { id: certId },
      data: { availableAt: new Date(Date.now() - 60_000) },
    });

  // Shared across the ordered tests below.
  let a: Awaited<ReturnType<typeof admitted>>;
  let b: Awaited<ReturnType<typeof admitted>>;
  let cert: CertificateDto;

  it('a pass issues exactly one certificate even with concurrent submits; a fail issues none', async () => {
    a = await admitted('pass');
    const { attempt, answers } = await sit(a, 4);
    const results = await Promise.all(
      [0, 1, 2].map(() =>
        post(`/me/attempts/${attempt.id}/submit`, a.token).send({ answers }),
      ),
    );
    for (const r of results) expect(r.status).toBe(200);
    const rows = await prisma.certificate.findMany({
      where: { attemptId: attempt.id },
    });
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.certNo).toMatch(/^VCS-\d{4}-[A-Z0-9]{6}$/);
    expect(row.marks).toBe('4/5');
    expect(row.grade).toBe((results[0]!.body as AttemptDto).result!.grade);
    const stored = await prisma.examAttempt.findUniqueOrThrow({
      where: { id: attempt.id },
    });
    expect(row.resultAt.toISOString()).toBe(stored.submittedAt!.toISOString());
    expect(row.availableAt.getTime() - row.resultAt.getTime()).toBe(
      EXAM_RULES.certificateDelayDays * DAY,
    );
    expect(row.readyNotifiedAt).toBeNull();
    const notes = await prisma.notification.findMany({
      where: { studentId: a.studentId! },
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain('Your certificate will be available on');

    b = await admitted('fail');
    const failed = await sit(b, 1);
    await post(`/me/attempts/${failed.attempt.id}/submit`, b.token)
      .send({ answers: failed.answers })
      .expect(200);
    expect(
      await prisma.certificate.count({ where: { studentId: b.studentId! } }),
    ).toBe(0);
    expect((await get('/me/certificates', b.token).expect(200)).body).toEqual(
      [],
    );
  });

  it('PENDING: listed, but detail / pdf / email are 403 with the date; verify says NOT_FOUND', async () => {
    const list = (await get('/me/certificates', a.token).expect(200))
      .body as CertificateDto[];
    expect(list).toHaveLength(1);
    cert = list[0]!;
    expect(cert).toMatchObject({
      courseSlug: `${RUN}-course`,
      marks: '4/5',
      percent: 80,
      status: 'PENDING',
      available: false,
    });
    expect(cert).not.toHaveProperty('revokedAt');

    for (const res of [
      await get(`/me/certificates/${cert.id}`, a.token),
      await get(`/me/certificates/${cert.id}/pdf`, a.token),
      await post(`/me/certificates/${cert.id}/email`, a.token),
    ]) {
      expect(res.status).toBe(403);
      expectError(res, 'FORBIDDEN');
      expect((res.body as ApiError).error.message).toMatch(
        /^Your certificate will be available on \d{1,2} [A-Z][a-z]+ \d{4}\.$/,
      );
    }
    const verify = await get(`/certificates/verify/${cert.certNo}`).expect(200);
    expect(verify.body).toEqual({ status: 'NOT_FOUND' });

    const dash = (await get('/me/dashboard', a.token).expect(200))
      .body as DashboardDto;
    expect(dash.counts.certificates).toBe(0);

    const mine = (
      await get(`/me/admissions/${a.admissionId}`, a.token).expect(200)
    ).body as AdmissionDetailDto;
    expect(mine.certificate).toMatchObject({ id: cert.id, status: 'PENDING' });
    const admin = (
      await get(`/admin/admissions/${a.admissionId}`, staff.token).expect(200)
    ).body as AdmissionDetailDto;
    expect(admin.certificate).toMatchObject({
      id: cert.id,
      certNo: cert.certNo,
    });
  });

  it('AVAILABLE after available_at: detail, PDF, email (attachment) and verify VALID', async () => {
    await releaseNow(cert.id);
    const list = (await get('/me/certificates', a.token).expect(200))
      .body as CertificateDto[];
    expect(list[0]).toMatchObject({ status: 'AVAILABLE', available: true });

    const detail = (
      await get(`/me/certificates/${cert.id}`, a.token).expect(200)
    ).body as CertificateDetailDto;
    const origin = config.env.WEB_ORIGIN[0]!.replace(/\/+$/, '');
    expect(detail).toMatchObject({
      certNo: cert.certNo,
      status: 'AVAILABLE',
      student: {
        fullName: 'Cert pass',
        fatherName: 'Father Name',
      },
      course: { slug: `${RUN}-course`, durationMonths: 3 },
      verifyUrl: `${origin}/certificate-verification?id=${cert.certNo}`,
    });
    expect(detail.issuedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const pdf = await get(`/me/certificates/${cert.id}/pdf`, a.token)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdf.headers['content-type']).toMatch(/^application\/pdf/);
    expect(pdf.headers['content-disposition']).toBe(
      `attachment; filename="${cert.certNo}.pdf"`,
    );
    expect(pdf.headers['cache-control']).toBe('no-store');
    expect((pdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe(
      '%PDF-',
    );

    await post(`/me/certificates/${cert.id}/email`, a.token, false).expect(403); // CSRF
    expect(
      (await post(`/me/certificates/${cert.id}/email`, a.token).expect(200))
        .body,
    ).toEqual({ ok: true });
    const mail = outbox.list(a.email)[0]!;
    expect(mail.subject).toBe(`Your certificate: ${cert.certNo}`);
    expect(mail.attachments).toEqual([
      {
        filename: `${cert.certNo}.pdf`,
        contentType: 'application/pdf',
        size: expect.any(Number),
      },
    ]);
    expect(mail.attachments![0]!.size).toBeGreaterThan(2000);
    // GET /dev/outbox shows the metadata, never the bytes
    const dev = await get(`/dev/outbox?to=${encodeURIComponent(a.email)}`);
    expect(dev.status).toBe(200);
    expect(dev.text).toContain(`${cert.certNo}.pdf`);
    expect(dev.text).not.toContain('JVBER'); // base64 of "%PDF"

    const verify = (
      await get(`/certificates/verify/${cert.certNo}`).expect(200)
    ).body as CertificateVerifyDto;
    expect(verify).toMatchObject({
      status: 'VALID',
      certNo: cert.certNo,
      studentName: 'Cert pass',
      issuedOn: detail.issuedOn,
    });
    const dash = (await get('/me/dashboard', a.token).expect(200))
      .body as DashboardDto;
    expect(dash.counts.certificates).toBe(1);
  });

  it('email is limited to 3 per hour per student (429 with Retry-After)', async () => {
    const limit = 3 * config.env.RATE_LIMIT_MULTIPLIER;
    for (let i = 1; i < limit; i++)
      await post(`/me/certificates/${cert.id}/email`, a.token).expect(200);
    const res = await post(`/me/certificates/${cert.id}/email`, a.token);
    expect(res.status).toBe(429);
    expectError(res, 'RATE_LIMITED', CERT_MESSAGES.emailRateLimited);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('a name the PDF font cannot draw → 409 with the contract message (detail still works)', async () => {
    await prisma.student.update({
      where: { id: a.studentId! },
      data: { fullName: 'आशा वर्मा' },
    });
    try {
      const res = await get(`/me/certificates/${cert.id}/pdf`, a.token);
      expect(res.status).toBe(409);
      expectError(
        res,
        'CONFLICT',
        'Please use Print / Save as PDF on the certificate page.',
      );
      await get(`/me/certificates/${cert.id}`, a.token).expect(200);
    } finally {
      await prisma.student.update({
        where: { id: a.studentId! },
        data: { fullName: 'Cert pass' },
      });
    }
  });

  it("IDOR: another student's certificate and malformed ids are 404", async () => {
    for (const path of [
      `/me/certificates/${cert.id}`,
      `/me/certificates/${cert.id}/pdf`,
      `/me/certificates/${MISSING_ID}`,
      '/me/certificates/not-a-uuid',
      '/me/certificates/not-a-uuid/pdf',
    ]) {
      const res = await get(path, b.token);
      expect(res.status).toBe(404);
      expectError(res, 'NOT_FOUND');
    }
    await post(`/me/certificates/${cert.id}/email`, b.token).expect(404);
    await get('/me/certificates').expect(401);
    await get('/me/certificates', staff.token).expect(403);
  });

  it('admin revoke / restore: roles, CSRF, validation, 409 rules, audit, notification, verify', async () => {
    const reason = 'Issued for the wrong course';
    await post(`/admin/certificates/${cert.id}/revoke`, a.token)
      .send({ reason })
      .expect(403);
    await post(`/admin/certificates/${cert.id}/restore`, a.token).expect(403);
    await post(`/admin/certificates/${cert.id}/revoke`, staff.token, false)
      .send({ reason })
      .expect(403);
    const bad = await post(`/admin/certificates/${cert.id}/revoke`, staff.token)
      .send({ reason: 'x' })
      .expect(422);
    expectError(bad, 'VALIDATION_FAILED');
    await post(`/admin/certificates/${MISSING_ID}/revoke`, staff.token)
      .send({ reason })
      .expect(404);
    await post('/admin/certificates/nope/revoke', staff.token)
      .send({ reason })
      .expect(404);
    const notRevoked = await post(
      `/admin/certificates/${cert.id}/restore`,
      staff.token,
    ).expect(409);
    expectError(notRevoked, 'CONFLICT', CERT_MESSAGES.notRevoked);

    const revoked = (
      await post(`/admin/certificates/${cert.id}/revoke`, staff.token)
        .send({ reason })
        .expect(200)
    ).body as CertificateDto;
    expect(revoked).toMatchObject({
      id: cert.id,
      status: 'REVOKED',
      available: false,
      revokeReason: reason,
    });
    expect(revoked.revokedAt).toBeDefined();
    const again = await post(
      `/admin/certificates/${cert.id}/revoke`,
      staff.token,
    )
      .send({ reason })
      .expect(409);
    expectError(again, 'CONFLICT', CERT_MESSAGES.alreadyRevoked);

    for (const res of [
      await get(`/me/certificates/${cert.id}`, a.token),
      await get(`/me/certificates/${cert.id}/pdf`, a.token),
    ]) {
      expect(res.status).toBe(403);
      expectError(res, 'FORBIDDEN', CERT_MESSAGES.revoked);
    }
    const list = (await get('/me/certificates', a.token).expect(200))
      .body as CertificateDto[];
    expect(list[0]).toMatchObject({ status: 'REVOKED', revokeReason: reason });
    expect(
      (await get(`/certificates/verify/${cert.certNo}`).expect(200)).body,
    ).toEqual({ status: 'REVOKED', certNo: cert.certNo });
    expect(
      ((await get('/me/dashboard', a.token).expect(200)).body as DashboardDto)
        .counts.certificates,
    ).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: cert.id, action: 'certificate.revoke' },
    });
    expect(audit.actorId).toBe(staff.userId);
    expect(
      await prisma.notification.count({
        where: {
          studentId: a.studentId!,
          title: { startsWith: 'Certificate revoked' },
        },
      }),
    ).toBe(1);

    const restored = (
      await post(`/admin/certificates/${cert.id}/restore`, staff.token).expect(
        200,
      )
    ).body as CertificateDto;
    expect(restored).toMatchObject({
      certNo: cert.certNo,
      status: 'AVAILABLE',
      available: true,
    });
    expect(restored).not.toHaveProperty('revokeReason');
    expect(
      await prisma.auditLog.count({
        where: { entityId: cert.id, action: 'certificate.restore' },
      }),
    ).toBe(1);
    expect(
      (
        (await get(`/certificates/verify/${cert.certNo}`).expect(200))
          .body as CertificateVerifyDto
      ).status,
    ).toBe('VALID');
    await get(`/me/certificates/${cert.id}`, a.token).expect(200);
  });

  it('cron: backfills a missing certificate, then sends the ready notice (in-app + email) exactly once', async () => {
    const c = await admitted('legacy');
    const { attempt, answers } = await sit(c, 5);
    await post(`/me/attempts/${attempt.id}/submit`, c.token)
      .send({ answers })
      .expect(200);
    // Simulate an attempt passed before Phase 5: no certificate yet.
    await prisma.certificate.deleteMany({ where: { attemptId: attempt.id } });

    const first = await cron();
    expect(first.body.certificates.issued).toBeGreaterThanOrEqual(1);
    const row = await prisma.certificate.findUniqueOrThrow({
      where: { attemptId: attempt.id },
    });
    expect(row.marks).toBe('5/5');
    // Pending certificates get no ready notice.
    expect(row.readyNotifiedAt).toBeNull();
    const second = await cron();
    expect(
      await prisma.certificate.count({ where: { attemptId: attempt.id } }),
    ).toBe(1);
    expect(second.body.certificates).toMatchObject({ issued: 0 });

    await releaseNow(row.id);
    const before = outbox.list(c.email).length;
    const third = await cron();
    expect(third.body.certificates.readyNotified).toBeGreaterThanOrEqual(1);
    const ready = () =>
      prisma.notification.count({
        where: {
          studentId: c.studentId!,
          title: { startsWith: 'Certificate ready' },
        },
      });
    expect(await ready()).toBe(1);
    expect(outbox.list(c.email)).toHaveLength(before + 1);
    expect(outbox.list(c.email)[0]!.subject).toMatch(
      /^Your certificate is ready: /,
    );
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: row.id } }))
        .readyNotifiedAt,
    ).not.toBeNull();

    await cron();
    expect(await ready()).toBe(1);
    expect(outbox.list(c.email)).toHaveLength(before + 1);
  });
});
