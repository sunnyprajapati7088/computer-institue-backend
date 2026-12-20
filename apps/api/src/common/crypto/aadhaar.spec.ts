import { randomBytes } from 'node:crypto';
import {
  aadhaarLast4,
  decryptAadhaar,
  encryptAadhaar,
  maskAadhaar,
} from './aadhaar.js';

describe('Aadhaar crypto', () => {
  const key = randomBytes(32);
  const aadhaar = '234567891234';

  it('round-trips with AES-256-GCM and hides the number', () => {
    const enc = encryptAadhaar(aadhaar, key);
    expect(enc.startsWith('v1.')).toBe(true);
    expect(enc).not.toContain(aadhaar);
    expect(decryptAadhaar(enc, key)).toBe(aadhaar);
  });

  it('accepts spaces in the input', () => {
    expect(decryptAadhaar(encryptAadhaar('2345 6789 1234', key), key)).toBe(
      aadhaar,
    );
  });

  it('uses a fresh IV, so the same number encrypts differently', () => {
    expect(encryptAadhaar(aadhaar, key)).not.toBe(encryptAadhaar(aadhaar, key));
  });

  it('fails with the wrong key', () => {
    expect(() =>
      decryptAadhaar(encryptAadhaar(aadhaar, key), randomBytes(32)),
    ).toThrow();
  });

  it('detects tampering', () => {
    const [v, iv, tag, ct] = encryptAadhaar(aadhaar, key).split('.');
    const flipped = Buffer.from(ct!, 'base64');
    flipped[0]! ^= 1;
    expect(() =>
      decryptAadhaar([v, iv, tag, flipped.toString('base64')].join('.'), key),
    ).toThrow();
    expect(() => decryptAadhaar('v0.a.b.c', key)).toThrow(/Unsupported/);
  });

  it('rejects bad input and bad keys', () => {
    expect(() => encryptAadhaar('12345', key)).toThrow();
    expect(() => encryptAadhaar(aadhaar, randomBytes(16))).toThrow(/32 bytes/);
  });

  it('masks to "XXXX XXXX 1234"', () => {
    expect(maskAadhaar(aadhaar)).toBe('XXXX XXXX 1234');
    expect(maskAadhaar('1234')).toBe('XXXX XXXX 1234');
    expect(aadhaarLast4('2345 6789 1234')).toBe('1234');
    expect(() => maskAadhaar('12a')).toThrow();
  });
});
