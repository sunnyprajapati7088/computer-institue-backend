import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  COURSES,
  JANSEVA_GROUPS,
  STAMP_TYPES,
  type ApiError,
  type CourseDto,
} from '@vc/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AadhaarCryptoService } from '../src/common/crypto/aadhaar-crypto.service.js';
import { IdGeneratorService } from '../src/common/ids/id-generator.service.js';
import { RateLimitService } from '../src/common/rate-limit/rate-limit.service.js';
import { AppConfig } from '../src/config/app-config.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { SessionService } from '../src/modules/auth/session.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { isUniqueViolation } from '../src/prisma/prisma-errors.js';

const RUN = `e2e${Date.now().toString(36)}`;
const P = '/api/v1';

describe('API (e2e, local Postgres)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let cronSecret: string;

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
    cronSecret = app.get(AppConfig).env.CRON_SECRET;
    http = request(app.getHttpServer());
    // These cron calls share the loopback IP; several runs within an hour would otherwise hit the
    // 30/hour cron limit. Local test database only.
    await prisma.rateLimit.deleteMany({
      where: { key: { startsWith: 'cron:ip:' } },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.counter.deleteMany({ where: { key: { startsWith: RUN } } });
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: RUN } } });
    await app.close();
  });

  const expectError = (body: ApiError, code: ApiError['error']['code']) => {
    expect(body.error.code).toBe(code);
    expect(typeof body.error.message).toBe('string');
    expect(JSON.stringify(body)).not.toMatch(/stack|at .*\.ts/);
  };

  describe('GET /health', () => {
    it('reports ok with a working database', async () => {
      const res = await http.get(`${P}/health`).expect(200);
      expect(res.body).toEqual({
        status: 'ok',
        db: 'ok',
        time: expect.any(String),
        instance: expect.any(String),
        dbLocal: true, // e2e always runs on the local database
        mailLocal: true, // and emails stay in the in-memory outbox (NODE_ENV=test)
        filesLocal: true, // and with in-memory uploads (NODE_ENV=test)
      });
      expect(Number.isNaN(Date.parse(res.body.time))).toBe(false);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('sends security headers and no x-powered-by', async () => {
      const res = await http.get(`${P}/health`);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
      expect(res.headers['content-security-policy']).toContain(
        "default-src 'none'",
      );
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });

  describe('courses', () => {
    it('GET /courses lists the 13 seeded courses in site order', async () => {
      const res = await http.get(`${P}/courses`).expect(200);
      const courses = res.body as CourseDto[];
      expect(courses).toHaveLength(13);
      expect(courses.map((c) => c.slug)).toEqual(COURSES.map((c) => c.slug));
      expect(Object.keys(courses[0]!).sort()).toEqual(
        [
          'category',
          'description',
          'durationMonths',
          'fee',
          'name',
          'nameHi',
          'popular',
          'slug',
          'syllabus',
        ].sort(),
      );
    });

    it('GET /courses/:slug returns one course', async () => {
      const res = await http
        .get(`${P}/courses/tally-prime-with-gst`)
        .expect(200);
      const seed = COURSES.find((c) => c.slug === 'tally-prime-with-gst')!;
      expect(res.body).toEqual({ ...seed });
    });

    it('GET /courses/:slug is 404 NOT_FOUND for an unknown slug', async () => {
      const res = await http.get(`${P}/courses/no-such-course`).expect(404);
      expectError(res.body, 'NOT_FOUND');
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('GET /courses/:slug is 422 VALIDATION_FAILED for a malformed slug', async () => {
      const res = await http
        .get(`${P}/courses/${encodeURIComponent('bad slug!')}`)
        .expect(422);
      expectError(res.body, 'VALIDATION_FAILED');
      expect(res.body.error.fields).toHaveProperty('_root');
    });
  });

  it('GET /janseva-services lists every seeded service with its group', async () => {
    const res = await http.get(`${P}/janseva-services`).expect(200);
    const total = JANSEVA_GROUPS.reduce((n, g) => n + g.services.length, 0);
    expect(res.body).toHaveLength(total);
    expect(res.body[0]).toEqual({
      slug: 'aadhaar-mobile-update',
      group: 'aadhaar',
      groupName: 'Aadhaar Services',
      groupNameHi: 'आधार सेवाएँ',
      name: 'Aadhaar Mobile Update',
      description: expect.any(String),
    });
  });

  it('GET /stamp-types lists the 10 stamp types', async () => {
    const res = await http.get(`${P}/stamp-types`).expect(200);
    expect(res.body.map((s: { name: string }) => s.name)).toEqual(
      STAMP_TYPES.map((s) => s.name),
    );
    expect(res.body[0]).toEqual({
      id: expect.any(String),
      name: 'Self-Inking Stamp',
      size: '38 x 14 mm',
      price: 300,
      description: expect.any(String),
    });
  });

  it('unknown routes answer 404 in the ApiError shape', async () => {
    expectError((await http.get(`${P}/nope`).expect(404)).body, 'NOT_FOUND');
  });

  it('malformed JSON and oversized bodies answer in the ApiError shape', async () => {
    const bad = await http
      .post(`${P}/internal/cron`)
      .set('content-type', 'application/json')
      .send('{bad');
    expect(bad.status).toBe(400);
    expectError(bad.body, 'BAD_REQUEST');
    const big = await http
      .post(`${P}/internal/cron`)
      .set('content-type', 'application/json')
      .send(JSON.stringify({ x: 'a'.repeat(110 * 1024) }));
    expect(big.status).toBe(413);
    expectError(big.body, 'PAYLOAD_TOO_LARGE');
  });

  describe('auth + sessions + CSRF', () => {
    let token: string;
    let userId: string;

    beforeAll(async () => {
      const passwords = app.get(PasswordService);
      const user = await prisma.user.create({
        data: {
          email: `${RUN}@example.test`,
          passwordHash: await passwords.hash('Secret123'),
          role: 'STUDENT',
        },
      });
      userId = user.id;
      token = (await app.get(SessionService).create(user.id)).token;
    });

    it('GET /auth/me is 401 UNAUTHENTICATED without a session', async () => {
      expectError(
        (await http.get(`${P}/auth/me`).expect(401)).body,
        'UNAUTHENTICATED',
      );
    });

    it('GET /auth/me is 401 with an unknown token', async () => {
      expectError(
        (
          await http
            .get(`${P}/auth/me`)
            .set('Cookie', 'vc_session=forged')
            .expect(401)
        ).body,
        'UNAUTHENTICATED',
      );
    });

    it('GET /auth/me returns the user with a valid session cookie', async () => {
      const res = await http
        .get(`${P}/auth/me`)
        .set('Cookie', `vc_session=${token}`)
        .expect(200);
      expect(res.body).toEqual({
        id: userId,
        email: `${RUN}@example.test`,
        role: 'STUDENT',
      });
    });

    it('stores only the token hash', async () => {
      const rows = await prisma.session.findMany({ where: { userId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0]!.tokenHash).not.toBe(token);
    });

    it('GET /auth/csrf sets a readable vc_csrf cookie and reuses it', async () => {
      const res = await http.get(`${P}/auth/csrf`).expect(200);
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find(
        (c) => c.startsWith('vc_csrf='),
      )!;
      expect(cookie).toMatch(/SameSite=Lax/);
      expect(cookie).toMatch(/Path=\//);
      expect(cookie).not.toMatch(/HttpOnly/);
      expect(res.body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const again = await http
        .get(`${P}/auth/csrf`)
        .set('Cookie', `vc_csrf=${res.body.csrfToken}`)
        .expect(200);
      expect(again.body.csrfToken).toBe(res.body.csrfToken);
    });

    it('authenticated POST without x-csrf-token is 403 CSRF_FAILED; with it, it goes through', async () => {
      const csrf = (await http.get(`${P}/auth/csrf`)).body.csrfToken as string;
      const denied = await http
        .post(`${P}/internal/cron`)
        .set('Cookie', `vc_session=${token}; vc_csrf=${csrf}`)
        .set('x-cron-secret', cronSecret)
        .expect(403);
      expectError(denied.body, 'CSRF_FAILED');
      await http
        .post(`${P}/internal/cron`)
        .set('Cookie', `vc_session=${token}; vc_csrf=${csrf}`)
        .set('x-csrf-token', csrf)
        .set('x-cron-secret', cronSecret)
        .expect(200);
    });

    it('a revoked session is rejected', async () => {
      const sessions = app.get(SessionService);
      const extra = await sessions.create(userId);
      await http
        .get(`${P}/auth/me`)
        .set('Cookie', `vc_session=${extra.token}`)
        .expect(200);
      await sessions.revoke(extra.token);
      await http
        .get(`${P}/auth/me`)
        .set('Cookie', `vc_session=${extra.token}`)
        .expect(401);
    });
  });

  describe('POST /internal/cron', () => {
    it('is 401 without the secret', async () => {
      expectError(
        (await http.post(`${P}/internal/cron`).expect(401)).body,
        'UNAUTHENTICATED',
      );
    });

    it('is 401 with a wrong secret', async () => {
      expectError(
        (
          await http
            .post(`${P}/internal/cron`)
            .set('x-cron-secret', `${cronSecret}x`)
            .expect(401)
        ).body,
        'UNAUTHENTICATED',
      );
    });

    it('deletes expired sessions, expired OTPs and old rate-limit rows', async () => {
      const user = await prisma.user.create({
        data: { email: `${RUN}-cron@example.test`, passwordHash: 'x' },
      });
      const past = new Date(Date.now() - 60_000);
      await prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: 'f'.repeat(56) + RUN.slice(-8).padStart(8, '0'),
          expiresAt: past,
        },
      });
      await prisma.otpCode.create({
        data: {
          email: `${RUN}@example.test`,
          purpose: 'REGISTER',
          codeHash: 'x',
          expiresAt: past,
        },
      });
      await prisma.rateLimit.create({
        data: {
          key: `${RUN}:old`,
          windowStart: new Date(Date.now() - 3 * 86_400_000),
          count: 1,
        },
      });
      await prisma.rateLimit.create({
        data: { key: `${RUN}:fresh`, windowStart: new Date(), count: 1 },
      });

      const res = await http
        .post(`${P}/internal/cron`)
        .set('x-cron-secret', cronSecret)
        .expect(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.deleted.sessions).toBeGreaterThanOrEqual(1);
      expect(res.body.deleted.otpCodes).toBeGreaterThanOrEqual(1);
      expect(res.body.deleted.rateLimits).toBeGreaterThanOrEqual(1);
      expect(await prisma.session.count({ where: { userId: user.id } })).toBe(
        0,
      );
      expect(
        await prisma.rateLimit.count({ where: { key: `${RUN}:old` } }),
      ).toBe(0);
      expect(
        await prisma.rateLimit.count({ where: { key: `${RUN}:fresh` } }),
      ).toBe(1);
    });
  });

  describe('database building blocks', () => {
    it('RateLimitService counts in Postgres and blocks after the limit', async () => {
      const limiter = app.get(RateLimitService);
      const key = `${RUN}:login`;
      const results = await Promise.all(
        Array.from({ length: 5 }, () => limiter.hit(key, 3, 3600)),
      );
      expect(results.map((r) => r.count).sort((a, b) => a - b)).toEqual([
        1, 2, 3, 4, 5,
      ]);
      expect(results.filter((r) => r.allowed)).toHaveLength(3);
    });

    it('sequence numbers are unique under concurrency', async () => {
      const ids = app.get(IdGeneratorService);
      const values = await Promise.all(
        Array.from({ length: 30 }, () => ids.nextValue(`${RUN}:seq`)),
      );
      expect(new Set(values).size).toBe(30);
      expect(Math.max(...values)).toBe(30);
    });

    it('withUniqueCertNo retries when cert_no collides', async () => {
      const ids = app.get(IdGeneratorService);
      let calls = 0;
      const result = await ids.withUniqueCertNo(async (certNo) => {
        calls++;
        if (calls < 3) {
          const err = new (
            await import('../src/generated/prisma/client.js')
          ).Prisma.PrismaClientKnownRequestError('dup', {
            code: 'P2002',
            clientVersion: 'test',
            // shape produced by @prisma/adapter-pg for a unique violation
            meta: {
              driverAdapterError: {
                cause: {
                  kind: 'UniqueConstraintViolation',
                  constraint: { index: 'certificates_cert_no_key' },
                },
              },
            },
          });
          throw err;
        }
        return certNo;
      });
      expect(calls).toBe(3);
      expect(result).toMatch(/^VCS-\d{4}-[A-Z0-9]{6}$/);
    });

    it('allows only one PENDING/APPROVED admission per student and course (partial unique index)', async () => {
      const user = await prisma.user.create({
        data: { email: `${RUN}-adm@example.test`, passwordHash: 'x' },
      });
      const student = await prisma.student.create({
        data: {
          userId: user.id,
          fullName: 'Test Student',
          fatherName: 'Test Father',
          dob: new Date('2004-05-06'),
          gender: 'FEMALE',
          mobile: '9876543210',
          address: 'Seohara',
          district: 'Bijnor',
          state: 'Uttar Pradesh',
          pincode: '246746',
          aadhaarConsentAt: new Date(),
          ...app.get(AadhaarCryptoService).protect('234567891234'),
        },
      });
      const course = await prisma.course.findUniqueOrThrow({
        where: { slug: 'basic-computer' },
      });
      const ids = app.get(IdGeneratorService);
      const admit = async (status: 'PENDING' | 'REJECTED' = 'PENDING') =>
        prisma.admission.create({
          data: {
            admissionNo: `${RUN}-${await ids.nextValue(`${RUN}:adm`)}`,
            studentId: student.id,
            courseId: course.id,
            qualification: '12th',
            status,
          },
        });
      const first = await admit();
      const dup = await admit().catch((e: unknown) => e);
      expect(isUniqueViolation(dup)).toBe(true);
      await prisma.admission.update({
        where: { id: first.id },
        data: { status: 'REJECTED' },
      });
      await expect(admit()).resolves.toBeDefined(); // allowed again once the old one is rejected
      await expect(admit('REJECTED')).resolves.toBeDefined(); // rejected rows never conflict
      await prisma.admission.deleteMany({ where: { studentId: student.id } });
    });
  });
});
