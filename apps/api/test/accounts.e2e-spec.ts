import { randomBytes, randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  REG_NO_PATTERN,
  type ApiError,
  type MeDto,
  type ProfileDto,
} from '@vc/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { FileStorage } from '../src/modules/files/file-storage.js';
import { InMemoryFileStorage } from '../src/modules/files/in-memory-file-storage.js';
import { Mailer, type MailMessage } from '../src/modules/mail/mailer.js';
import { OutboxMailer } from '../src/modules/mail/outbox-mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const RUN = `e2e${Date.now().toString(36)}`;
const P = '/api/v1';
/** Every request gets its own client IP (documentation range) so rate-limit windows never leak between tests. */
const IP_PREFIX = `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
let ipSeq = 0;
const nextIp = () => `${IP_PREFIX}::${(++ipSeq).toString(16)}`;

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PASSWORD = 'Secret123';

const emailOf = (tag: string) => `${RUN}-${tag}@example.test`;
/** Random valid Aadhaar (12 digits, first 2-9) so runs never collide. */
const newAadhaar = () =>
  `${randomInt(2, 10)}${String(randomInt(0, 1e11)).padStart(11, '0')}`;

const sessionCookie = (res: request.Response): string | undefined => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith('vc_session='));
};
const tokenOf = (res: request.Response): string => {
  const c = sessionCookie(res);
  if (!c) throw new Error('no session cookie');
  return c.split(';')[0]!.slice('vc_session='.length);
};

describe('Phase 2 accounts (e2e, local Postgres)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let storage: InMemoryFileStorage;
  let outbox: OutboxMailer;
  let csrf: string;
  /** Every JSON body this suite receives, to prove no full Aadhaar number ever leaves the API. */
  const seenBodies: string[] = [];
  const aadhaarsUsed: string[] = [];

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
    http = request(app.getHttpServer());
    csrf = (await http.get(`${P}/auth/csrf`).expect(200)).body
      .csrfToken as string;
  });

  afterAll(async () => {
    // Give background "forgot password" sends a moment to finish before closing the pool.
    await new Promise((r) => setTimeout(r, 200));
    await prisma.user.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.otpCode.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.rateLimit.deleteMany({
      where: { key: { contains: IP_PREFIX } },
    });
    await app.close();
  });

  const record = (res: request.Response) => {
    seenBodies.push(JSON.stringify(res.body ?? null));
    return res;
  };

  const expectError = (body: ApiError, code: ApiError['error']['code']) => {
    expect(body.error.code).toBe(code);
    expect(typeof body.error.message).toBe('string');
  };

  /** Request with the CSRF cookie + header, an optional session and a fresh client IP. */
  const send = (
    method: 'post' | 'patch',
    path: string,
    opts: { session?: string; ip?: string } = {},
  ) =>
    http[method](`${P}${path}`)
      .set('X-Forwarded-For', opts.ip ?? nextIp())
      .set(
        'Cookie',
        [
          `vc_csrf=${csrf}`,
          ...(opts.session ? [`vc_session=${opts.session}`] : []),
        ].join('; '),
      )
      .set('x-csrf-token', csrf);
  const post = (path: string, opts?: { session?: string; ip?: string }) =>
    send('post', path, opts);
  const get = (path: string, session?: string) =>
    http
      .get(`${P}${path}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', session ? `vc_session=${session}` : '');

  interface RegisterFields {
    [key: string]: string;
  }
  const registerFields = (
    tag: string,
    overrides: RegisterFields = {},
  ): RegisterFields => ({
    fullName: 'Asha Verma',
    fatherName: 'Ramesh Verma',
    motherName: 'Sunita Verma',
    dob: '2004-05-17',
    gender: 'FEMALE',
    mobile: '+91 98765 43210',
    email: emailOf(tag),
    address: 'Ward 4, Near Bus Stand',
    district: 'Bijnor',
    state: 'Uttar Pradesh',
    pincode: '246746',
    aadhaar: newAadhaar(),
    aadhaarConsent: 'on',
    password: PASSWORD,
    confirmPassword: PASSWORD,
    ...overrides,
  });

  const register = (fields: RegisterFields, photo: Buffer | null = PNG_1PX) => {
    if (/^\d{12}$/.test(fields.aadhaar ?? ''))
      aadhaarsUsed.push(fields.aadhaar!);
    let req = post('/auth/register');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    if (photo)
      req = req.attach('photo', photo, {
        filename: 'me.png',
        contentType: 'image/png',
      });
    return req;
  };

  const lastCode = (email: string): string => {
    const mail = outbox.list(email)[0];
    if (!mail) throw new Error('no email in the outbox');
    return /code: (\d{6})/.exec(mail.text)![1]!;
  };

  /** "Forgot password" sends in the background: wait for the email to appear. */
  const waitForEmail = async (email: string, subject: RegExp) => {
    for (let i = 0; i < 50; i++) {
      const mail = outbox.list(email).find((m) => subject.test(m.subject));
      if (mail) return mail;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('email did not arrive');
  };

  /** Register + verify; returns the session token, Reg No and the fields used. */
  const signUp = async (tag: string, overrides: RegisterFields = {}) => {
    const fields = registerFields(tag, overrides);
    await register(fields).expect(201);
    const res = record(
      await post('/auth/register/verify')
        .send({ email: fields.email, code: lastCode(fields.email!) })
        .expect(200),
    );
    return {
      fields,
      token: tokenOf(res),
      me: res.body as MeDto,
    };
  };

  /** Lets a new code be requested at once (moves the last code back past the resend interval). */
  const ageCodes = (email: string) =>
    prisma.otpCode.updateMany({
      where: { email },
      data: { createdAt: new Date(Date.now() - 61_000) },
    });

  describe('registration', () => {
    it('register → code from /dev/outbox → verify → session works → logout', async () => {
      const fields = registerFields('flow');
      const reg = record(await register(fields).expect(201));
      expect(reg.body).toEqual({
        email: fields.email,
        expiresInSec: 600,
        resendAfterSec: 60,
      });

      // Stored safely: no session yet, Aadhaar encrypted with a lookup hash, consent time, private photo.
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: fields.email },
        include: { student: true },
      });
      expect(user.emailVerifiedAt).toBeNull();
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user.student!.regNo).toBeNull();
      expect(user.student!.aadhaarEnc).not.toContain(fields.aadhaar);
      expect(user.student!.aadhaarLast4).toBe(fields.aadhaar!.slice(-4));
      expect(user.student!.aadhaarHash).toMatch(/^[0-9a-f]{64}$/);
      expect(user.student!.aadhaarConsentAt).toBeInstanceOf(Date);
      expect(user.student!.mobile).toBe('9876543210');
      expect(user.student!.photoKey).toMatch(/^vc\/students\//);
      expect(storage.files.has(user.student!.photoKey!)).toBe(true);
      const codeRow = await prisma.otpCode.findFirstOrThrow({
        where: { email: fields.email },
      });
      expect(codeRow.purpose).toBe('REGISTER');

      // The local outbox over HTTP (public GET, newest first).
      const box = await http
        .get(`${P}/dev/outbox`)
        .query({ to: fields.email!.toUpperCase() })
        .expect(200);
      expect(box.body).toHaveLength(1);
      expect(box.body[0]).toMatchObject({
        to: fields.email,
        subject: expect.stringMatching(/verification code/),
      });
      const code = /code: (\d{6})/.exec(box.body[0].text as string)![1]!;
      expect(codeRow.codeHash).not.toContain(code);

      const verified = record(
        await post('/auth/register/verify')
          .send({ email: fields.email!.toUpperCase(), code })
          .expect(200),
      );
      const me = verified.body as MeDto;
      expect(me).toEqual({
        id: user.id,
        email: fields.email,
        role: 'STUDENT',
        regNo: expect.stringMatching(REG_NO_PATTERN),
        fullName: 'Asha Verma',
        photoUrl: `memory://signed/${user.student!.photoKey}`,
      });
      const cookie = sessionCookie(verified)!;
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      const token = tokenOf(verified);

      const meRes = record(await get('/auth/me', token).expect(200));
      expect(meRes.body).toEqual(me);
      // The same code cannot be used twice.
      await post('/auth/register/verify')
        .send({ email: fields.email, code })
        .expect(422);

      const out = await post('/auth/logout', { session: token }).expect(200);
      expect(out.body).toEqual({ ok: true });
      expect(sessionCookie(out)).toMatch(/vc_session=;/);
      expect(sessionCookie(out)).toMatch(/Max-Age=0/);
      await get('/auth/me', token).expect(401);
    });

    it('422 with fields for bad input and a missing photo; consent accepts "true"', async () => {
      const res = await register(
        registerFields('bad', {
          mobile: '123',
          aadhaar: '1234',
          aadhaarConsent: 'false',
          confirmPassword: 'Other123',
        }),
        null,
      ).expect(422);
      expectError(res.body, 'VALIDATION_FAILED');
      expect(Object.keys(res.body.error.fields).sort()).toEqual([
        'aadhaar',
        'aadhaarConsent',
        'mobile',
        'photo',
      ]);
      await register(
        registerFields('consent-true', { aadhaarConsent: 'true' }),
      ).expect(201);
    });

    it('415 for a photo that is not an image, 403 without CSRF', async () => {
      const res = await register(
        registerFields('notimg'),
        Buffer.from('%PDF-1.4 not an image'),
      ).expect(415);
      expectError(res.body, 'UNSUPPORTED_MEDIA');
      expect(
        await prisma.user.count({ where: { email: emailOf('notimg') } }),
      ).toBe(0);
      const noCsrf = await http
        .post(`${P}/auth/register`)
        .set('X-Forwarded-For', nextIp())
        .field('email', emailOf('nocsrf'))
        .expect(403);
      expectError(noCsrf.body, 'CSRF_FAILED');
    });

    it('409 on fields.email when the email already has a verified account', async () => {
      const { fields } = await signUp('dup');
      const res = await register(registerFields('dup')).expect(409);
      expectError(res.body, 'CONFLICT');
      expect(res.body.error.fields.email).toBeDefined();
      expect(
        (
          await prisma.student.findFirstOrThrow({
            where: { user: { email: fields.email } },
          })
        ).fullName,
      ).toBe('Asha Verma');
    });

    it('409 on fields.aadhaar when a verified student already has that Aadhaar', async () => {
      const { fields } = await signUp('aad1');
      const res = await register(
        registerFields('aad2', { aadhaar: fields.aadhaar! }),
      ).expect(409);
      expect(res.body.error.fields.aadhaar).toBeDefined();
    });

    it('re-registering a pending email replaces its data, password and photo', async () => {
      const first = registerFields('pending');
      await register(first).expect(201);
      const before = await prisma.student.findFirstOrThrow({
        where: { user: { email: first.email } },
      });
      const code = lastCode(first.email!);

      const second = registerFields('pending', {
        fullName: 'Asha Kumari',
        password: 'Newpass456',
        confirmPassword: 'Newpass456',
      });
      const res = await register(second).expect(201);
      // A code was sent seconds ago: it stays valid and no second email goes out.
      expect(res.body.resendAfterSec).toBeGreaterThan(0);
      expect(res.body.resendAfterSec).toBeLessThanOrEqual(60);
      expect(outbox.list(first.email)).toHaveLength(1);

      expect(await prisma.user.count({ where: { email: first.email } })).toBe(
        1,
      );
      const after = await prisma.student.findFirstOrThrow({
        where: { user: { email: first.email } },
      });
      expect(after.id).toBe(before.id);
      expect(after.fullName).toBe('Asha Kumari');
      expect(after.aadhaarLast4).toBe(second.aadhaar!.slice(-4));
      expect(after.photoKey).not.toBe(before.photoKey);
      expect(storage.files.has(before.photoKey!)).toBe(false);
      expect(storage.files.has(after.photoKey!)).toBe(true);

      await post('/auth/register/verify')
        .send({ email: first.email, code })
        .expect(200);
      // Only the new password works.
      await post('/auth/login')
        .send({ userId: first.email, password: PASSWORD })
        .expect(401);
      await post('/auth/login')
        .send({ userId: first.email, password: 'Newpass456' })
        .expect(200);
    });

    it('wrong code → 422 fields.code; the 5th wrong try kills the code', async () => {
      const fields = registerFields('wrong');
      await register(fields).expect(201);
      const code = lastCode(fields.email!);
      const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
      for (let i = 1; i <= 4; i++) {
        const res = await post('/auth/register/verify')
          .send({ email: fields.email, code: wrong })
          .expect(422);
        expectError(res.body, 'VALIDATION_FAILED');
        expect(res.body.error.fields.code).toMatch(/not correct/);
      }
      const fifth = await post('/auth/register/verify')
        .send({ email: fields.email, code: wrong })
        .expect(422);
      expect(fifth.body.error.fields.code).toMatch(/request a new code/);
      const right = await post('/auth/register/verify')
        .send({ email: fields.email, code })
        .expect(422);
      expect(right.body.error.fields.code).toMatch(/request a new code/);
      expect(sessionCookie(right)).toBeUndefined();

      // A new code (after the resend interval) works.
      await ageCodes(fields.email!);
      await post('/auth/register/resend')
        .send({ email: fields.email })
        .expect(200);
      await post('/auth/register/verify')
        .send({ email: fields.email, code: lastCode(fields.email!) })
        .expect(200);
    });

    it('resend: 429 with Retry-After within 60 s; same 200 shape for unknown/verified emails', async () => {
      const fields = registerFields('resend');
      await register(fields).expect(201);
      const early = await post('/auth/register/resend')
        .send({ email: fields.email })
        .expect(429);
      expectError(early.body, 'RATE_LIMITED');
      expect(Number(early.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(early.headers['retry-after'])).toBeLessThanOrEqual(60);

      await ageCodes(fields.email!);
      const oldCode = lastCode(fields.email!);
      const ok = await post('/auth/register/resend')
        .send({ email: fields.email })
        .expect(200);
      expect(ok.body).toEqual({
        email: fields.email,
        expiresInSec: 600,
        resendAfterSec: 60,
      });
      expect(outbox.list(fields.email)).toHaveLength(2);
      const newCode = lastCode(fields.email!);
      if (newCode !== oldCode)
        await post('/auth/register/verify')
          .send({ email: fields.email, code: oldCode })
          .expect(422); // only the newest code is valid

      const unknown = await post('/auth/register/resend')
        .send({ email: emailOf('nobody') })
        .expect(200);
      expect(unknown.body).toEqual({
        email: emailOf('nobody'),
        expiresInSec: 600,
        resendAfterSec: 60,
      });
      expect(outbox.list(emailOf('nobody'))).toHaveLength(0);
    });
  });

  describe('login and lockout', () => {
    it('logs in by email or Reg No (case-insensitive); remember → persistent cookie', async () => {
      const { fields, me } = await signUp('login');
      const byEmail = record(
        await post('/auth/login')
          .send({
            userId: ` ${fields.email!.toUpperCase()} `,
            password: PASSWORD,
          })
          .expect(200),
      );
      expect(byEmail.body).toEqual(me);
      expect(sessionCookie(byEmail)).not.toMatch(/Expires=/i);

      const byRegNo = await post('/auth/login')
        .send({
          userId: me.regNo!.toLowerCase(),
          password: PASSWORD,
          remember: true,
        })
        .expect(200);
      expect(byRegNo.body.regNo).toBe(me.regNo);
      expect(sessionCookie(byRegNo)).toMatch(/Expires=/i);
      const session = await prisma.session.findFirstOrThrow({
        where: { userId: me.id, remember: true },
      });
      expect(session.expiresAt.getTime() - Date.now()).toBeGreaterThan(
        29 * 86_400_000,
      );
      await get('/auth/me', tokenOf(byRegNo)).expect(200);
    });

    it('same 401 for unknown user, wrong password and unverified email', async () => {
      const pending = registerFields('unverified');
      await register(pending).expect(201);
      const { fields } = await signUp('creds');
      const messages = new Set<string>();
      for (const body of [
        { userId: emailOf('ghost'), password: PASSWORD },
        { userId: 'VCS26-999999', password: PASSWORD },
        { userId: fields.email, password: 'Wrong1234' },
        { userId: pending.email, password: PASSWORD },
      ]) {
        const res = await post('/auth/login').send(body).expect(401);
        expectError(res.body, 'UNAUTHENTICATED');
        messages.add(res.body.error.message as string);
      }
      expect(messages.size).toBe(1);
    });

    it('5 wrong passwords → 401 ×5, then 429 locked (even with the right password)', async () => {
      const { fields } = await signUp('lock');
      const ip = nextIp();
      for (let i = 1; i <= 5; i++) {
        await post('/auth/login', { ip })
          .send({ userId: fields.email, password: `Wrong${i}234` })
          .expect(401);
      }
      const locked = await post('/auth/login', { ip })
        .send({ userId: fields.email, password: PASSWORD })
        .expect(429);
      expectError(locked.body, 'RATE_LIMITED');
      const retry = Number(locked.headers['retry-after']);
      expect(retry).toBeGreaterThan(14 * 60);
      expect(retry).toBeLessThanOrEqual(15 * 60);
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: fields.email },
      });
      expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

      // After the lock ends the right password works and the counter is reset.
      await prisma.user.update({
        where: { id: user.id },
        data: { lockedUntil: new Date(Date.now() - 1000) },
      });
      await post('/auth/login')
        .send({ userId: fields.email, password: PASSWORD })
        .expect(200);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
          .failedLogins,
      ).toBe(0);
    });

    it('a successful login resets the failure count', async () => {
      const { fields } = await signUp('reset-count');
      for (let i = 0; i < 4; i++)
        await post('/auth/login')
          .send({ userId: fields.email, password: 'Wrong1234' })
          .expect(401);
      await post('/auth/login')
        .send({ userId: fields.email, password: PASSWORD })
        .expect(200);
      await post('/auth/login')
        .send({ userId: fields.email, password: 'Wrong1234' })
        .expect(401); // a 5th failure overall, but only the 1st in a row
      await post('/auth/login')
        .send({ userId: fields.email, password: PASSWORD })
        .expect(200);
    });
  });

  describe('forgot password', () => {
    it('forgot → verify → reset ends every old session; no enumeration', async () => {
      const { fields, token } = await signUp('forgot');
      const second = tokenOf(
        await post('/auth/login')
          .send({ userId: fields.email, password: PASSWORD })
          .expect(200),
      );

      const unknown = await post('/auth/password/forgot')
        .send({ email: emailOf('nobody2') })
        .expect(200);
      expect(unknown.body).toEqual({ ok: true });

      const known = await post('/auth/password/forgot')
        .send({ email: fields.email })
        .expect(200);
      expect(known.body).toEqual({ ok: true });
      const mail = await waitForEmail(fields.email!, /password reset code/);
      const code = /code: (\d{6})/.exec(mail.text)![1]!;
      expect(outbox.list(emailOf('nobody2'))).toHaveLength(0);

      // A second request inside 60 s is still 200 but sends nothing.
      await post('/auth/password/forgot')
        .send({ email: fields.email })
        .expect(200);
      await new Promise((r) => setTimeout(r, 100));
      expect(
        outbox.list(fields.email).filter((m) => /reset code/.test(m.subject)),
      ).toHaveLength(1);

      const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
      const bad = await post('/auth/password/verify')
        .send({ email: fields.email, code: wrong })
        .expect(422);
      expect(bad.body.error.fields.code).toBeDefined();
      await post('/auth/password/verify')
        .send({ email: fields.email, code })
        .expect(200);
      // verify does not use the code up
      const reset = await post('/auth/password/reset')
        .send({
          email: fields.email,
          code,
          password: 'Brandnew789',
          confirmPassword: 'Brandnew789',
        })
        .expect(200);
      expect(reset.body).toEqual({ ok: true });

      await get('/auth/me', token).expect(401);
      await get('/auth/me', second).expect(401);
      await post('/auth/password/reset')
        .send({
          email: fields.email,
          code,
          password: 'Again12345',
          confirmPassword: 'Again12345',
        })
        .expect(422); // used up
      await post('/auth/login')
        .send({ userId: fields.email, password: PASSWORD })
        .expect(401);
      await post('/auth/login')
        .send({ userId: fields.email, password: 'Brandnew789' })
        .expect(200);
      expect(outbox.list(fields.email)[0]!.subject).toMatch(
        /password was changed/,
      );
    });

    it('unverified accounts get no reset code', async () => {
      const pending = registerFields('forgot-pending');
      await register(pending).expect(201);
      await post('/auth/password/forgot')
        .send({ email: pending.email })
        .expect(200);
      await new Promise((r) => setTimeout(r, 150));
      expect(
        outbox.list(pending.email).filter((m) => /reset/.test(m.subject)),
      ).toHaveLength(0);
    });
  });

  describe('student area (/me)', () => {
    it('401 without a session on every /me route', async () => {
      for (const path of ['/me/profile', '/me/dashboard']) {
        const res = await get(path).expect(401);
        expectError(res.body, 'UNAUTHENTICATED');
      }
      await send('patch', '/me/profile').send({}).expect(401);
      await post('/me/photo').expect(401);
      await post('/me/password').send({}).expect(401);
    });

    it('GET/PATCH profile; PATCH needs CSRF', async () => {
      const { fields, token, me } = await signUp('profile');
      const res = record(await get('/me/profile', token).expect(200));
      const profile = res.body as ProfileDto;
      expect(profile).toEqual({
        regNo: me.regNo,
        email: fields.email,
        fullName: 'Asha Verma',
        fatherName: 'Ramesh Verma',
        motherName: 'Sunita Verma',
        dob: '2004-05-17',
        gender: 'FEMALE',
        mobile: '9876543210',
        address: 'Ward 4, Near Bus Stand',
        district: 'Bijnor',
        state: 'Uttar Pradesh',
        pincode: '246746',
        aadhaarMasked: `XXXX XXXX ${fields.aadhaar!.slice(-4)}`,
        photoUrl: me.photoUrl,
        createdAt: expect.any(String),
      });
      expect(res.headers['cache-control']).toBe('no-store');

      const update = {
        fullName: 'Asha V.',
        fatherName: 'Ramesh Verma',
        dob: '2004-05-18',
        gender: 'FEMALE',
        mobile: '9123456780',
        address: 'New address',
        district: 'Moradabad',
      };
      const patched = record(
        await send('patch', '/me/profile', { session: token })
          .send(update)
          .expect(200),
      );
      expect(patched.body).toMatchObject({ ...update, state: 'Uttar Pradesh' });
      expect(patched.body.motherName).toBeUndefined();

      const invalid = await send('patch', '/me/profile', { session: token })
        .send({ ...update, mobile: '12' })
        .expect(422);
      expect(invalid.body.error.fields.mobile).toBeDefined();

      const noCsrf = await http
        .patch(`${P}/me/profile`)
        .set('X-Forwarded-For', nextIp())
        .set('Cookie', `vc_session=${token}`)
        .send(update)
        .expect(403);
      expectError(noCsrf.body, 'CSRF_FAILED');
    });

    it('dashboard: zero counts and the profile summary', async () => {
      const { fields, token, me } = await signUp('dash');
      const res = record(await get('/me/dashboard', token).expect(200));
      expect(res.body).toEqual({
        counts: {
          totalCourses: 0,
          activeCourses: 0,
          completedCourses: 0,
          certificates: 0,
        },
        profile: {
          regNo: me.regNo,
          fullName: 'Asha Verma',
          email: fields.email,
          mobile: '9876543210',
          photoUrl: me.photoUrl,
          aadhaarMasked: `XXXX XXXX ${fields.aadhaar!.slice(-4)}`,
        },
        unreadNotifications: 0, // Phase 6
      });
    });

    it('IDOR: /me only ever uses the session, never ids in the request', async () => {
      const a = await signUp('idor-a');
      const b = await signUp('idor-b');
      const res = await get(
        `/me/profile?regNo=${a.me.regNo}&userId=${a.me.id}&email=${a.fields.email}`,
        b.token,
      ).expect(200);
      expect(res.body.regNo).toBe(b.me.regNo);
      expect(res.body.email).toBe(b.fields.email);
      // A body with someone else's identifiers changes only the caller's record.
      await send('patch', '/me/profile', { session: b.token })
        .send({
          id: a.me.id,
          userId: a.me.id,
          regNo: a.me.regNo,
          email: a.fields.email,
          fullName: 'Changed By B',
          fatherName: 'X Y',
          dob: '2000-01-01',
          gender: 'MALE',
          mobile: '9000000000',
          address: 'B',
          district: 'B',
        })
        .expect(200);
      const aProfile = await get('/me/profile', a.token).expect(200);
      expect(aProfile.body.fullName).toBe('Asha Verma');
      const bProfile = await get('/me/profile', b.token).expect(200);
      expect(bProfile.body).toMatchObject({
        fullName: 'Changed By B',
        email: b.fields.email,
        regNo: b.me.regNo,
      });
    });

    it('photo replace: new private photo, old one deleted; 415 / 422 for bad uploads', async () => {
      const { token } = await signUp('photo');
      const before = await prisma.student.findFirstOrThrow({
        where: { user: { email: emailOf('photo') } },
      });
      const res = await post('/me/photo', { session: token })
        .attach('photo', PNG_1PX, {
          filename: 'new.png',
          contentType: 'image/png',
        })
        .expect(200);
      const after = await prisma.student.findFirstOrThrow({
        where: { id: before.id },
      });
      expect(res.body).toEqual({
        photoUrl: `memory://signed/${after.photoKey}`,
      });
      expect(after.photoKey).not.toBe(before.photoKey);
      expect(storage.files.has(before.photoKey!)).toBe(false);
      expect(storage.files.get(after.photoKey!)?.visibility).toBe('private');

      const notImage = await post('/me/photo', { session: token })
        .attach('photo', Buffer.from('GIF89a........'), {
          filename: 'x.png',
          contentType: 'image/png',
        })
        .expect(415);
      expectError(notImage.body, 'UNSUPPORTED_MEDIA');
      const missing = await post('/me/photo', { session: token }).expect(422);
      expect(missing.body.error.fields.photo).toBeDefined();
      const big = Buffer.concat([PNG_1PX, Buffer.alloc(2 * 1024 * 1024)]);
      const tooBig = await post('/me/photo', { session: token })
        .attach('photo', big, { filename: 'big.png', contentType: 'image/png' })
        .expect(413);
      expectError(tooBig.body, 'PAYLOAD_TOO_LARGE');
      expect(
        (await prisma.student.findFirstOrThrow({ where: { id: before.id } }))
          .photoKey,
      ).toBe(after.photoKey);
    });

    it('change password: checks the current one, ends other sessions, rotates this one', async () => {
      const { fields, token } = await signUp('chpw');
      const other = tokenOf(
        await post('/auth/login')
          .send({ userId: fields.email, password: PASSWORD })
          .expect(200),
      );
      const wrong = await post('/me/password', { session: token })
        .send({
          current: 'Nope12345',
          next: 'Changed123',
          confirm: 'Changed123',
        })
        .expect(422);
      expect(wrong.body.error.fields.current).toBeDefined();
      const mismatch = await post('/me/password', { session: token })
        .send({ current: PASSWORD, next: 'Changed123', confirm: 'Changed124' })
        .expect(422);
      expect(mismatch.body.error.fields.confirm).toBeDefined();

      const ok = await post('/me/password', { session: token })
        .send({ current: PASSWORD, next: 'Changed123', confirm: 'Changed123' })
        .expect(200);
      expect(ok.body).toEqual({ ok: true });
      const rotated = tokenOf(ok);
      expect(rotated).not.toBe(token);
      await get('/auth/me', rotated).expect(200);
      await get('/auth/me', token).expect(401);
      await get('/auth/me', other).expect(401);
      expect(outbox.list(fields.email)[0]!.subject).toMatch(
        /password was changed/,
      );
      await post('/auth/login')
        .send({ userId: fields.email, password: 'Changed123' })
        .expect(200);
    });

    it('the full Aadhaar number never appears in any response', () => {
      expect(seenBodies.length).toBeGreaterThan(10);
      const all = seenBodies.join('\n');
      for (const aadhaar of aadhaarsUsed) {
        expect(all).not.toContain(aadhaar);
        expect(all).not.toContain(aadhaar.replace(/(\d{4})(?=\d)/g, '$1 '));
      }
      expect(all).toContain('XXXX XXXX ');
    });
  });

  describe('GET /dev/outbox with a real driver', () => {
    it('is 404 when MAIL_DRIVER is not outbox', async () => {
      class FakeBrevo extends Mailer {
        readonly driver = 'brevo' as const;
        send(_m: MailMessage): Promise<void> {
          return Promise.resolve();
        }
      }
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(Mailer)
        .useValue(new FakeBrevo())
        .compile();
      const other = moduleRef.createNestApplication({
        bodyParser: false,
        logger: ['error'],
      });
      configureApp(other);
      await other.init();
      try {
        const res = await request(other.getHttpServer())
          .get(`${P}/dev/outbox`)
          .set('X-Forwarded-For', nextIp())
          .expect(404);
        expectError(res.body, 'NOT_FOUND');
        const health = await request(other.getHttpServer())
          .get(`${P}/health`)
          .expect(200);
        expect(health.body.mailLocal).toBe(false);
      } finally {
        await other.close();
      }
    });
  });
});
