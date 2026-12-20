import type { AdmissionDto, AdmissionStatus, BankDetailsDto } from '@vc/shared';
import { z } from 'zod';

/** Prisma `select` for everything AdmissionDto needs. */
export const ADMISSION_SUMMARY_SELECT = {
  id: true,
  admissionNo: true,
  status: true,
  createdAt: true,
  remarks: true,
  reviewedAt: true,
  course: { select: { slug: true, name: true } },
} as const;

export interface AdmissionSummaryRow {
  id: string;
  admissionNo: string;
  status: AdmissionStatus;
  createdAt: Date;
  remarks: string | null;
  reviewedAt: Date | null;
  course: { slug: string; name: string };
}

export function toAdmissionDto(row: AdmissionSummaryRow): AdmissionDto {
  return {
    id: row.id,
    admissionNo: row.admissionNo,
    courseSlug: row.course.slug,
    courseName: row.course.name,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    ...(row.remarks ? { remarks: row.remarks } : {}),
    ...(row.reviewedAt ? { reviewedAt: row.reviewedAt.toISOString() } : {}),
  };
}

const optionalText = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().trim().max(120).optional(),
);
const requiredText = z.string().trim().min(1).max(120);

/** Shape of the settings row "bank" (edited by the owner; the admin settings screen comes in Phase 6). */
export const bankSettingSchema = z.object({
  accountName: requiredText,
  bankName: requiredText,
  accountNo: z.coerce.string().trim().min(1).max(40),
  ifsc: requiredText,
  branch: optionalText,
  upiId: optionalText,
});

/** Bank details for the printable form, or undefined when the setting is absent or malformed. */
export function parseBankDetails(value: unknown): BankDetailsDto | undefined {
  const parsed = bankSettingSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const { branch, upiId, ...rest } = parsed.data;
  return {
    ...rest,
    ...(branch ? { branch } : {}),
    ...(upiId ? { upiId } : {}),
  };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Path ids are UUIDs; anything else cannot exist (404 instead of a database error). */
export const isUuid = (v: string): boolean => UUID_RE.test(v);

export type DecisionOutcome = 'NOT_FOUND' | 'CONFLICT';

/**
 * Why a conditional "WHERE status = PENDING" update changed nothing: the admission does not exist (404)
 * or was already decided / completed (409).
 */
export function whyNotDecided(
  current: AdmissionStatus | null | undefined,
): DecisionOutcome {
  return current ? 'CONFLICT' : 'NOT_FOUND';
}
