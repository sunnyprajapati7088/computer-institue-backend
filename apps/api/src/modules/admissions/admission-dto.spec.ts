import {
  isUuid,
  parseBankDetails,
  toAdmissionDto,
  whyNotDecided,
} from './admission-dto.js';

const row = {
  id: '0190f5c2-7a3b-7c11-8d2e-123456789abc',
  admissionNo: 'VCS/ADM/2026/0001',
  status: 'PENDING' as const,
  createdAt: new Date('2026-12-18T10:00:00.000Z'),
  remarks: null,
  reviewedAt: null,
  course: { slug: 'dca', name: 'DCA' },
};

describe('toAdmissionDto', () => {
  it('omits empty remarks and reviewedAt', () => {
    expect(toAdmissionDto(row)).toEqual({
      id: row.id,
      admissionNo: 'VCS/ADM/2026/0001',
      courseSlug: 'dca',
      courseName: 'DCA',
      status: 'PENDING',
      createdAt: '2026-12-18T10:00:00.000Z',
    });
  });

  it('includes remarks and reviewedAt once decided', () => {
    expect(
      toAdmissionDto({
        ...row,
        status: 'REJECTED',
        remarks: 'Incomplete documents',
        reviewedAt: new Date('2026-12-19T00:00:00.000Z'),
      }),
    ).toMatchObject({
      status: 'REJECTED',
      remarks: 'Incomplete documents',
      reviewedAt: '2026-12-19T00:00:00.000Z',
    });
  });
});

describe('parseBankDetails', () => {
  const bank = {
    accountName: 'Vishal Computers',
    bankName: 'State Bank of India',
    accountNo: '12345678901',
    ifsc: 'SBIN0000001',
  };

  it('absent or malformed setting → undefined (the form omits the block)', () => {
    expect(parseBankDetails(undefined)).toBeUndefined();
    expect(parseBankDetails(null)).toBeUndefined();
    expect(parseBankDetails('text')).toBeUndefined();
    expect(parseBankDetails({ ...bank, ifsc: '' })).toBeUndefined();
  });

  it('valid setting → DTO; blank optional fields dropped; numeric account no kept as text', () => {
    expect(parseBankDetails({ ...bank, branch: ' ', upiId: '' })).toEqual(bank);
    expect(
      parseBankDetails({
        ...bank,
        accountNo: 12345678901,
        branch: 'Seohara',
        upiId: 'vc@sbi',
        extra: 'ignored',
      }),
    ).toEqual({ ...bank, branch: 'Seohara', upiId: 'vc@sbi' });
  });
});

describe('isUuid / whyNotDecided', () => {
  it('accepts UUIDs only', () => {
    expect(isUuid(row.id)).toBe(true);
    expect(isUuid('1')).toBe(false);
    expect(isUuid(`${row.id}x`)).toBe(false);
    expect(isUuid("' OR 1=1 --")).toBe(false);
  });

  it('missing row → NOT_FOUND, any existing status → CONFLICT', () => {
    expect(whyNotDecided(null)).toBe('NOT_FOUND');
    expect(whyNotDecided(undefined)).toBe('NOT_FOUND');
    for (const s of ['APPROVED', 'REJECTED', 'COMPLETED', 'PENDING'] as const)
      expect(whyNotDecided(s)).toBe('CONFLICT');
  });
});
