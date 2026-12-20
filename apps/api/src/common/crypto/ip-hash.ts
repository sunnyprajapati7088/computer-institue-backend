import { createHmac } from 'node:crypto';

/**
 * Salted SHA-256 of a client IP (HMAC-SHA256 with a server-side salt), 64 hex chars.
 * Lets admins spot repeated abuse from one address without ever storing the address.
 */
export function hashIp(ip: string, salt: Buffer): string {
  return createHmac('sha256', salt).update(ip, 'utf8').digest('hex');
}

/** Derives the IP-hash salt from a secret with domain separation, so the secret itself is never used directly. */
export function ipHashSalt(secret: Buffer): Buffer {
  return createHmac('sha256', secret).update('vc:ip-hash:v1').digest();
}

/** Derives a purpose-bound HMAC key from a secret (domain separation, e.g. "vc:otp:v1"). */
export function deriveKey(secret: Buffer, purpose: string): Buffer {
  return createHmac('sha256', secret).update(purpose).digest();
}

/** HMAC-SHA256 hex of `value` with `key` (64 chars). */
export function hmacHex(key: Buffer, value: string): string {
  return createHmac('sha256', key).update(value, 'utf8').digest('hex');
}
