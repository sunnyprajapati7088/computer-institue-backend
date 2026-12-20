import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { ApiError, MeDto } from '@vc/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/** Shared setup for the Phase 6 admin e2e suites (LOCAL database only, see setup-e2e.ts). */
export const P = '/api/v1';
export const PASSWORD = 'Secret123';
export const MISSING_ID = '00000000-0000-7000-8000-000000000000';
export const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export interface Account {
  token: string;
  userId: string;
  email: string;
  studentId?: string;
  regNo?: string;
}

const tokenOf = (res: request.Response): string => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith('vc_session='));
  if (!c) throw new Error('no session cookie');
  return c.split(';')[0]!.slice('vc_session='.length);
};

export async function createHarness(run: string) {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app: INestApplication<App> = moduleRef.createNestApplication({
    bodyParser: false,
    logger: ['error'],
  });
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  const http = request(app.getHttpServer());
  const ipPrefix = `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
  let ipSeq = 0;
  let seq = 0;
  const nextIp = () => `${ipPrefix}::${(++ipSeq).toString(16)}`;
  const csrf = (await http.get(`${P}/auth/csrf`).expect(200)).body
    .csrfToken as string;

  const cookie = (session?: string) =>
    [`vc_csrf=${csrf}`, ...(session ? [`vc_session=${session}`] : [])].join(
      '; ',
    );
  const write =
    (method: 'post' | 'patch' | 'put' | 'delete') =>
    (path: string, session?: string) =>
      http[method](`${P}${path}`)
        .set('X-Forwarded-For', nextIp())
        .set('Cookie', cookie(session))
        .set('x-csrf-token', csrf);
  const get = (path: string, session?: string) =>
    http
      .get(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', session ? `vc_session=${session}` : '');

  const post = write('post');

  async function login(email: string, password = PASSWORD): Promise<string> {
    const res = await post('/auth/login')
      .send({ userId: email, password })
      .expect(200);
    return tokenOf(res);
  }

  async function account(
    tag: string,
    role: 'STUDENT' | 'STAFF' | 'ADMIN' = 'STUDENT',
  ): Promise<Account> {
    const email = `${run}-${tag}@example.test`;
    const user = await prisma.user.create({
      data: {
        email,
        role,
        passwordHash: await hashPassword(PASSWORD),
        emailVerifiedAt: new Date(),
      },
    });
    let studentId: string | undefined;
    let regNo: string | undefined;
    if (role === 'STUDENT') {
      regNo = `Z${Date.now().toString(36).slice(-6)}${++seq}`
        .toUpperCase()
        .slice(0, 16);
      const student = await prisma.student.create({
        data: {
          userId: user.id,
          regNo,
          fullName: `Admin E2E ${tag}`,
          fatherName: 'Father Name',
          dob: new Date('2004-05-06'),
          gender: 'MALE',
          mobile: '9876543210',
          address: 'Seohara',
          district: 'Bijnor',
          state: 'Uttar Pradesh',
          pincode: '246746',
          aadhaarEnc: 'not-used-in-this-test',
          aadhaarLast4: '4321',
          aadhaarConsentAt: new Date(),
        },
      });
      studentId = student.id;
    }
    const token = await login(email);
    const me = (await get('/auth/me', token).expect(200)).body as MeDto;
    expect(me.role).toBe(role);
    return { token, userId: user.id, email, studentId, regNo };
  }

  /** Deletes every user (and their students' data) whose email starts with `run`, and their audit rows. */
  async function cleanupAccounts(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { startsWith: run } },
      select: { id: true, student: { select: { id: true } } },
    });
    const studentIds = users.flatMap((u) => (u.student ? [u.student.id] : []));
    const admissions = await prisma.admission.findMany({
      where: { studentId: { in: studentIds } },
      select: { id: true },
    });
    const admissionIds = admissions.map((a) => a.id);
    await prisma.certificate.deleteMany({
      where: { studentId: { in: studentIds } },
    });
    await prisma.examAttempt.deleteMany({
      where: { admissionId: { in: admissionIds } },
    });
    await prisma.admission.deleteMany({ where: { id: { in: admissionIds } } });
    await prisma.auditLog.deleteMany({
      where: { actorId: { in: users.map((u) => u.id) } },
    });
    await prisma.rateLimit.deleteMany({
      where: {
        OR: [
          { key: { contains: ipPrefix } },
          ...users.map((u) => ({ key: { endsWith: `:user:${u.id}` } })),
        ],
      },
    });
    await prisma.user.deleteMany({ where: { email: { startsWith: run } } });
  }

  const expectError = (
    res: request.Response,
    code: ApiError['error']['code'],
    message?: string,
  ) => {
    const body = res.body as ApiError;
    expect(body.error?.code).toBe(code);
    if (message) expect(body.error.message).toBe(message);
  };

  return {
    app,
    prisma,
    http,
    csrf,
    get,
    post,
    patch: write('patch'),
    put: write('put'),
    del: write('delete'),
    login,
    account,
    cleanupAccounts,
    expectError,
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;
