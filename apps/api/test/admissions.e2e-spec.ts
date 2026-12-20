import { randomBytes, randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  UPLOAD_LIMITS,
  type AdminAdmissionRowDto,
  type AdmissionDetailDto,
  type AdmissionDto,
  type ApiError,
  type DashboardDto,
  type MeDto,
  type Paginated,
} from '@vc/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { windowStart } from '../src/common/rate-limit/rate-limit.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { isDuplicateActiveAdmission } from '../src/modules/admissions/admissions.service.js';
import { APPLY_RATE_LIMIT } from '../src/modules/admissions/me-admissions.controller.js';
import { hashPassword } from '../src/modules/auth/password.service.js';
import { FileStorage } from '../src/modules/files/file-storage.js';
import { InMemoryFileStorage } from '../src/modules/files/in-memory-file-storage.js';
import { Mailer } from '../src/modules/mail/mailer.js';
import { OutboxMailer } from '../src/modules/mail/outbox-mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { isUniqueViolation } from '../src/prisma/prisma-errors.js';

const RUN = `e2eadm${Date.now().toString(36)}`;
const P = '/api/v1';
const IP_PREFIX = `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
let ipSeq = 0;
const nextIp = () => `${IP_PREFIX}::${(++ipSeq).toString(16)}`;

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PASSWORD = 'Secret123';
const MISSING_ID = '00000000-0000-7000-8000-000000000000';
const emailOf = (tag: string) => `${RUN}-${tag}@example.test`;
const newAadhaar = () =>
  `${randomInt(2, 10)}${String(randomInt(0, 1e11)).padStart(11, '0')}`;

const tokenOf = (res: request.Response): string => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith('vc_session='));
  if (!c) throw new Error('no session cookie');
  return c.split(';')[0]!.slice('vc_session='.length);
};

interface Account {
  token: string;
  me: MeDto;
  email: string;
}

describe('Phase 3 admissions (e2e, local Postgres)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let storage: InMemoryFileStorage;
  let outbox: OutboxMailer;
  let csrf: string;
  /** Two active seeded courses and one inactive course made for this run. */
  let courseA: string;
  let courseB: string;
  let courseC: string;
  const inactiveSlug = `${RUN}-inactive`;
  let bankBefore: { value: Prisma.JsonValue } | null;
  let admin: Account;
  let staff: Account;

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
    storage = app.get(FileStorage) as InMemoryFileStorage;
    outbox = app.get(Mailer) as OutboxMailer;
    expect(outbox).toBeInstanceOf(OutboxMailer);
    expect(storage).toBeInstanceOf(InMemoryFileStorage);
    http = request(app.getHttpServer());
    csrf = (await http.get(`${P}/auth/csrf`).expect(200)).body
      .csrfToken as string;

    const courses = await prisma.course.findMany({
      where: { isActive: true },
      orderBy: { sort: 'asc' },
      take: 3,
      select: { slug: true },
    });
    expect(courses.length).toBe(3); // run `npm run db:seed` first
    [courseA, courseB, courseC] = courses.map((c) => c.slug) as [
      string,
      string,
      string,
    ];
    await prisma.course.create({
      data: {
        slug: inactiveSlug,
        name: 'Retired course',
        nameHi: 'पुराना कोर्स',
        category: 'BASIC',
        durationMonths: 1,
        fee: 100,
        description: 'Not offered any more',
        isActive: false,
      },
    });
    bankBefore = await prisma.setting.findUnique({
      where: { key: 'bank' },
      select: { value: true },
    });
    await prisma.setting.deleteMany({ where: { key: 'bank' } });

    admin = await staffAccount('admin', 'ADMIN');
    staff = await staffAccount('staff', 'STAFF');
  });

  afterAll(async () => {
    const students = { student: { user: { email: { startsWith: RUN } } } };
    const ids = (
      await prisma.admission.findMany({ where: students, select: { id: true } })
    ).map((a) => a.id);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.admission.deleteMany({ where: students });
    await prisma.course.deleteMany({ where: { slug: inactiveSlug } });
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.otpCode.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.rateLimit.deleteMany({
      where: {
        OR: [
          { key: { contains: IP_PREFIX } },
          { key: { startsWith: 'admission-apply:user:' } },
        ],
      },
    });
    await prisma.setting.deleteMany({ where: { key: 'bank' } });
    if (bankBefore)
      await prisma.setting.create({
        data: { key: 'bank', value: bankBefore.value as Prisma.InputJsonValue },
      });
    await app.close();
  });

  const expectError = (body: ApiError, code: ApiError['error']['code']) => {
    expect(body.error.code).toBe(code);
    expect(typeof body.error.message).toBe('string');
  };

  const post = (path: string, session?: string, withCsrf = true) => {
    const req = http
      .post(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set(
        'Cookie',
        [`vc_csrf=${csrf}`, ...(session ? [`vc_session=${session}`] : [])].join(
          '; ',
        ),
      );
    return withCsrf ? req.set('x-csrf-token', csrf) : req;
  };
  const get = (path: string, session?: string) =>
    http
      .get(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', session ? `vc_session=${session}` : '');

  /** Admin / staff accounts are created by the seed or the admin panel; here directly, then a real login. */
  async function staffAccount(
    tag: string,
    role: 'ADMIN' | 'STAFF',
  ): Promise<Account> {
    const email = emailOf(tag);
    await prisma.user.create({
      data: {
        email,
        role,
        passwordHash: await hashPassword(PASSWORD),
        emailVerifiedAt: new Date(),
      },
    });
    const res = await post('/auth/login')
      .send({ userId: email.toUpperCase(), password: PASSWORD })
      .expect(200);
    return { token: tokenOf(res), me: res.body as MeDto, email };
  }

  const lastCode = (email: string): string => {
    const mail = outbox.list(email)[0];
    if (!mail) throw new Error('no email in the outbox');
    return /code: (\d{6})/.exec(mail.text)![1]!;
  };

  async function signUp(tag: string): Promise<Account> {
    const email = emailOf(tag);
    const fields: Record<string, string> = {
      fullName: `Asha ${tag}`,
      fatherName: 'Ramesh Verma',
      motherName: 'Sunita Verma',
      dob: '2004-05-17',
      gender: 'FEMALE',
      mobile: '9876543210',
      email,
      address: 'Ward 4, Near Bus Stand',
      district: 'Bijnor',
      state: 'Uttar Pradesh',
      pincode: '246746',
      aadhaar: newAadhaar(),
      aadhaarConsent: 'on',
      password: PASSWORD,
      confirmPassword: PASSWORD,
    };
    let req = post('/auth/register');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    await req
      .attach('photo', PNG_1PX, {
        filename: 'me.png',
        contentType: 'image/png',
      })
      .expect(201);
    const res = await post('/auth/register/verify')
      .send({ email, code: lastCode(email) })
      .expect(200);
    return { token: tokenOf(res), me: res.body as MeDto, email };
  }

  const apply = (
    session: string,
    courseSlug: string,
    signature?: Buffer,
    qualification = 'Intermediate (12th), UP Board 2022',
  ) => {
    let req = post('/me/admissions', session)
      .field('courseSlug', courseSlug)
      .field('qualification', qualification);
    if (signature)
      req = req.attach('signature', signature, {
        filename: 'sign.png',
        contentType: 'image/png',
      });
    return req;
  };

  const countAdmissions = (email: string) =>
    prisma.admission.count({ where: { student: { user: { email } } } });

  describe('access control', () => {
    it('anonymous → 401 everywhere', async () => {
      for (const path of [
        '/me/admissions',
        `/me/admissions/${MISSING_ID}`,
        '/admin/admissions',
        `/admin/admissions/${MISSING_ID}`,
      ]) {
        expectError((await get(path).expect(401)).body, 'UNAUTHENTICATED');
      }
      await post('/me/admissions').send({}).expect(401);
      await post(`/admin/admissions/${MISSING_ID}/approve`)
        .send({})
        .expect(401);
      await post(`/admin/admissions/${MISSING_ID}/reject`)
        .send({ remarks: 'No reason' })
        .expect(401);
    });

    it('ADMIN and STAFF can log in; /auth/me returns their role', async () => {
      expect(admin.me).toMatchObject({ email: admin.email, role: 'ADMIN' });
      expect(admin.me.regNo).toBeUndefined();
      const me = await get('/auth/me', staff.token).expect(200);
      expect(me.body).toEqual({
        id: staff.me.id,
        email: staff.email,
        role: 'STAFF',
      });
    });

    it('a student gets 403 on admin routes; admin/staff get 403 on student routes', async () => {
      const s = await signUp('acl');
      for (const path of [
        '/admin/admissions',
        `/admin/admissions/${MISSING_ID}`,
      ])
        expectError((await get(path, s.token).expect(403)).body, 'FORBIDDEN');
      expectError(
        (
          await post(`/admin/admissions/${MISSING_ID}/approve`, s.token)
            .send({})
            .expect(403)
        ).body,
        'FORBIDDEN',
      );
      await get('/me/admissions', admin.token).expect(403);
      await apply(staff.token, courseA).expect(403);
    });

    it('writes without the CSRF header → 403 CSRF_FAILED', async () => {
      const s = await signUp('csrf');
      expectError(
        (
          await post('/me/admissions', s.token, false)
            .send({ courseSlug: courseA, qualification: 'Graduate' })
            .expect(403)
        ).body,
        'CSRF_FAILED',
      );
      expectError(
        (
          await post(
            `/admin/admissions/${MISSING_ID}/approve`,
            admin.token,
            false,
          )
            .send({})
            .expect(403)
        ).body,
        'CSRF_FAILED',
      );
      expect(await countAdmissions(s.email)).toBe(0);
    });
  });

  describe('student: apply, list, detail', () => {
    it('apply without a signature → 201 PENDING; list and detail', async () => {
      const s = await signUp('apply');
      const res = await apply(s.token, courseA).expect(201);
      const dto = res.body as AdmissionDto;
      expect(dto).toEqual({
        id: expect.any(String),
        admissionNo: expect.stringMatching(/^VCS\/ADM\/\d{4}\/\d{4,}$/),
        courseSlug: courseA,
        courseName: expect.any(String),
        status: 'PENDING',
        createdAt: expect.any(String),
      });
      expect(res.headers['cache-control']).toBe('no-store');

      const list = await get('/me/admissions', s.token).expect(200);
      expect(list.body).toEqual([dto]);

      const detail = (
        await get(`/me/admissions/${dto.id}`, s.token).expect(200)
      ).body as AdmissionDetailDto;
      const course = await prisma.course.findUniqueOrThrow({
        where: { slug: courseA },
      });
      expect(detail).toEqual({
        ...dto,
        qualification: 'Intermediate (12th), UP Board 2022',
        student: {
          regNo: s.me.regNo,
          fullName: 'Asha apply',
          fatherName: 'Ramesh Verma',
          motherName: 'Sunita Verma',
          dob: '2004-05-17',
          gender: 'FEMALE',
          mobile: '9876543210',
          email: s.email,
          address: 'Ward 4, Near Bus Stand',
          district: 'Bijnor',
          state: 'Uttar Pradesh',
          pincode: '246746',
          aadhaarMasked: expect.stringMatching(/^XXXX XXXX \d{4}$/),
          photoUrl: s.me.photoUrl,
        },
        course: {
          slug: courseA,
          name: course.name,
          nameHi: course.nameHi,
          durationMonths: course.durationMonths,
          fee: course.fee,
        },
      });
      expect(detail).not.toHaveProperty('signatureUrl');
      expect(detail).not.toHaveProperty('bank'); // no "bank" setting yet
    });

    it('JSON body works too; numbers are sequential', async () => {
      const s = await signUp('json');
      const a = (
        await post('/me/admissions', s.token)
          .send({ courseSlug: courseA, qualification: 'High School' })
          .expect(201)
      ).body as AdmissionDto;
      const b = (await apply(s.token, courseB).expect(201))
        .body as AdmissionDto;
      expect(Number(b.admissionNo.split('/').pop())).toBeGreaterThan(
        Number(a.admissionNo.split('/').pop()),
      );
      const list = (await get('/me/admissions', s.token).expect(200))
        .body as AdmissionDto[];
      expect(list.map((x) => x.id)).toEqual([b.id, a.id]); // newest first
    });

    it('with a signature: stored privately, detail has a signed URL', async () => {
      const s = await signUp('sign');
      const dto = (await apply(s.token, courseA, PNG_1PX).expect(201))
        .body as AdmissionDto;
      const row = await prisma.admission.findUniqueOrThrow({
        where: { id: dto.id },
      });
      expect(row.signatureKey).toMatch(/^vc\/signatures\//);
      expect(storage.files.get(row.signatureKey!)?.visibility).toBe('private');
      const detail = (
        await get(`/me/admissions/${dto.id}`, s.token).expect(200)
      ).body as AdmissionDetailDto;
      expect(detail.signatureUrl).toBe(`memory://signed/${row.signatureKey}`);
    });

    it('signature too big → 413, not an image → 415; nothing saved', async () => {
      const s = await signUp('badsign');
      const files = storage.files.size;
      const big = Buffer.concat([
        PNG_1PX,
        Buffer.alloc(UPLOAD_LIMITS.maxBytes + 1 - PNG_1PX.length),
      ]);
      expectError(
        (await apply(s.token, courseA, big).expect(413)).body,
        'PAYLOAD_TOO_LARGE',
      );
      expectError(
        (
          await apply(
            s.token,
            courseA,
            Buffer.from('plain text, not a png'),
          ).expect(415)
        ).body,
        'UNSUPPORTED_MEDIA',
      );
      expect(storage.files.size).toBe(files);
      expect(await countAdmissions(s.email)).toBe(0);
    });

    it('unknown or inactive course → 404; bad fields → 422', async () => {
      const s = await signUp('nocourse');
      expectError(
        (await apply(s.token, `${RUN}-nope`).expect(404)).body,
        'NOT_FOUND',
      );
      expectError(
        (await apply(s.token, inactiveSlug).expect(404)).body,
        'NOT_FOUND',
      );
      const bad = await post('/me/admissions', s.token)
        .send({ courseSlug: '', qualification: '' })
        .expect(422);
      expectError(bad.body, 'VALIDATION_FAILED');
      expect(Object.keys(bad.body.error.fields)).toEqual(
        expect.arrayContaining(['courseSlug', 'qualification']),
      );
      expect(await countAdmissions(s.email)).toBe(0);
    });

    it('second PENDING/APPROVED admission for the same course → 409; after a rejection → allowed', async () => {
      const s = await signUp('dup');
      const first = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      expectError((await apply(s.token, courseA).expect(409)).body, 'CONFLICT');
      await post(`/admin/admissions/${first.id}/approve`, admin.token)
        .send({})
        .expect(200);
      expectError((await apply(s.token, courseA).expect(409)).body, 'CONFLICT');

      const other = (await apply(s.token, courseB).expect(201))
        .body as AdmissionDto;
      await post(`/admin/admissions/${other.id}/reject`, admin.token)
        .send({ remarks: 'Batch full' })
        .expect(200);
      await apply(s.token, courseB).expect(201);
      expect(await countAdmissions(s.email)).toBe(3);
    });

    it('concurrent applications for one course: exactly one 201, the rest 409', async () => {
      const s = await signUp('race');
      const results = await Promise.all(
        Array.from({ length: 4 }, () => apply(s.token, courseC)),
      );
      const statuses = results.map((r) => r.status).sort((x, y) => x - y);
      expect(statuses).toEqual([201, 409, 409, 409]);
      expect(await countAdmissions(s.email)).toBe(1);
    });

    it('the database itself refuses a second active admission (partial unique index)', async () => {
      const s = await signUp('index');
      const dto = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      const row = await prisma.admission.findUniqueOrThrow({
        where: { id: dto.id },
      });
      const err = await prisma.admission
        .create({
          data: {
            admissionNo: `${RUN.slice(-12)}-x`,
            studentId: row.studentId,
            courseId: row.courseId,
            qualification: 'x',
            status: 'APPROVED',
          },
        })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(isUniqueViolation(err)).toBe(true);
      expect(isDuplicateActiveAdmission(err)).toBe(true); // what the service maps to 409
      // REJECTED and COMPLETED rows are outside the index.
      await prisma.admission.create({
        data: {
          admissionNo: `${RUN.slice(-12)}-y`,
          studentId: row.studentId,
          courseId: row.courseId,
          qualification: 'x',
          status: 'REJECTED',
        },
      });
    });

    it('IDOR: another student gets 404 for my admission and never sees it in a list', async () => {
      const a = await signUp('idor-a');
      const b = await signUp('idor-b');
      const dto = (await apply(a.token, courseA).expect(201))
        .body as AdmissionDto;
      expectError(
        (await get(`/me/admissions/${dto.id}`, b.token).expect(404)).body,
        'NOT_FOUND',
      );
      expect((await get('/me/admissions', b.token).expect(200)).body).toEqual(
        [],
      );
      await get(`/me/admissions/${MISSING_ID}`, a.token).expect(404);
      await get('/me/admissions/not-a-uuid', a.token).expect(404);
      await get(`/me/admissions/${dto.id}`, a.token).expect(200);
    });

    it('10 applications per hour per student → 429 with Retry-After', async () => {
      const s = await signUp('limit');
      await prisma.rateLimit.create({
        data: {
          key: `admission-apply:user:${s.me.id}`,
          windowStart: windowStart(new Date(), APPLY_RATE_LIMIT.windowSec),
          count: APPLY_RATE_LIMIT.limit,
        },
      });
      const res = await apply(s.token, courseA).expect(429);
      expectError(res.body, 'RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(await countAdmissions(s.email)).toBe(0);
    });

    it('bank details from the "bank" setting appear on the form data', async () => {
      const s = await signUp('bank');
      const dto = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      const bank = {
        accountName: 'Vishal Computers',
        bankName: 'State Bank of India',
        accountNo: '12345678901',
        ifsc: 'SBIN0000001',
        branch: 'Seohara',
      };
      await prisma.setting.create({ data: { key: 'bank', value: bank } });
      try {
        const detail = (
          await get(`/me/admissions/${dto.id}`, s.token).expect(200)
        ).body as AdmissionDetailDto;
        expect(detail.bank).toEqual(bank);
      } finally {
        await prisma.setting.deleteMany({ where: { key: 'bank' } });
      }
    });
  });

  describe('admin: list, detail, approve, reject', () => {
    it('list with status filter, search and pagination; detail', async () => {
      const s = await signUp('adminlist');
      const a = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      const b = (await apply(s.token, courseB).expect(201))
        .body as AdmissionDto;

      for (const q of [
        s.me.regNo!.toLowerCase(),
        s.email.toUpperCase(),
        'asha adminlist',
      ]) {
        const page = (
          await get(
            `/admin/admissions?q=${encodeURIComponent(q)}`,
            staff.token,
          ).expect(200)
        ).body as Paginated<AdminAdmissionRowDto>;
        expect(page.total).toBe(2);
        expect(page.items.map((x) => x.id)).toEqual([b.id, a.id]);
        expect(page.items[0]).toEqual({
          ...b,
          regNo: s.me.regNo,
          studentName: 'Asha adminlist',
          email: s.email,
          mobile: '9876543210',
        });
      }
      const byNo = (
        await get(
          `/admin/admissions?q=${encodeURIComponent(a.admissionNo)}`,
          admin.token,
        ).expect(200)
      ).body as Paginated<AdminAdmissionRowDto>;
      expect(byNo.items.map((x) => x.id)).toEqual([a.id]);

      const paged = (
        await get(
          `/admin/admissions?q=${s.me.regNo}&limit=1&page=2`,
          admin.token,
        ).expect(200)
      ).body as Paginated<AdminAdmissionRowDto>;
      expect(paged).toMatchObject({ page: 2, limit: 1, total: 2 });
      expect(paged.items.map((x) => x.id)).toEqual([a.id]);

      await post(`/admin/admissions/${a.id}/approve`, admin.token)
        .send({})
        .expect(200);
      const approved = (
        await get(
          `/admin/admissions?status=APPROVED&q=${s.me.regNo}`,
          admin.token,
        ).expect(200)
      ).body as Paginated<AdminAdmissionRowDto>;
      expect(approved.items.map((x) => x.id)).toEqual([a.id]);
      const defaults = (await get('/admin/admissions', admin.token).expect(200))
        .body as Paginated<AdminAdmissionRowDto>;
      expect(defaults).toMatchObject({ page: 1, limit: 20 });

      await get('/admin/admissions?status=NOPE', admin.token).expect(422);
      await get('/admin/admissions?limit=1000', admin.token).expect(422);

      const detail = (
        await get(`/admin/admissions/${b.id}`, staff.token).expect(200)
      ).body as AdmissionDetailDto;
      expect(detail).toMatchObject({
        id: b.id,
        status: 'PENDING',
        student: { regNo: s.me.regNo, email: s.email },
        course: { slug: courseB },
      });
      await get(`/admin/admissions/${MISSING_ID}`, admin.token).expect(404);
      await get('/admin/admissions/nope', admin.token).expect(404);
    });

    it('approve → 200; audit row, notification and email; a second decision → 409', async () => {
      const s = await signUp('approve');
      const dto = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      const res = await post(`/admin/admissions/${dto.id}/approve`, staff.token)
        .send({ remarks: 'Classes start Monday' })
        .expect(200);
      expect(res.body).toEqual({
        ...dto,
        status: 'APPROVED',
        remarks: 'Classes start Monday',
        reviewedAt: expect.any(String),
      });
      const row = await prisma.admission.findUniqueOrThrow({
        where: { id: dto.id },
      });
      expect(row.reviewedById).toBe(staff.me.id);

      const audit = await prisma.auditLog.findMany({
        where: { entity: 'admission', entityId: dto.id },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorId: staff.me.id,
        action: 'admission.approve',
        meta: { admissionNo: dto.admissionNo, from: 'PENDING', to: 'APPROVED' },
      });
      const notes = await prisma.notification.findMany({
        where: { student: { user: { email: s.email } } },
      });
      expect(notes).toHaveLength(1);
      expect(notes[0]!.title).toBe('Admission approved');
      expect(notes[0]!.body).toContain(dto.admissionNo);
      const mail = outbox.list(s.email)[0]!;
      expect(mail.subject).toBe(`Admission approved: ${dto.admissionNo}`);
      expect(mail.text).toContain('Classes start Monday');

      expectError(
        (
          await post(`/admin/admissions/${dto.id}/approve`, admin.token)
            .send({})
            .expect(409)
        ).body,
        'CONFLICT',
      );
      await post(`/admin/admissions/${dto.id}/reject`, admin.token)
        .send({ remarks: 'Changed my mind' })
        .expect(409);
      expect(await prisma.auditLog.count({ where: { entityId: dto.id } })).toBe(
        1,
      );

      // The student sees the decision.
      const mine = (await get(`/me/admissions/${dto.id}`, s.token).expect(200))
        .body as AdmissionDetailDto;
      expect(mine).toMatchObject({
        status: 'APPROVED',
        remarks: 'Classes start Monday',
      });
    });

    it('reject needs a reason (422); the student gets it by notification and email', async () => {
      const s = await signUp('reject');
      const dto = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      const bad = await post(`/admin/admissions/${dto.id}/reject`, admin.token)
        .send({})
        .expect(422);
      expect(bad.body.error.fields).toHaveProperty('remarks');
      const res = await post(`/admin/admissions/${dto.id}/reject`, admin.token)
        .send({ remarks: '  Photo is not clear  ' })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'REJECTED',
        remarks: 'Photo is not clear',
      });
      const mail = outbox.list(s.email)[0]!;
      expect(mail.subject).toBe(`Admission not approved: ${dto.admissionNo}`);
      expect(mail.text).toContain('Reason: Photo is not clear');
      const note = await prisma.notification.findFirstOrThrow({
        where: { student: { user: { email: s.email } } },
      });
      expect(note.body).toContain('Photo is not clear');
      expect(
        await prisma.auditLog.findFirst({ where: { entityId: dto.id } }),
      ).toMatchObject({ action: 'admission.reject', actorId: admin.me.id });
      await post(`/admin/admissions/${MISSING_ID}/reject`, admin.token)
        .send({ remarks: 'Not there' })
        .expect(404);
    });

    it('concurrent decisions: exactly one 200, the others 409; one audit row', async () => {
      const s = await signUp('concurrent');
      const dto = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      const results = await Promise.all([
        post(`/admin/admissions/${dto.id}/approve`, admin.token).send({}),
        post(`/admin/admissions/${dto.id}/reject`, staff.token).send({
          remarks: 'Race reject',
        }),
        post(`/admin/admissions/${dto.id}/approve`, staff.token).send({}),
        post(`/admin/admissions/${dto.id}/reject`, admin.token).send({
          remarks: 'Race reject 2',
        }),
      ]);
      const statuses = results.map((r) => r.status).sort((x, y) => x - y);
      expect(statuses).toEqual([200, 409, 409, 409]);
      const winner = results.find((r) => r.status === 200)!
        .body as AdmissionDto;
      const row = await prisma.admission.findUniqueOrThrow({
        where: { id: dto.id },
      });
      expect(row.status).toBe(winner.status);
      expect(await prisma.auditLog.count({ where: { entityId: dto.id } })).toBe(
        1,
      );
      expect(
        await prisma.notification.count({
          where: { student: { user: { email: s.email } } },
        }),
      ).toBe(1);
      expect(
        outbox.list(s.email).filter((m) => /Admission/.test(m.subject)),
      ).toHaveLength(1);
    });
  });

  describe('dashboard', () => {
    it('counts: total = not rejected, active = approved, completed = completed; latest admission', async () => {
      const s = await signUp('dashcount');
      const a = (await apply(s.token, courseA).expect(201))
        .body as AdmissionDto;
      const b = (await apply(s.token, courseB).expect(201))
        .body as AdmissionDto;
      const c = (await apply(s.token, courseC).expect(201))
        .body as AdmissionDto;
      await post(`/admin/admissions/${a.id}/approve`, admin.token)
        .send({})
        .expect(200);
      await post(`/admin/admissions/${b.id}/reject`, admin.token)
        .send({ remarks: 'Batch full' })
        .expect(200);
      // COMPLETED is set by the exam flow (Phase 4); here directly.
      const done = (await apply(s.token, courseB).expect(201))
        .body as AdmissionDto;
      await prisma.admission.update({
        where: { id: done.id },
        data: { status: 'COMPLETED' },
      });

      const dash = (await get('/me/dashboard', s.token).expect(200))
        .body as DashboardDto;
      expect(dash.counts).toEqual({
        totalCourses: 3, // a (approved), c (pending), done (completed); b rejected
        activeCourses: 1,
        completedCourses: 1,
        certificates: 0,
      });
      expect(dash.latestAdmission).toEqual({
        ...done,
        status: 'COMPLETED',
      });
      expect(c.status).toBe('PENDING');
    });
  });
});
