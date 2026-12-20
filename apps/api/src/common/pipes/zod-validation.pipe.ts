import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { ApiException } from '../errors/api-exception.js';

type Issue = StandardSchemaV1.Issue;

const keyOf = (seg: PropertyKey | StandardSchemaV1.PathSegment): string =>
  String(typeof seg === 'object' && seg !== null ? seg.key : seg);

/**
 * Turns Standard Schema (Zod) issues into `fields`: dotted path → first message.
 * Issues without a path (e.g. a root refine) go to `_root`.
 */
export function issuesToFields(
  issues: readonly Issue[],
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const key = issue.path?.length ? issue.path.map(keyOf).join('.') : '_root';
    fields[key] ??= issue.message;
  }
  return fields;
}

export function validationException(issues: readonly Issue[]): ApiException {
  return new ApiException(
    'VALIDATION_FAILED',
    'Please correct the highlighted fields.',
    issuesToFields(issues),
  );
}

/**
 * Global pipe: validates every `@Body({ schema })`, `@Query({ schema })` and `@Param(name, { schema })`
 * with the shared Zod schemas and answers 422 `{ error: { code: "VALIDATION_FAILED", message, fields } }`.
 * The handler receives the schema's output (trimmed, coerced, defaulted).
 */
export class ZodValidationPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({
      transform: true,
      validateCustomDecorators: false,
      exceptionFactory: validationException,
    });
  }
}
