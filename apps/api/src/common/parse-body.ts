import type { z } from 'zod';
import { validationException } from './pipes/zod-validation.pipe.js';

/**
 * Validates a body with a shared Zod schema, throwing the same 422 VALIDATION_FAILED as `@Body({ schema })`.
 * For handlers that must look at the raw body first (honeypot) or receive multipart fields.
 */
export async function parseBody<S extends z.ZodType>(
  schema: S,
  body: unknown,
): Promise<z.output<S>> {
  const result = await schema['~standard'].validate(body);
  if (result.issues) throw validationException(result.issues);
  return result.value as z.output<S>;
}

/**
 * PATCH bodies: validates with the (partial) schema, then keeps only the keys the client actually sent.
 * The shared `*UpdateSchema`s are `.partial()` of schemas with `.default()`s, and Zod still fills those
 * defaults in (e.g. `isActive: true`, `sort: 0`), which would silently overwrite stored values.
 */
export async function parsePatch<S extends z.ZodType>(
  schema: S,
  body: unknown,
): Promise<Partial<z.output<S>>> {
  const out = (await parseBody(schema, body)) as Record<string, unknown>;
  const sent =
    body && typeof body === 'object' ? new Set(Object.keys(body)) : new Set();
  return Object.fromEntries(
    Object.entries(out).filter(([k]) => sent.has(k)),
  ) as Partial<z.output<S>>;
}
