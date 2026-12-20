import { certificateNoSchema, REG_NO_PATTERN } from '@vc/shared';
import {
  CERT_ALPHABET,
  formatAdmissionNo,
  formatRegNo,
  formatStampOrderNo,
  generateCertNo,
  randomCertCode,
} from './id-format.js';
import { istYear } from './id-generator.service.js';

describe('ID formats', () => {
  it('reg no: VCS + 2-digit year + 6-digit sequence', () => {
    expect(formatRegNo(2026, 123)).toBe('VCS26-000123');
    expect(formatRegNo(2030, 999_999)).toBe('VCS30-999999');
    expect(REG_NO_PATTERN.test(formatRegNo(2026, 1))).toBe(true);
    expect(() => formatRegNo(2026, 0)).toThrow(RangeError);
    expect(() => formatRegNo(2026, 1_000_000)).toThrow(RangeError);
  });

  it('admission no: VCS/ADM/<year>/<4 digits>', () => {
    expect(formatAdmissionNo(2026, 1)).toBe('VCS/ADM/2026/0001');
    expect(formatAdmissionNo(2026, 12345)).toBe('VCS/ADM/2026/12345');
    expect(formatStampOrderNo(2026, 7)).toBe('VCS/STM/2026/0007');
  });

  it('cert no matches VCS-YYYY-XXXXXX and the shared schema', () => {
    for (let i = 0; i < 500; i++) {
      const no = generateCertNo(2026);
      expect(no).toMatch(/^VCS-2026-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
      expect(certificateNoSchema.safeParse(no).success).toBe(true);
    }
  });

  it('cert alphabet has no look-alike characters', () => {
    expect(CERT_ALPHABET).toHaveLength(31);
    for (const c of '01ILO') expect(CERT_ALPHABET).not.toContain(c);
  });

  it('discards biased bytes (>= 248) instead of wrapping', () => {
    const bytes = Buffer.from([255, 248, 0, 1, 30, 31, 62, 247, 0, 0, 0, 0]);
    // 0→'2', 1→'3', 30→'Z', 31→'2', 62→'2', 247→247%31=30→'Z'
    expect(randomCertCode(6, () => bytes)).toBe('23Z22Z');
  });

  it('cert codes are random (no repeats in 2000 draws)', () => {
    const seen = new Set(Array.from({ length: 2000 }, () => randomCertCode()));
    expect(seen.size).toBe(2000);
  });

  it('uses the Indian calendar year at New Year', () => {
    expect(istYear(new Date('2026-12-31T18:29:00Z'))).toBe(2026); // 23:59 IST
    expect(istYear(new Date('2026-12-31T18:31:00Z'))).toBe(2027); // 00:01 IST
  });
});
