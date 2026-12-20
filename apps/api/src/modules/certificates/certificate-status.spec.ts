import {
  availableAtFor,
  certificateStatus,
  displayDate,
  pendingMessage,
  toCertificateDto,
  type CertificateRow,
} from './certificate-status.js';

const now = new Date('2026-12-19T10:00:00Z');

const row = (over: Partial<CertificateRow> = {}): CertificateRow => ({
  id: 'c1',
  certNo: 'VCS-2026-7K3QX9',
  marks: '18/20',
  grade: 'A',
  resultAt: new Date('2026-12-10T05:00:00Z'),
  availableAt: new Date('2026-12-17T05:00:00Z'),
  issuedAt: null,
  revokedAt: null,
  revokeReason: null,
  studentId: 's1',
  course: { slug: 'dca', name: 'DCA' },
  attempt: { percent: 90 as never },
  ...over,
});

describe('certificateStatus', () => {
  it('AVAILABLE once available_at <= now (inclusive), PENDING before', () => {
    expect(certificateStatus(row(), now)).toBe('AVAILABLE');
    expect(certificateStatus(row({ availableAt: now }), now)).toBe('AVAILABLE');
    expect(
      certificateStatus(row({ availableAt: new Date(now.getTime() + 1) }), now),
    ).toBe('PENDING');
  });

  it('REVOKED wins over both', () => {
    const revokedAt = new Date('2026-12-18T00:00:00Z');
    expect(certificateStatus(row({ revokedAt }), now)).toBe('REVOKED');
    expect(
      certificateStatus(
        row({ revokedAt, availableAt: new Date('2027-01-01T00:00:00Z') }),
        now,
      ),
    ).toBe('REVOKED');
  });
});

describe('dates and messages', () => {
  it('available_at = result_at + 7 days', () => {
    expect(availableAtFor(new Date('2026-12-10T05:00:00Z')).toISOString()).toBe(
      '2026-12-17T05:00:00.000Z',
    );
  });

  it('pending message uses the Indian calendar day', () => {
    expect(displayDate(new Date('2026-12-31T18:30:00Z'))).toBe(
      '1 January 2027',
    );
    expect(pendingMessage(new Date('2026-12-26T04:00:00Z'))).toBe(
      'Your certificate will be available on 26 December 2026.',
    );
  });
});

describe('toCertificateDto', () => {
  it('maps the row with status, available flag and percent as a number', () => {
    expect(toCertificateDto(row(), now)).toEqual({
      id: 'c1',
      certNo: 'VCS-2026-7K3QX9',
      courseSlug: 'dca',
      courseName: 'DCA',
      grade: 'A',
      marks: '18/20',
      percent: 90,
      resultAt: '2026-12-10T05:00:00.000Z',
      availableAt: '2026-12-17T05:00:00.000Z',
      status: 'AVAILABLE',
      available: true,
    });
  });

  it('revoked: revokedAt and reason, available false', () => {
    const dto = toCertificateDto(
      row({
        revokedAt: new Date('2026-12-18T00:00:00Z'),
        revokeReason: 'Issued by mistake',
      }),
      now,
    );
    expect(dto).toMatchObject({
      status: 'REVOKED',
      available: false,
      revokedAt: '2026-12-18T00:00:00.000Z',
      revokeReason: 'Issued by mistake',
    });
  });
});
