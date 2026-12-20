import { randomBytes } from 'node:crypto';
import { REG_NO_PATTERN, certificateNoSchema } from '@vc/shared';

/** Student Registration ID: VCS + 2-digit year + "-" + 6-digit sequence, e.g. VCS26-000123. */
export function formatRegNo(year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999)
    throw new RangeError('Reg No sequence out of range');
  return `VCS${String(year % 100).padStart(2, '0')}-${String(seq).padStart(6, '0')}`;
}

/** Admission number: VCS/ADM/<year>/<4+ digit sequence>, e.g. VCS/ADM/2026/0001. */
export function formatAdmissionNo(year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1)
    throw new RangeError('Admission sequence out of range');
  return `VCS/ADM/${year}/${String(seq).padStart(4, '0')}`;
}

/** Stamp order number: VCS/STM/<year>/<4+ digit sequence>. */
export function formatStampOrderNo(year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1)
    throw new RangeError('Order sequence out of range');
  return `VCS/STM/${year}/${String(seq).padStart(4, '0')}`;
}

/** Certificate symbols: digits 2-9 and A-Z without I, L, O (31 symbols), so nothing looks alike on paper. */
export const CERT_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** `length` unbiased random symbols from CERT_ALPHABET (rejection sampling over crypto random bytes). */
export function randomCertCode(
  length = 6,
  rand: (n: number) => Buffer = randomBytes,
): string {
  const n = CERT_ALPHABET.length;
  const limit = 256 - (256 % n); // bytes >= limit are discarded to avoid modulo bias
  let out = '';
  while (out.length < length) {
    for (const b of rand(length * 2)) {
      if (b < limit && out.length < length) out += CERT_ALPHABET[b % n];
    }
  }
  return out;
}

/** Certificate number: VCS-<year>-<6 random symbols>, e.g. VCS-2026-7K3QX9. */
export function generateCertNo(
  year: number,
  rand?: (n: number) => Buffer,
): string {
  return `VCS-${year}-${randomCertCode(6, rand)}`;
}

export const isRegNo = (v: string): boolean => REG_NO_PATTERN.test(v);
export const isCertNo = (v: string): boolean =>
  certificateNoSchema.safeParse(v).success;
