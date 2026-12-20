import type { CertificateVerifyDto } from '@vc/shared';

export interface VerifiableCertificate {
  certNo: string;
  grade: string;
  availableAt: Date;
  issuedAt: Date | null;
  revokedAt: Date | null;
  studentName: string;
  courseName: string;
}

/** Calendar date in India (IST, UTC+5:30) as YYYY-MM-DD. */
export const istDate = (d: Date): string =>
  new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * Public verification result. Revoked → REVOKED (no personal data). Not yet released
 * (available_at in the future) looks exactly like an unknown number → NOT_FOUND.
 */
export function toVerifyDto(
  cert: VerifiableCertificate | null,
  now = new Date(),
): CertificateVerifyDto {
  if (!cert) return { status: 'NOT_FOUND' };
  if (cert.revokedAt) return { status: 'REVOKED', certNo: cert.certNo };
  if (cert.availableAt.getTime() > now.getTime())
    return { status: 'NOT_FOUND' };
  return {
    status: 'VALID',
    certNo: cert.certNo,
    studentName: cert.studentName,
    courseName: cert.courseName,
    grade: cert.grade,
    issuedOn: istDate(cert.issuedAt ?? cert.availableAt),
  };
}
