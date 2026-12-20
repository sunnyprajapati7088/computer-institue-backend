import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  const svc = new PasswordService();

  it('hashes with argon2id and the configured cost', async () => {
    const hash = await svc.hash('Secret123');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash).not.toContain('Secret123');
    expect(svc.needsRehash(hash)).toBe(false);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await svc.hash('Secret123');
    await expect(svc.verify('Secret123', hash)).resolves.toBe(true);
    await expect(svc.verify('secret123', hash)).resolves.toBe(false);
  });

  it('uses a fresh salt every time', async () => {
    expect(await svc.hash('same-Password1')).not.toBe(
      await svc.hash('same-Password1'),
    );
  });

  it('returns false (not throw) for unknown users and malformed hashes', async () => {
    await expect(svc.verify('anything', null)).resolves.toBe(false);
    await expect(svc.verify('anything', 'not-a-hash')).resolves.toBe(false);
  });

  it('flags hashes made with weaker parameters for rehash', async () => {
    const { default: argon2 } = await import('argon2');
    const weak = await argon2.hash('x-Password1', {
      type: argon2.argon2id,
      memoryCost: 4096,
      timeCost: 1,
    });
    expect(svc.needsRehash(weak)).toBe(true);
  });
});
