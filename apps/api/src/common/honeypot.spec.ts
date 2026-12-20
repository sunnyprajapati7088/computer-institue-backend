import { hashIp, ipHashSalt } from './crypto/ip-hash.js';
import { isHoneypotHit } from './honeypot.js';

describe('isHoneypotHit', () => {
  it('is a hit only when the hidden website field has text', () => {
    expect(isHoneypotHit({ website: 'http://spam.example' })).toBe(true);
    expect(isHoneypotHit({ website: ' ' })).toBe(true);
    expect(isHoneypotHit({ website: '' })).toBe(false);
    expect(isHoneypotHit({ name: 'Asha' })).toBe(false);
    expect(isHoneypotHit({ website: ['x'] })).toBe(false);
    expect(isHoneypotHit(null)).toBe(false);
    expect(isHoneypotHit('website=x')).toBe(false);
    // multer gives multipart bodies a null prototype
    expect(
      isHoneypotHit(Object.assign(Object.create(null), { website: 'x' })),
    ).toBe(true);
  });
});

describe('hashIp', () => {
  const salt = ipHashSalt(Buffer.alloc(32, 7));

  it('is a 64-char hex digest that never equals or contains the raw IP', () => {
    for (const ip of ['203.0.113.9', '::ffff:127.0.0.1', '2001:db8::1']) {
      const h = hashIp(ip, salt);
      expect(h).toMatch(/^[0-9a-f]{64}$/);
      expect(h).not.toBe(ip);
      expect(h).not.toContain(ip);
    }
  });

  it('is stable for one salt and differs across IPs and salts', () => {
    expect(hashIp('203.0.113.9', salt)).toBe(hashIp('203.0.113.9', salt));
    expect(hashIp('203.0.113.9', salt)).not.toBe(hashIp('203.0.113.10', salt));
    expect(hashIp('203.0.113.9', salt)).not.toBe(
      hashIp('203.0.113.9', ipHashSalt(Buffer.alloc(32, 8))),
    );
  });

  it('is salted: not the plain SHA-256 of the IP', async () => {
    const { sha256Hex } = await import('./crypto/tokens.js');
    expect(hashIp('203.0.113.9', salt)).not.toBe(sha256Hex('203.0.113.9'));
  });
});
