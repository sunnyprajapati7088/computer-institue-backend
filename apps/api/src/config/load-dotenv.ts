import fs from 'node:fs';
import path from 'node:path';

/**
 * Loads apps/api/.env into process.env for local runs (Node's built-in loader, no dependency).
 * Variables already set in the real environment win. Production sets env vars on the host and has no .env.
 */
export function loadDotEnv(
  file = path.resolve(import.meta.dirname, '..', '..', '.env'),
): void {
  if (!fs.existsSync(file)) return;
  const before = { ...process.env };
  process.loadEnvFile(file);
  Object.assign(process.env, before);
}
