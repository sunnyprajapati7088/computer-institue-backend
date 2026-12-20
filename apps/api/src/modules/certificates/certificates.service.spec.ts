import { AppConfig } from '../../config/app-config.js';
import { loadEnv } from '../../config/env.schema.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { FilesService } from '../files/files.service.js';
import { MailService } from '../mail/mail.service.js';
import { OutboxMailer } from '../mail/outbox-mailer.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { CertificateIssuer } from './certificate-issuer.js';
import { CertificatesService } from './certificates.service.js';

const NOW = new Date('2026-12-19T00:30:00Z');

/** In-memory certificates with the conditional update the cron relies on. */
function setup() {
  const certs = [
    {
      id: 'c1',
      certNo: 'VCS-2026-AAAAAA',
      studentId: 's1',
      availableAt: new Date('2026-12-18T00:00:00Z'),
      revokedAt: null as Date | null,
      readyNotifiedAt: null as Date | null,
      email: 'one@example.test',
    },
    {
      id: 'c2',
      certNo: 'VCS-2026-BBBBBB',
      studentId: 's2',
      availableAt: new Date('2026-12-18T00:00:00Z'),
      revokedAt: null as Date | null,
      readyNotifiedAt: null as Date | null,
      email: 'two@example.test',
    },
    {
      id: 'c3', // not released yet
      certNo: 'VCS-2026-CCCCCC',
      studentId: 's3',
      availableAt: new Date('2026-12-30T00:00:00Z'),
      revokedAt: null as Date | null,
      readyNotifiedAt: null as Date | null,
      email: 'three@example.test',
    },
  ];
  const due = () =>
    certs.filter(
      (c) => c.availableAt <= NOW && c.revokedAt === null && !c.readyNotifiedAt,
    );
  const db = {
    certificate: {
      findMany: vi.fn(async () =>
        due().map((c) => ({
          id: c.id,
          certNo: c.certNo,
          studentId: c.studentId,
          course: { name: 'DCA' },
          student: { user: { email: c.email } },
        })),
      ),
      updateMany: vi.fn(
        async (args: {
          where: { id: string };
          data: { readyNotifiedAt: Date };
        }) => {
          const c = certs.find((x) => x.id === args.where.id)!;
          if (c.readyNotifiedAt || c.revokedAt) return { count: 0 };
          c.readyNotifiedAt = args.data.readyNotifiedAt;
          return { count: 1 };
        },
      ),
    },
    $queryRaw: vi.fn(async () => [{ id: 'a1' }, { id: 'a2' }]),
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) =>
    fn(db),
  );
  const box = new OutboxMailer();
  const mail = new MailService(box);
  const notifications = { create: vi.fn().mockResolvedValue(undefined) };
  const issuer = {
    issueForAttempt: vi
      .fn()
      .mockResolvedValueOnce({ id: 'n1', certNo: 'X', availableAt: NOW })
      .mockResolvedValue(null),
  };
  const config = new AppConfig(
    loadEnv({
      DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
      AADHAAR_ENC_KEY: Buffer.alloc(32, 7).toString('base64'),
      CRON_SECRET: 'a'.repeat(40),
      WEB_ORIGIN: 'http://site.test/,http://other.test',
    }),
  );
  const service = new CertificatesService(
    db as unknown as PrismaService,
    config,
    {} as FilesService,
    mail,
    { log: vi.fn() } as unknown as AuditService,
    notifications as unknown as NotificationsService,
    issuer as unknown as CertificateIssuer,
  );
  return { service, certs, box, notifications, issuer, db };
}

describe('CertificatesService daily cron', () => {
  it('notifies each released, unrevoked certificate once (in-app + email), never twice', async () => {
    const { service, certs, box, notifications } = setup();
    const first = await service.notifyReady(NOW);
    expect(first).toEqual({ notified: 2, emailFailed: 0 });
    expect(notifications.create).toHaveBeenCalledTimes(2);
    expect(
      box
        .list()
        .map((e) => e.to)
        .sort(),
    ).toEqual(['one@example.test', 'two@example.test']);
    expect(box.list()[0]!.subject).toBe('Your certificate is ready: DCA');
    expect(box.list()[0]!.text).toContain('http://site.test');
    expect(certs[2]!.readyNotifiedAt).toBeNull();

    const second = await service.notifyReady(NOW);
    expect(second).toEqual({ notified: 0, emailFailed: 0 });
    expect(notifications.create).toHaveBeenCalledTimes(2);
    expect(box.list()).toHaveLength(2);
  });

  it('a mail failure does not block: counted, the row stays notified, the rest continue', async () => {
    const { service, box, certs } = setup();
    vi.spyOn(box, 'send').mockRejectedValueOnce(new Error('down'));
    const res = await service.notifyReady(NOW);
    expect(res).toEqual({ notified: 2, emailFailed: 1 });
    expect(certs[0]!.readyNotifiedAt).toEqual(NOW);
    expect(certs[1]!.readyNotifiedAt).toEqual(NOW);
  });

  it('a lost claim (another run got there first) sends nothing', async () => {
    const { service, db, notifications, box } = setup();
    db.certificate.updateMany.mockResolvedValue({ count: 0 });
    expect(await service.notifyReady(NOW)).toEqual({
      notified: 0,
      emailFailed: 0,
    });
    expect(notifications.create).not.toHaveBeenCalled();
    expect(box.list()).toHaveLength(0);
  });

  it('backfill counts only certificates actually created (idempotent issuer)', async () => {
    const { service, issuer } = setup();
    expect(await service.backfill()).toBe(1);
    expect(issuer.issueForAttempt).toHaveBeenCalledTimes(2);
  });

  it('verifyUrl uses the first WEB_ORIGIN', () => {
    const { service } = setup();
    expect(service.verifyUrl('VCS-2026-AAAAAA')).toBe(
      'http://site.test/certificate-verification?id=VCS-2026-AAAAAA',
    );
  });
});
