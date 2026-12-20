import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function assertKey(key: Buffer): void {
  if (key.length !== 32) throw new Error('Aadhaar key must be 32 bytes');
}

/** AES-256-GCM. Output: "v1.<iv>.<tag>.<ciphertext>" (base64). A fresh IV every call. */
export function encryptAadhaar(aadhaar: string, key: Buffer): string {
  assertKey(key);
  const digits = aadhaar.replace(/\s/g, '');
  if (!/^\d{12}$/.test(digits)) throw new Error('Aadhaar must be 12 digits');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(VERSION));
  const ct = Buffer.concat([cipher.update(digits, 'utf8'), cipher.final()]);
  return [
    VERSION,
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    ct.toString('base64'),
  ].join('.');
}

/** Throws if the value was tampered with or the key is wrong. */
export function decryptAadhaar(payload: string, key: Buffer): string {
  assertKey(key);
  const [version, iv, tag, ct] = payload.split('.');
  if (version !== VERSION || !iv || !tag || !ct)
    throw new Error('Unsupported Aadhaar ciphertext');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64'),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(Buffer.from(VERSION));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ct, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

/** Last 4 digits only, for the `aadhaar_last4` column. */
export const aadhaarLast4 = (aadhaar: string): string =>
  aadhaar.replace(/\s/g, '').slice(-4);

/** "XXXX XXXX 1234". Accepts the full number or just the last 4 digits. */
export function maskAadhaar(aadhaarOrLast4: string): string {
  const last4 = aadhaarLast4(aadhaarOrLast4);
  if (!/^\d{4}$/.test(last4))
    throw new Error('Need at least the last 4 Aadhaar digits');
  return `XXXX XXXX ${last4}`;
}
