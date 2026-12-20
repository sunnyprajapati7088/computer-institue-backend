/** Image types accepted for uploads, detected from the file's first bytes (never from the client's MIME type). */
export type SniffedImage = {
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (buf: Uint8Array, bytes: number[], offset = 0): boolean =>
  buf.length >= offset + bytes.length &&
  bytes.every((b, i) => buf[offset + i] === b);

const ascii = (s: string): number[] => Array.from(Buffer.from(s, 'latin1'));

/** Returns the image type for JPEG, PNG or WebP magic bytes, else null. */
export function sniffImage(buf: Uint8Array): SniffedImage | null {
  if (startsWith(buf, [0xff, 0xd8, 0xff]))
    return { mime: 'image/jpeg', ext: 'jpg' };
  if (startsWith(buf, PNG)) return { mime: 'image/png', ext: 'png' };
  // RIFF <4-byte size> WEBP VP8(space|L|X)
  if (
    startsWith(buf, ascii('RIFF')) &&
    startsWith(buf, ascii('WEBP'), 8) &&
    startsWith(buf, ascii('VP8'), 12)
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}
