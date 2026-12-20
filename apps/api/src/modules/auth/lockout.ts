import { LOGIN_RULES } from '@vc/shared';

export const LOCK_MS = LOGIN_RULES.lockMinutes * 60_000;

/** Seconds the account is still locked (0 = not locked). */
export function lockedForSec(
  lockedUntil: Date | null | undefined,
  now = new Date(),
): number {
  if (!lockedUntil) return 0;
  const ms = lockedUntil.getTime() - now.getTime();
  return ms > 0 ? Math.ceil(ms / 1000) : 0;
}

/**
 * What to store after a wrong password, given the failure count AFTER this attempt.
 * The LOGIN_RULES.maxFailedLogins-th failure in a row locks the account for LOGIN_RULES.lockMinutes
 * and restarts the count, so the user gets a fresh set of tries once the lock ends.
 */
export function afterFailedLogin(
  failedLogins: number,
  now = new Date(),
): { failedLogins: number; lockedUntil: Date | null } {
  if (failedLogins >= LOGIN_RULES.maxFailedLogins) {
    return { failedLogins: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) };
  }
  return { failedLogins, lockedUntil: null };
}
