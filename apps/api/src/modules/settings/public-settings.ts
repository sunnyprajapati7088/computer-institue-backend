import type { PublicSettingsDto } from '@vc/shared';

/**
 * Setting keys that may be shown on the public site. Anything else in the settings table
 * (e.g. bank details added later) is never returned by GET /settings/public.
 */
export const PUBLIC_SETTING_KEYS = [
  'phones',
  'whatsapp',
  'address',
  'hours',
] as const;

const MAX_DEPTH = 3;

function flatten(
  prefix: string,
  value: unknown,
  out: PublicSettingsDto,
  depth: number,
): void {
  if (value === null || value === undefined) return;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    out[prefix] = String(value);
    return;
  }
  if (Array.isArray(value)) {
    const items = value.filter(
      (v) => typeof v === 'string' || typeof v === 'number',
    );
    if (items.length) out[prefix] = items.join(', ');
    return;
  }
  if (typeof value === 'object' && depth < MAX_DEPTH) {
    for (const [k, v] of Object.entries(value)) {
      flatten(`${prefix}.${k}`, v, out, depth + 1);
    }
  }
}

/**
 * JSON setting values → flat `Record<string, string>`: strings as they are, arrays joined with ", ",
 * objects as dotted keys (`address.full`, `hours.short`). Only PUBLIC_SETTING_KEYS are read.
 */
export function toPublicSettings(
  rows: { key: string; value: unknown }[],
): PublicSettingsDto {
  const allowed = new Set<string>(PUBLIC_SETTING_KEYS);
  const out: PublicSettingsDto = {};
  for (const row of rows) {
    if (allowed.has(row.key)) flatten(row.key, row.value, out, 0);
  }
  return out;
}
