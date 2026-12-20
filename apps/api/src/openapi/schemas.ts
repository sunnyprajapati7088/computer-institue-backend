import type { ApiResponseNoStatusOptions } from '@nestjs/swagger';
import type { ApiErrorCode } from '@vc/shared';
import { z } from 'zod';

type SchemaObject = NonNullable<
  Extract<ApiResponseNoStatusOptions, { schema?: unknown }>['schema']
>;

/** Named response schemas → #/components/schemas (filled in by componentSchemas()). */
const registry = new Map<z.ZodType, string>();

export function named<T extends z.ZodType>(name: string, schema: T): T {
  registry.set(schema, name);
  return schema;
}

/** Zod's ±MAX_SAFE_INTEGER bounds on .int() add nothing to the document. */
function stripSafeIntBounds(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripSafeIntBounds);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (
      (k === 'minimum' || k === 'maximum') &&
      Math.abs(Number(v)) === Number.MAX_SAFE_INTEGER
    )
      continue;
    out[k] = stripSafeIntBounds(v);
  }
  return out;
}

/** Zod → inline OpenAPI 3.0 schema object. */
export function toOpenApi(schema: z.ZodType): SchemaObject {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'output',
  }) as Record<string, unknown>;
  return stripSafeIntBounds(rest) as SchemaObject;
}

/** Zod → inline OpenAPI schema of what a client sends (request bodies). */
export function toOpenApiInput(schema: z.ZodType): SchemaObject {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return stripSafeIntBounds(rest) as SchemaObject;
}

/** A $ref for registered schemas, otherwise the inline schema. */
export function jsonSchema(schema: z.ZodType): SchemaObject {
  const name = registry.get(schema);
  return name ? { $ref: `#/components/schemas/${name}` } : toOpenApi(schema);
}

export const arrayOf = (schema: z.ZodType): SchemaObject => ({
  type: 'array',
  items: jsonSchema(schema),
});

const API_ERROR: SchemaObject = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: {
          type: 'string',
          enum: [
            'BAD_REQUEST',
            'VALIDATION_FAILED',
            'UNAUTHENTICATED',
            'FORBIDDEN',
            'NOT_FOUND',
            'CONFLICT',
            'RATE_LIMITED',
            'PAYLOAD_TOO_LARGE',
            'UNSUPPORTED_MEDIA',
            'CSRF_FAILED',
            'INTERNAL',
          ] satisfies ApiErrorCode[],
        },
        message: { type: 'string' },
        fields: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Field path → message (422 VALIDATION_FAILED only)',
        },
      },
    },
  },
};

/** Every registered schema plus ApiError, for document.components.schemas. */
export function componentSchemas(): Record<string, SchemaObject> {
  const out: Record<string, SchemaObject> = { ApiError: API_ERROR };
  for (const [schema, name] of registry) out[name] = toOpenApi(schema);
  return out;
}

export const apiErrorResponse = (
  code: ApiErrorCode,
  description: string,
): ApiResponseNoStatusOptions => ({
  description: `${description} (error.code = ${code})`,
  schema: { $ref: '#/components/schemas/ApiError' },
});
