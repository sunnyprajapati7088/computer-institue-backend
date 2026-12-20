import { UPLOAD_LIMITS } from '@vc/shared';
import type { AuthUser } from '../../common/auth-user.js';
import type { AadhaarCryptoService } from '../../common/crypto/aadhaar-crypto.service.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { IdGeneratorService } from '../../common/ids/id-generator.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import { FilesService } from '../files/files.service.js';
import { InMemoryFileStorage } from '../files/in-memory-file-storage.js';
import type { MailService } from '../mail/mail.service.js';
import type { ExamsService } from '../exams/exams.service.js';
import type { CertificatesService } from '../certificates/certificates.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import {
  AdmissionsService,
  isDuplicateActiveAdmission,
} from './admissions.service.js';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const ID = '0190f5c2-7a3b-7c11-8d2e-123456789abc';
const student: AuthUser = {
  id: 'u1',
  email: 's@example.test',
  role: 'STUDENT',
  sessionId: 's1',
};
const admin: AuthUser = {
  id: 'a1',
  email: 'a@example.test',
  role: 'ADMIN',
  sessionId: 's2',
};
const summary = {
  id: ID,
  admissionNo: 'VCS/ADM/2026/0007',
  status: 'PENDING',
  createdAt: new Date('2026-12-18T00:00:00Z'),
  remarks: null,
  reviewedAt: null,
  course: { slug: 'dca', name: 'DCA' },
};

const uniqueError = (target: string) =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target },
  });

function setup() {
  const db = {
    student: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: 'st1', regNo: 'VCS26-000001' }),
    },
    course: {
      findUnique: vi.fn().mockResolvedValue({ id: 'c1', isActive: true }),
    },
    admission: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(summary),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        ...summary,
        status: 'APPROVED',
        studentId: 'st1',
        student: { user: { email: 's@example.test' } },
      }),
    },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) =>
    fn(db),
  );
  const storage = new InMemoryFileStorage();
  const files = new FilesService(storage);
  const ids = {
    nextAdmissionNo: vi.fn().mockResolvedValue('VCS/ADM/2026/0007'),
  };
  const audit = { log: vi.fn().mockResolvedValue(undefined) };
  const notifications = { create: vi.fn().mockResolvedValue(undefined) };
  const mail = { sendAdmissionDecision: vi.fn().mockResolvedValue(true) };
  const exams = { summaryForAdmission: vi.fn().mockResolvedValue(undefined) };
  const certificates = { forAdmission: vi.fn().mockResolvedValue(undefined) };
  const service = new AdmissionsService(
    db as unknown as PrismaService,
    ids as unknown as IdGeneratorService,
    files,
    { mask: (l: string) => `XXXX XXXX ${l}` } as AadhaarCryptoService,
    audit as unknown as AuditService,
    notifications as unknown as NotificationsService,
    mail as unknown as MailService,
    exams as unknown as ExamsService,
    certificates as unknown as CertificatesService,
  );
  return { service, db, storage, ids, audit, notifications, mail };
}

const codeOf = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiException);
  return ((err as ApiException).getResponse() as { error: { code: string } })
    .error.code;
};

const input = { courseSlug: 'dca', qualification: 'Intermediate (12th)' };

