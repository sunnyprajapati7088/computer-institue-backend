import {
  istDate,
  toVerifyDto,
  type VerifiableCertificate,
} from './verify-status.js';

const now = new Date('2026-12-12T10:00:00Z');
const base: VerifiableCertificate = {
  certNo: 'VCS-2026-7K3QX9',
  grade: 'A',
  availableAt: new Date('2026-12-01T05:00:00Z'),
  issuedAt: null,
  revokedAt: null,
  studentName: 'Asha Verma',
  courseName: 'Tally Prime with GST',
};

describe('toVerifyDto', () => {
  it('unknown → NOT_FOUND', () => {
    expect(toVerifyDto(null, now)).toEqual({ status: 'NOT_FOUND' });
  });

  it('released and not revoked → VALID with name, course, grade, IST issue date', () => {
    expect(toVerifyDto(base, now)).toEqual({
      status: 'VALID',
      certNo: 'VCS-2026-7K3QX9',
      studentName: 'Asha Verma',
      courseName: 'Tally Prime with GST',
      grade: 'A',
      issuedOn: '2026-12-01',
    });
  });

  it('prefers issued_at for the date', () => {
    const dto = toVerifyDto(
      { ...base, issuedAt: new Date('2026-12-03T20:00:00Z') },
      now,
    );
    expect(dto).toMatchObject({ status: 'VALID', issuedOn: '2026-12-04' }); // 01:30 IST next day
  });

  it('not released yet (available_at in the future) → NOT_FOUND, no data leaked', () => {
    expect(
      toVerifyDto(
        { ...base, availableAt: new Date('2026-12-15T00:00:00Z') },
        now,
      ),
    ).toEqual({ status: 'NOT_FOUND' });
  });

  it('released exactly now → VALID', () => {
    expect(toVerifyDto({ ...base, availableAt: now }, now).status).toBe(
      'VALID',
    );
  });

  it('revoked → REVOKED with only the number (even before release)', () => {
    const revoked = { ...base, revokedAt: new Date('2026-12-05T00:00:00Z') };
    expect(toVerifyDto(revoked, now)).toEqual({
      status: 'REVOKED',
      certNo: base.certNo,
    });
    expect(
      toVerifyDto(
        { ...revoked, availableAt: new Date('2027-01-01T00:00:00Z') },
        now,
      ),
    ).toEqual({ status: 'REVOKED', certNo: base.certNo });
  });

  it('istDate converts to the Indian calendar day', () => {
    expect(istDate(new Date('2026-12-31T18:29:59Z'))).toBe('2026-12-31');
    expect(istDate(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
  });
});
