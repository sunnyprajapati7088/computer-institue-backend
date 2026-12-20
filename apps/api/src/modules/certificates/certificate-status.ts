import type { CertificateDto, CertificateStatus } from '@vc/shared';
import { EXAM_RULES } from '@vc/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { istDate } from './verify-status.js';

export const CERT_MESSAGES = {
  notFound: 'Certificate not found.',
  revoked:
    'This certificate has been revoked by the institute. Please contact the institute.',
  notEncodable: 'Please use Print / Save as PDF on the certificate page.',
  alreadyRevoked: 'This certificate is already revoked.',
  notRevoked: 'This certificate is not revoked.',
  emailFailed: 'We could not send the email. Please try again later.',
  emailRateLimited:
    'You can email your certificate 3 times per hour. Please try again later.',
} as const;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** "26 December 2026" (calendar day in India). */
export function displayDate(d: Date): string {
  const [y, m, day] = istDate(d).split('-');
  return `${Number(day)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** 403 message for a certificate that is not released yet. */
export const pendingMessage = (availableAt: Date): string =>
  `Your certificate will be available on ${displayDate(availableAt)}.`;

/** available_at = result_at + EXAM_RULES.certificateDelayDays days. */
export const availableAtFor = (resultAt: Date): Date =>
  new Date(resultAt.getTime() + EXAM_RULES.certificateDelayDays * 86_400_000);

/** Release is checked with the server clock: revoked wins, then available_at <= now. */
export function certificateStatus(
  cert: { availableAt: Date; revokedAt: Date | null },
  now: Date,
): CertificateStatus {
  if (cert.revokedAt) return 'REVOKED';
  return cert.availableAt.getTime() <= now.getTime() ? 'AVAILABLE' : 'PENDING';
}

export const CERTIFICATE_SELECT = {
  id: true,
  certNo: true,
  marks: true,
  grade: true,
  resultAt: true,
  availableAt: true,
  issuedAt: true,
  revokedAt: true,
  revokeReason: true,
  studentId: true,
  course: { select: { slug: true, name: true } },
  attempt: { select: { percent: true } },
} as const satisfies Prisma.CertificateSelect;

export type CertificateRow = Prisma.CertificateGetPayload<{
  select: typeof CERTIFICATE_SELECT;
}>;

export function toCertificateDto(
  row: CertificateRow,
  now: Date,
): CertificateDto {
  const status = certificateStatus(row, now);
  return {
    id: row.id,
    certNo: row.certNo,
    courseSlug: row.course.slug,
    courseName: row.course.name,
    grade: row.grade,
    marks: row.marks,
    percent: Number(row.attempt.percent ?? 0),
    resultAt: row.resultAt.toISOString(),
    availableAt: row.availableAt.toISOString(),
    status,
    available: status === 'AVAILABLE',
    ...(row.revokedAt ? { revokedAt: row.revokedAt.toISOString() } : {}),
    ...(row.revokedAt && row.revokeReason
      ? { revokeReason: row.revokeReason }
      : {}),
  };
}