describe('AdmissionsService.apply', () => {
  it('creates a PENDING admission with a number from the transaction client', async () => {
    const { service, db, ids } = setup();
    const dto = await service.apply(student, input, undefined);
    expect(dto).toMatchObject({
      admissionNo: 'VCS/ADM/2026/0007',
      status: 'PENDING',
    });
    expect(ids.nextAdmissionNo).toHaveBeenCalledWith(db);
    expect(db.admission.create.mock.calls[0]![0].data).toMatchObject({
      studentId: 'st1',
      courseId: 'c1',
      signatureKey: null,
    });
  });

  it('unknown or inactive course → 404', async () => {
    const { service, db } = setup();
    db.course.findUnique.mockResolvedValueOnce(null);
    expect(await codeOf(service.apply(student, input, undefined))).toBe(
      'NOT_FOUND',
    );
    db.course.findUnique.mockResolvedValueOnce({ id: 'c1', isActive: false });
    expect(await codeOf(service.apply(student, input, undefined))).toBe(
      'NOT_FOUND',
    );
    expect(db.admission.create).not.toHaveBeenCalled();
  });

  it('existing PENDING/APPROVED admission → 409 before any upload', async () => {
    const { service, db, storage } = setup();
    db.admission.findFirst.mockResolvedValueOnce({ id: 'x' });
    const file = { buffer: PNG_1PX, size: PNG_1PX.length };
    expect(await codeOf(service.apply(student, input, file))).toBe('CONFLICT');
    expect(db.admission.findFirst.mock.calls[0]![0].where.status).toEqual({
      in: ['PENDING', 'APPROVED'],
    });
    expect(storage.files.size).toBe(0);
  });

  it('race lost on the partial unique index → 409 and the stored signature is deleted', async () => {
    const { service, db, storage } = setup();
    db.admission.create.mockRejectedValueOnce(
      uniqueError('admissions_active_student_course_key'),
    );
    const file = { buffer: PNG_1PX, size: PNG_1PX.length };
    expect(await codeOf(service.apply(student, input, file))).toBe('CONFLICT');
    expect(storage.files.size).toBe(0);
  });

  it('signature is checked first: too big → 413, not an image → 415 (no DB work)', async () => {
    const { service, db } = setup();
    const big = Buffer.alloc(UPLOAD_LIMITS.maxBytes + 1);
    expect(
      await codeOf(
        service.apply(student, input, { buffer: big, size: big.length }),
      ),
    ).toBe('PAYLOAD_TOO_LARGE');
    const txt = Buffer.from('not an image at all');
    expect(
      await codeOf(
        service.apply(student, input, { buffer: txt, size: txt.length }),
      ),
    ).toBe('UNSUPPORTED_MEDIA');
    expect(db.course.findUnique).not.toHaveBeenCalled();
  });

  it('stores the signature privately under vc/signatures', async () => {
    const { service, db, storage } = setup();
    await service.apply(student, input, {
      buffer: PNG_1PX,
      size: PNG_1PX.length,
    });
    const key = db.admission.create.mock.calls[0]![0].data
      .signatureKey as string;
    expect(key).toMatch(/^vc\/signatures\//);
    expect(storage.files.get(key)?.visibility).toBe('private');
  });
});

describe('isDuplicateActiveAdmission', () => {
  it('matches the active-admission index but not the admission number', () => {
    expect(
      isDuplicateActiveAdmission(
        uniqueError('admissions_active_student_course_key'),
      ),
    ).toBe(true);
    expect(isDuplicateActiveAdmission(uniqueError('admission_no'))).toBe(false);
    expect(isDuplicateActiveAdmission(new Error('x'))).toBe(false);
  });
});

describe('AdmissionsService.detailMine', () => {
  it('scopes the lookup to the current student; non-UUID ids are 404 without a query', async () => {
    const { service, db } = setup();
    db.admission.findFirst.mockResolvedValueOnce(null);
    expect(await codeOf(service.detailMine(student, ID))).toBe('NOT_FOUND');
    expect(db.admission.findFirst.mock.calls[0]![0].where).toEqual({
      id: ID,
      studentId: 'st1',
    });
    expect(await codeOf(service.detailMine(student, 'abc'))).toBe('NOT_FOUND');
    expect(db.admission.findFirst).toHaveBeenCalledTimes(1);
  });
});

describe('AdmissionsService.decide', () => {
  it('conditional update on PENDING, audit + notification in the transaction, then email', async () => {
    const { service, db, audit, notifications, mail } = setup();
    const dto = await service.decide(admin, ID, 'APPROVED', '  ', '10.0.0.1');
    expect(db.admission.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: ID, status: 'PENDING' },
      data: { status: 'APPROVED', remarks: null, reviewedById: 'a1' },
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'a1',
        action: 'admission.approve',
        entity: 'admission',
        entityId: ID,
        ip: '10.0.0.1',
      }),
      db,
    );
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        studentId: 'st1',
        title: 'Admission approved',
      }),
      db,
    );
    expect(mail.sendAdmissionDecision).toHaveBeenCalledWith(
      's@example.test',
      'APPROVED',
      { admissionNo: 'VCS/ADM/2026/0007', courseName: 'DCA', remarks: null },
    );
    expect(dto.status).toBe('APPROVED');
  });

  it('nothing updated: missing → 404, already decided → 409; no audit, no mail', async () => {
    const { service, db, audit, mail } = setup();
    db.admission.updateMany.mockResolvedValue({ count: 0 });
    db.admission.findUnique.mockResolvedValueOnce(null);
    expect(await codeOf(service.decide(admin, ID, 'APPROVED', undefined))).toBe(
      'NOT_FOUND',
    );
    db.admission.findUnique.mockResolvedValueOnce({ status: 'REJECTED' });
    expect(await codeOf(service.decide(admin, ID, 'APPROVED', undefined))).toBe(
      'CONFLICT',
    );
    expect(audit.log).not.toHaveBeenCalled();
    expect(mail.sendAdmissionDecision).not.toHaveBeenCalled();
  });

  it('a failed email does not fail the decision', async () => {
    const { service, mail } = setup();
    mail.sendAdmissionDecision.mockResolvedValueOnce(false);
    await expect(
      service.decide(admin, ID, 'REJECTED', 'Documents missing'),
    ).resolves.toMatchObject({ id: ID });
  });
});
