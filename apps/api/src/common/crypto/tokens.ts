import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** 32 random bytes as base64url (43 chars). Used for session and CSRF tokens. */
export const randomToken = (bytes = 32): string =>
  randomBytes(bytes).toString('base64url');

export const sha256Hex = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex');

/** Constant-time string comparison that does not leak the length (compares SHA-256 digests). */
export function safeEqual(
  a: string | undefined | null,
  b: string | undefined | null,
): boolean {
  if (
    typeof a !== 'string' ||
    typeof b !== 'string' ||
    a.length === 0 ||
    b.length === 0
  )
    return false;
  const da = createHash('sha256').update(a).digest();
  const db = createHash('sha256').update(b).digest();
  return timingSafeEqual(da, db);
}
