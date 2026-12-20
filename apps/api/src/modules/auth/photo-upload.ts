import { STUDENT_PHOTO_FIELD, UPLOAD_LIMITS } from '@vc/shared';

/** multer limits for forms with one photo: at most 2 MB (→ 413), a few small text fields, memory storage. */
export const PHOTO_MULTIPART_LIMITS = {
  fileSize: UPLOAD_LIMITS.maxBytes,
  files: 1,
  fields: 30,
  fieldSize: 8 * 1024,
  parts: 35,
};

/** OpenAPI multipart schema: the given fields plus the binary `photo` part. */
export function photoMultipartSchema(
  base: unknown,
  description: string,
): Record<string, unknown> {
  const b = (base ?? {}) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  return {
    ...b,
    type: 'object',
    properties: {
      ...b.properties,
      [STUDENT_PHOTO_FIELD]: { type: 'string', format: 'binary', description },
    },
    required: [...(b.required ?? []), STUDENT_PHOTO_FIELD],
  };
}
