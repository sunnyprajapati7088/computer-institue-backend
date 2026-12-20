import { Prisma } from '../../generated/prisma/client.js';
import type { IdGeneratorService } from '../../common/ids/id-generator.service.js';
import {
  CertificateIssuer,
  isPassedAttempt,
  type IssuableAttempt,
} from './certificate-issuer.js';

const passed: IssuableAttempt = {
  status: 'SUBMITTED',
  score: 3,
  total: 5,
  percent: 60,
  grade: 'B',
  passPercent: 40,
  submittedAt: new Date('2026-12-18T10:05:00Z'),
  examPassPercent: 50,
};

describe('isPassedAttempt', () => {
  it('finished with percent >= the stored pass mark (else the exam one)', () => {
    expect(isPassedAttempt(passed)).toBe(true);
    expect(isPassedAttempt({ ...passed, status: 'EXPIRED' })).toBe(true);
    expect(isPassedAttempt({ ...passed, passPercent: 70 })).toBe(false);
    expect(
      isPassedAttempt({ ...passed, passPercent: null, examPassPercent: 60 }),
    ).toBe(true);
    expect(
      isPassedAttempt({ ...passed, passPercent: null, examPassPercent: 61 }),
    ).toBe(false);
  });

  it('never for unfinished or unmarked attempts', () => {
    expect(isPassedAttempt({ ...passed, status: 'IN_PROGRESS' })).toBe(false);
    expect(isPassedAttempt({ ...passed, score: null })).toBe(false);
    expect(isPassedAttempt({ ...passed, submittedAt: null })).toBe(false);
  });
});

describe('CertificateIssuer', () => {
  const attempt = (over: Record<string, unknown> = {}) => ({
    status: 'SUBMITTED',
    score: 18,
    total: 20,
    percent: new Prisma.Decimal(90),
    grade: 'A+',
    passPercent: 40,
    submittedAt: new Date('2026-12-18T10:05:00Z'),
    exam: { courseId: 'c1', passPercent: 40 },
    admission: { studentId: 's1' },
    certificate: null,
    ...over,
  });

  function setup(row: unknown) {
    const tx = {
      examAttempt: { findUnique: vi.fn().mockResolvedValue(row) },
      certificate: {
        create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
          id: 'cert1',
          certNo: args.data.certNo,
          availableAt: args.data.availableAt,
        })),
      },
      $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    };
    const ids = {
      withUniqueCertNo: vi.fn(<T>(create: (no: string) => Promise<T>) =>
        create('VCS-2026-AAAAAA'),
      ),
    };
    const issuer = new CertificateIssuer(ids as unknown as IdGeneratorService);
    return { tx, ids, issuer };
  }

  it('creates marks, grade, result_at and available_at = +7 days inside a savepoint', async () => {
    const { tx, issuer } = setup(attempt());
    const cert = await issuer.issueForAttempt(tx as never, 'a1');
    expect(cert?.certNo).toBe('VCS-2026-AAAAAA');
    expect(tx.certificate.create).toHaveBeenCalledWith({
      data: {
        attemptId: 'a1',
        studentId: 's1',
        courseId: 'c1',
        marks: '18/20',
        grade: 'A+',
        resultAt: new Date('2026-12-18T10:05:00Z'),
        availableAt: new Date('2026-12-25T10:05:00Z'),
        certNo: 'VCS-2026-AAAAAA',
      },
      select: { id: true, certNo: true, availableAt: true },
    });
    expect(tx.$executeRawUnsafe.mock.calls.map((c) => c[0])).toEqual([
      'SAVEPOINT cert_issue',
      'RELEASE SAVEPOINT cert_issue',
    ]);
  });

  it('does nothing when the attempt already has a certificate or did not pass', async () => {
    for (const row of [
      attempt({ certificate: { id: 'x' } }),
      attempt({ percent: new Prisma.Decimal(30), grade: 'F' }),
      null,
    ]) {
      const { tx, issuer } = setup(row);
      expect(await issuer.issueForAttempt(tx as never, 'a1')).toBeNull();
      expect(tx.certificate.create).not.toHaveBeenCalled();
    }
  });

  it('a concurrent issue for the same attempt (unique attempt_id) rolls back to the savepoint → null', async () => {
    const { tx, issuer } = setup(attempt());
    tx.certificate.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['attempt_id'] },
      }),
    );
    expect(await issuer.issueForAttempt(tx as never, 'a1')).toBeNull();
    expect(tx.$executeRawUnsafe).toHaveBeenLastCalledWith(
      'ROLLBACK TO SAVEPOINT cert_issue',
    );
  });
});
