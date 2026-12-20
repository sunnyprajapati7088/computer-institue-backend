import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

/** argon2id with the OWASP minimum (19 MiB, 2 passes, 1 lane): ~50 ms on a small free-tier CPU. */
export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const hashPassword = (password: string): Promise<string> =>
  argon2.hash(password, ARGON2_OPTIONS);

@Injectable()
export class PasswordService {
  private dummyHash?: Promise<string>;

  hash(password: string): Promise<string> {
    return hashPassword(password);
  }

  /**
   * Verifies a password. With no stored hash (unknown user) it still checks a dummy hash,
   * so the response time does not reveal whether an account exists.
   */
  async verify(
    password: string,
    hash: string | null | undefined,
  ): Promise<boolean> {
    if (!hash) {
      this.dummyHash ??= hashPassword('dummy-password-for-timing-0');
      await argon2.verify(await this.dummyHash, password).catch(() => false);
      return false;
    }
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false; // malformed hash
    }
  }

  /** True when the hash was made with older parameters and should be replaced at next login. */
  needsRehash(hash: string): boolean {
    return argon2.needsRehash(hash, ARGON2_OPTIONS);
  }
}
