/** Name of the hidden form field bots fill in (`honeypotField` in @vc/shared). */
export const HONEYPOT_FIELD = 'website';

/** True when a request body has the honeypot field filled: answer as if it worked, but store nothing. */
export function isHoneypotHit(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  const value = (body as Record<string, unknown>)[HONEYPOT_FIELD];
  return typeof value === 'string' && value.length > 0;
}
