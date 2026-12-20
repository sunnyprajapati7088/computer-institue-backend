import { LOGIN_RULES } from '@vc/shared';
import { LOCK_MS, afterFailedLogin, lockedForSec } from './lockout.js';

describe('login lockout', () => {
  const now = new Date('2026-12-13T10:00:00Z');

  it('counts failures and locks on the 5th, restarting the count', () => {
    for (let n = 1; n < LOGIN_RULES.maxFailedLogins; n++) {
      expect(afterFailedLogin(n, now)).toEqual({
        failedLogins: n,
        lockedUntil: null,
      });
    }
    const locked = afterFailedLogin(LOGIN_RULES.maxFailedLogins, now);
    expect(locked.failedLogins).toBe(0);
    expect(locked.lockedUntil!.getTime() - now.getTime()).toBe(15 * 60_000);
    expect(LOCK_MS).toBe(LOGIN_RULES.lockMinutes * 60_000);
  });

  it('reports the remaining lock in whole seconds', () => {
    expect(lockedForSec(null, now)).toBe(0);
    expect(lockedForSec(new Date(now.getTime() - 1), now)).toBe(0);
    expect(lockedForSec(now, now)).toBe(0);
    expect(lockedForSec(new Date(now.getTime() + 1500), now)).toBe(2);
    expect(lockedForSec(new Date(now.getTime() + LOCK_MS), now)).toBe(900);
  });
});
