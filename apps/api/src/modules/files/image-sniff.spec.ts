import { ApiException } from '../../common/errors/api-exception.js';
import { toApiError } from '../../common/filters/all-exceptions.filter.js';
import { deliverySignature, signParams } from './cloudinary-file-storage.js';
import { validateImage } from './files.service.js';
import { sniffImage } from './image-sniff.js';

const bytes = (...b: number[]) => Buffer.from(b);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46);
const PNG = bytes(
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  0x0d,
);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  bytes(0x24, 0, 0, 0),
  Buffer.from('WEBPVP8 '),
]);

describe('sniffImage (magic bytes)', () => {
  it('detects JPEG, PNG and WebP', () => {
    expect(sniffImage(JPEG)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(sniffImage(PNG)).toEqual({ mime: 'image/png', ext: 'png' });
    expect(sniffImage(WEBP)).toEqual({ mime: 'image/webp', ext: 'webp' });
  });

  it.each([
    ['text', Buffer.from('hello, I am a .png')],
    ['empty', Buffer.alloc(0)],
    ['truncated PNG', PNG.subarray(0, 5)],
    ['GIF', Buffer.from('GIF89a......')],
    ['PDF', Buffer.from('%PDF-1.7')],
    [
      'RIFF that is not WebP (WAV)',
      Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1'),
    ],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
  ])('rejects %s', (_name, buf) => {
    expect(sniffImage(buf)).toBeNull();
  });
});

describe('validateImage', () => {
  const status = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(ApiException);
      return toApiError(e, true);
    }
    throw new Error('expected an error');
  };

  it('accepts a real image within the limit', () => {
    expect(validateImage({ buffer: PNG, size: PNG.length })).toMatchObject({
      mime: 'image/png',
    });
  });

  it('rejects oversize files with 413 PAYLOAD_TOO_LARGE', () => {
    const big = Buffer.concat([PNG, Buffer.alloc(100)]);
    const r = status(() =>
      validateImage({ buffer: big, size: big.length }, 50),
    );
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects fake images with 415 UNSUPPORTED_MEDIA, whatever the client said', () => {
    const fake = Buffer.from('not really a png');
    const r = status(() => validateImage({ buffer: fake, size: fake.length }));
    expect(r.status).toBe(415);
    expect(r.body.error.code).toBe('UNSUPPORTED_MEDIA');
  });
});

describe('Cloudinary signing', () => {
  it('signs sorted params followed by the secret (SHA-1), skipping empty values', () => {
    // Example from Cloudinary's "Generating authentication signatures" docs.
    expect(
      signParams(
        {
          timestamp: 1315060510,
          public_id: 'sample_image',
          eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
          empty: '',
        },
        'abcd',
      ),
    ).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });

  it('builds the s--xxxxxxxx-- delivery signature', () => {
    expect(deliverySignature('vc/stamp-orders/abc', 'secret')).toMatch(
      /^s--[A-Za-z0-9_-]{8}--$/,
    );
  });
});
