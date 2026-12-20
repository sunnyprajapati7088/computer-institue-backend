import { HttpException } from '@nestjs/common';
import { enquirySchema, registerSchema } from '@vc/shared';
import { z } from 'zod';
import { toApiError } from '../filters/all-exceptions.filter.js';
import { ZodValidationPipe } from './zod-validation.pipe.js';

const meta = (schema: z.ZodType) => ({
  type: 'body' as const,
  metatype: undefined,
  data: undefined,
  schema,
});

async function failure(schema: z.ZodType, value: unknown) {
  try {
    await new ZodValidationPipe().transform(value, meta(schema));
  } catch (e) {
    return toApiError(e, true);
  }
  throw new Error('expected validation to fail');
}

describe('ZodValidationPipe', () => {
  it('returns the parsed (trimmed/normalised) value on success', async () => {
    const out = await new ZodValidationPipe().transform(
      {
        name: '  Ravi Kumar ',
        phone: '+91 98765 43210',
        email: 'RAVI@Example.com',
        subject: 'Other Enquiry',
        message: 'Hi',
      },
      meta(enquirySchema),
    );
    expect(out).toMatchObject({
      name: 'Ravi Kumar',
      phone: '9876543210',
      email: 'ravi@example.com',
    });
  });

  it('answers 422 VALIDATION_FAILED with a field → message map', async () => {
    const { status, body } = await failure(enquirySchema, {
      name: 'R',
      phone: '123',
      email: 'x',
      subject: 'Nope',
      message: '',
    });
    expect(status).toBe(422);
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(typeof body.error.message).toBe('string');
    expect(Object.keys(body.error.fields!).sort()).toEqual([
      'email',
      'message',
      'name',
      'phone',
      'subject',
    ]);
    expect(body.error.fields!.phone).toBe(
      'Enter a valid 10-digit mobile number',
    );
    expect(body.error.fields!.subject).toBe('Select a service');
  });

  it('puts refine errors on their path (confirmPassword)', async () => {
    const { body } = await failure(registerSchema, {
      fullName: 'Ravi Kumar',
      fatherName: 'Mohan Lal',
      dob: '2000-01-01',
      gender: 'MALE',
      mobile: '9876543210',
      email: 'r@x.in',
      address: 'Seohara',
      district: 'Bijnor',
      state: 'UP',
      pincode: '246746',
      aadhaar: '234567891234',
      aadhaarConsent: true,
      password: 'Secret123',
      confirmPassword: 'Secret124',
    });
    expect(body.error.fields).toEqual({
      confirmPassword: 'Passwords do not match',
    });
  });

  it('uses dotted paths for nested fields and _root for root issues', async () => {
    const nested = await failure(z.object({ a: z.object({ b: z.string() }) }), {
      a: { b: 1 },
    });
    expect(Object.keys(nested.body.error.fields!)).toEqual(['a.b']);
    const root = await failure(z.string(), 5);
    expect(Object.keys(root.body.error.fields!)).toEqual(['_root']);
  });

  it('skips parameters without a schema', async () => {
    const pipe = new ZodValidationPipe();
    await expect(
      pipe.transform('raw', { type: 'param', metatype: String, data: 'id' }),
    ).resolves.toBe('raw');
  });
});

describe('toApiError', () => {
  it('maps plain HTTP exceptions to ApiError codes', () => {
    expect(toApiError(new HttpException('Nope', 404), true)).toEqual({
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'Nope' } },
    });
    expect(toApiError(new HttpException('x', 413), true).body.error.code).toBe(
      'PAYLOAD_TOO_LARGE',
    );
  });

  it('never leaks internal error details in production', () => {
    const r = toApiError(
      new Error('relation "users" does not exist at /srv/app.js:10'),
      true,
    );
    expect(r).toEqual({
      status: 500,
      body: {
        error: {
          code: 'INTERNAL',
          message: 'Something went wrong. Please try again.',
        },
      },
    });
    expect(JSON.stringify(r)).not.toContain('users');
  });

  it('shows the message in development to ease debugging (still no stack)', () => {
    const r = toApiError(new Error('boom'), false);
    expect(r.body.error).toEqual({ code: 'INTERNAL', message: 'boom' });
  });
});
