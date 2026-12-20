import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UPLOAD_LIMITS, type ApiError } from '@vc/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { FileStorage } from '../src/modules/files/file-storage.js';
import { InMemoryFileStorage } from '../src/modules/files/in-memory-file-storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const RUN = `e2e${Date.now().toString(36)}`;
const P = '/api/v1';
/** Every test gets its own client IP (documentation range) so rate-limit windows never leak between tests or runs. */
const IP_PREFIX = `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
let ipSeq = 0;
const nextIp = () => `${IP_PREFIX}::${(++ipSeq).toString(16)}`;

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('Phase 1 public endpoints (e2e, local Postgres)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let http: ReturnType<typeof request>;
  let storage: InMemoryFileStorage;
  let csrf: string;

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
    http = request(app.getHttpServer());
    csrf = (await http.get(`${P}/auth/csrf`).expect(200)).body
      .csrfToken as string;
  });

  afterAll(async () => {
    await prisma.enquiry.deleteMany({ where: { email: { startsWith: RUN } } });
    await prisma.stampOrder.deleteMany({
      where: { email: { startsWith: RUN } },
    });
    await prisma.rateLimit.deleteMany({
      where: { key: { contains: IP_PREFIX } },
    });
    await app.close();
  });

  const expectError = (body: ApiError, code: ApiError['error']['code']) => {
    expect(body.error.code).toBe(code);
    expect(typeof body.error.message).toBe('string');
  };

  /** POST with the CSRF cookie + header and a fresh client IP. */
  const post = (path: string, ip = nextIp()) =>
    http
      .post(`${P}${path}`)
      .set('X-Forwarded-For', ip)
      .set('Cookie', `vc_csrf=${csrf}`)
      .set('x-csrf-token', csrf);

  describe('POST /enquiries', () => {
    const valid = (tag: string) => ({
      name: 'Asha Verma',
      phone: '+91 98765 43210',
      email: `${RUN}-${tag}@example.test`,
      subject: 'Computer Education / Courses',
      message: 'When does the next Tally batch start?',
      website: '',
    });

    it('201 {ok:true} and stores the enquiry with a hashed IP', async () => {
      const ip = nextIp();
      const res = await post('/enquiries', ip).send(valid('ok')).expect(201);
      expect(res.body).toEqual({ ok: true });
      const row = await prisma.enquiry.findFirstOrThrow({
        where: { email: `${RUN}-ok@example.test` },
      });
      expect(row).toMatchObject({
        name: 'Asha Verma',
        phone: '9876543210',
        subject: 'COURSES',
        status: 'NEW',
      });
      expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.ipHash).not.toContain(ip);
    });

    it('422 VALIDATION_FAILED with fields', async () => {
      const res = await post('/enquiries')
        .send({
          ...valid('bad'),
          phone: '12345',
          email: 'nope',
          subject: 'Pizza',
        })
        .expect(422);
      expectError(res.body, 'VALIDATION_FAILED');
      expect(Object.keys(res.body.error.fields).sort()).toEqual([
        'email',
        'phone',
        'subject',
      ]);
    });

    it('honeypot filled → 201 {ok:true} but nothing is saved', async () => {
      const res = await post('/enquiries')
        .send({ ...valid('bot'), website: 'http://spam.example' })
        .expect(201);
      expect(res.body).toEqual({ ok: true });
      expect(
        await prisma.enquiry.count({
          where: { email: `${RUN}-bot@example.test` },
        }),
      ).toBe(0);
    });

    it('403 CSRF_FAILED without the CSRF header or cookie', async () => {
      const noHeader = await http
        .post(`${P}/enquiries`)
        .set('X-Forwarded-For', nextIp())
        .set('Cookie', `vc_csrf=${csrf}`)
        .send(valid('csrf'))
        .expect(403);
      expectError(noHeader.body, 'CSRF_FAILED');
      const nothing = await http
        .post(`${P}/enquiries`)
        .set('X-Forwarded-For', nextIp())
        .send(valid('csrf'))
        .expect(403);
      expectError(nothing.body, 'CSRF_FAILED');
      expect(
        await prisma.enquiry.count({
          where: { email: `${RUN}-csrf@example.test` },
        }),
      ).toBe(0);
    });

    it('429 RATE_LIMITED after 5 per 10 minutes from one IP', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i++) {
        await post('/enquiries', ip)
          .send(valid(`rl${i}`))
          .expect(201);
      }
      const res = await post('/enquiries', ip).send(valid('rl5')).expect(429);
      expectError(res.body, 'RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      // another IP is not affected
      await post('/enquiries').send(valid('rl-other')).expect(201);
    });
  });

  describe('POST /stamp-orders (multipart)', () => {
    const fields = (req: request.Test, tag: string) =>
      req
        .field('customerName', 'Ravi Kumar')
        .field('mobile', '9876543210')
        .field('email', `${RUN}-${tag}@example.test`)
        .field('stampType', 'Self-Inking Stamp')
        .field('size', '38 x 14 mm')
        .field('quantity', '2')
        .field('requiredText', 'RAVI KUMAR\nProprietor')
        .field('address', 'Main Market, Seohara');

    const keyCount = () => storage.files.size;

    it('without an image → 201 {orderNo}', async () => {
      const res = await fields(post('/stamp-orders'), 'noimg').expect(201);
      expect(res.body).toEqual({
        orderNo: expect.stringMatching(/^VCS\/STM\/\d{4}\/\d{4,}$/),
      });
      const row = await prisma.stampOrder.findUniqueOrThrow({
        where: { orderNo: res.body.orderNo },
      });
      expect(row).toMatchObject({
        customerName: 'Ravi Kumar',
        quantity: 2,
        status: 'NEW',
        referenceImageKey: null,
      });
    });

    it('with a real PNG → 201, stored as a private file under vc/stamp-orders', async () => {
      const res = await fields(post('/stamp-orders'), 'img')
        .attach('referenceImage', PNG_1PX, {
          filename: 'logo.png',
          contentType: 'image/png',
        })
        .expect(201);
      const row = await prisma.stampOrder.findUniqueOrThrow({
        where: { orderNo: res.body.orderNo },
      });
      expect(row.referenceImageKey).toMatch(
        /^vc\/stamp-orders\/[0-9a-f-]{36}$/,
      );
      const stored = storage.files.get(row.referenceImageKey!)!;
      expect(stored.visibility).toBe('private');
      expect(stored.mime).toBe('image/png');
      expect(stored.data.equals(PNG_1PX)).toBe(true);
    });

    it('order numbers increase', async () => {
      const a = (await fields(post('/stamp-orders'), 'seq1').expect(201)).body
        .orderNo as string;
      const b = (await fields(post('/stamp-orders'), 'seq2').expect(201)).body
        .orderNo as string;
      expect(Number(b.split('/').pop())).toBe(Number(a.split('/').pop()) + 1);
    });

    it('oversize image → 413 PAYLOAD_TOO_LARGE, nothing saved', async () => {
      const before = keyCount();
      const big = Buffer.concat([
        PNG_1PX,
        Buffer.alloc(UPLOAD_LIMITS.maxBytes + 1 - PNG_1PX.length),
      ]);
      const res = await fields(post('/stamp-orders'), 'big')
        .attach('referenceImage', big, {
          filename: 'big.png',
          contentType: 'image/png',
        })
        .expect(413);
      expectError(res.body, 'PAYLOAD_TOO_LARGE');
      expect(keyCount()).toBe(before);
      expect(
        await prisma.stampOrder.count({
          where: { email: `${RUN}-big@example.test` },
        }),
      ).toBe(0);
    });

    it('text bytes named .png → 415 UNSUPPORTED_MEDIA, nothing saved', async () => {
      const before = keyCount();
      const res = await fields(post('/stamp-orders'), 'fake')
        .attach('referenceImage', Buffer.from('definitely not an image'), {
          filename: 'fake.png',
          contentType: 'image/png',
        })
        .expect(415);
      expectError(res.body, 'UNSUPPORTED_MEDIA');
      expect(keyCount()).toBe(before);
      expect(
        await prisma.stampOrder.count({
          where: { email: `${RUN}-fake@example.test` },
        }),
      ).toBe(0);
    });

    it('422 with fields for invalid text fields', async () => {
      const res = await post('/stamp-orders')
        .field('customerName', 'R')
        .field('mobile', '123')
        .field('quantity', '0')
        .expect(422);
      expectError(res.body, 'VALIDATION_FAILED');
      expect(res.body.error.fields).toMatchObject({
        customerName: expect.any(String),
        mobile: expect.any(String),
        quantity: expect.any(String),
        stampType: expect.any(String),
        requiredText: expect.any(String),
        address: expect.any(String),
      });
    });

    it('honeypot filled → 201 with an order number, nothing saved', async () => {
      const res = await fields(post('/stamp-orders'), 'bot')
        .field('website', 'spam')
        .expect(201);
      expect(res.body.orderNo).toMatch(/^VCS\/STM\/\d{4}\/\d{4,}$/);
      expect(
        await prisma.stampOrder.count({
          where: { email: `${RUN}-bot@example.test` },
        }),
      ).toBe(0);
    });

    it('403 CSRF_FAILED without the CSRF token', async () => {
      const res = await fields(
        http.post(`${P}/stamp-orders`).set('X-Forwarded-For', nextIp()),
        'csrf',
      ).expect(403);
      expectError(res.body, 'CSRF_FAILED');
    });
  });

  describe('GET /gallery', () => {
    it('lists images by sort with public URLs and a 60 s cache', async () => {
      const rows = await Promise.all([
        prisma.galleryImage.create({
          data: {
            imageKey: `vc/gallery/${RUN}-b`,
            caption: `${RUN} B`,
            sort: -999,
          },
        }),
        prisma.galleryImage.create({
          data: {
            imageKey: `vc/gallery/${RUN}-a`,
            caption: `${RUN} A`,
            captionHi: 'कक्षा',
            sort: -1000,
          },
        }),
      ]);
      try {
        const res = await http.get(`${P}/gallery`).expect(200);
        expect(res.headers['cache-control']).toBe('public, max-age=60');
        const mine = (res.body as { caption: string }[]).filter((g) =>
          g.caption.startsWith(RUN),
        );
        expect(mine).toEqual([
          {
            id: rows[1].id,
            url: `memory://public/vc/gallery/${RUN}-a`,
            caption: `${RUN} A`,
            captionHi: 'कक्षा',
          },
          {
            id: rows[0].id,
            url: `memory://public/vc/gallery/${RUN}-b`,
            caption: `${RUN} B`,
          },
        ]);
      } finally {
        await prisma.galleryImage.deleteMany({
          where: { id: { in: rows.map((r) => r.id) } },
        });
      }
    });
  });

  describe('GET /settings/public', () => {
    it('returns only allow-listed, display-safe settings as strings', async () => {
      const secretKey = `${RUN}-bankAccount`;
      await prisma.setting.create({
        data: { key: secretKey, value: { account: '1234567890' } },
      });
      try {
        const res = await http.get(`${P}/settings/public`).expect(200);
        const body = res.body as Record<string, unknown>;
        expect(res.headers['cache-control']).toBe('public, max-age=60');
        for (const [k, v] of Object.entries(body)) {
          expect(k).toMatch(
            /^(phones|whatsapp|address(\.\w+)?|hours(\.\w+)?)$/,
          );
          expect(typeof v).toBe('string');
        }
        expect(JSON.stringify(body)).not.toMatch(
          /secret|password|token|apiKey|bank|1234567890/i,
        );
        expect(body).toMatchObject({
          phones: expect.stringContaining('9084569937'),
          whatsapp: expect.any(String),
          'address.full': expect.stringContaining('Seohara'),
          'hours.short': expect.any(String),
        });
      } finally {
        await prisma.setting.delete({ where: { key: secretKey } });
      }
    });
  });

  describe('GET /certificates/verify/:certNo', () => {
    it('422 VALIDATION_FAILED for a malformed ID', async () => {
      const res = await http
        .get(`${P}/certificates/verify/NOT-A-CERT`)
        .set('X-Forwarded-For', nextIp())
        .expect(422);
      expectError(res.body, 'VALIDATION_FAILED');
    });

    it('200 NOT_FOUND for a well-formed unknown ID (case-insensitive)', async () => {
      const res = await http
        .get(`${P}/certificates/verify/vcs-2026-zzzzzz`)
        .set('X-Forwarded-For', nextIp())
        .expect(200);
      expect(res.body).toEqual({ status: 'NOT_FOUND' });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('429 RATE_LIMITED after 30 lookups a minute from one IP', async () => {
      const ip = nextIp();
      const verify = () =>
        http
          .get(`${P}/certificates/verify/VCS-2026-ZZZZZZ`)
          .set('X-Forwarded-For', ip);
      await verify().expect(200);
      // Fill the rest of this IP's current window (avoids 30 round trips racing a minute boundary).
      await prisma.rateLimit.updateMany({
        where: { key: `cert-verify:ip:${ip}` },
        data: { count: 30 },
      });
      const res = await verify().expect(429);
      expectError(res.body, 'RATE_LIMITED');
    });
  });
});
