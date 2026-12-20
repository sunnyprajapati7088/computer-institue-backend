import { createHash, randomUUID } from 'node:crypto';
import {
  FileStorage,
  type FileVisibility,
  type StoredFile,
  type UploadInput,
} from './file-storage.js';

export interface CloudinaryCredentials {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

type FetchFn = typeof fetch;

const API = 'https://api.cloudinary.com/v1_1';
const CDN = 'https://res.cloudinary.com';
const TIMEOUT_MS = 20_000;

/** Cloudinary's API signature: SHA-1 of the sorted `k=v` pairs joined by `&`, followed by the API secret. */
export function signParams(
  params: Record<string, string | number>,
  apiSecret: string,
): string {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== '' && params[k] !== undefined)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1')
    .update(toSign + apiSecret, 'utf8')
    .digest('hex');
}

/** Signature component of a signed delivery URL: `s--<8 chars of base64url(sha1(path + secret))>--`. */
export function deliverySignature(path: string, apiSecret: string): string {
  const digest = createHash('sha1')
    .update(path + apiSecret, 'utf8')
    .digest('base64url');
  return `s--${digest.slice(0, 8)}--`;
}

const typeFor = (v: FileVisibility) =>
  v === 'private' ? 'authenticated' : 'upload';

/**
 * Cloudinary through its REST upload API with signed parameters (no SDK dependency).
 * Private files are uploaded with `type=authenticated`: they are only served through signed URLs.
 */
export class CloudinaryFileStorage extends FileStorage {
  readonly name = 'cloudinary';

  constructor(
    private readonly creds: CloudinaryCredentials,
    private readonly fetchFn: FetchFn = fetch,
  ) {
    super();
  }

  private async call(
    path: string,
    params: Record<string, string | number>,
    file?: { data: Buffer; mime: string },
  ): Promise<Record<string, unknown>> {
    const timestamp = Math.floor(Date.now() / 1000);
    const signed = { ...params, timestamp };
    const form = new FormData();
    for (const [k, v] of Object.entries(signed)) form.append(k, String(v));
    form.append('api_key', this.creds.apiKey);
    form.append('signature', signParams(signed, this.creds.apiSecret));
    if (file)
      form.append(
        'file',
        new Blob([new Uint8Array(file.data)], { type: file.mime }),
      );
    const res = await this.fetchFn(
      `${API}/${encodeURIComponent(this.creds.cloudName)}/image/${path}`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const body = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!res.ok) {
      // Cloudinary's message never contains the file or credentials; keep it for the server log.
      const msg = (body.error as { message?: string } | undefined)?.message;
      throw new Error(
        `Cloudinary ${path} failed with HTTP ${res.status}${msg ? `: ${msg}` : ''}`,
      );
    }
    return body;
  }

  async upload(input: UploadInput): Promise<StoredFile> {
    const body = await this.call(
      'upload',
      {
        // The folder inside the public_id works in both fixed and dynamic folder mode.
        public_id: `${input.folder}/${randomUUID()}`,
        type: typeFor(input.visibility),
        overwrite: 'false',
      },
      { data: input.data, mime: input.mime },
    );
    if (typeof body.public_id !== 'string')
      throw new Error('Cloudinary upload returned no public_id');
    return { key: body.public_id };
  }

  async delete(key: string, visibility: FileVisibility): Promise<void> {
    await this.call('destroy', {
      public_id: key,
      type: typeFor(visibility),
      invalidate: 'true',
    });
  }

  publicUrl(key: string): string {
    return `${CDN}/${this.creds.cloudName}/image/upload/f_auto,q_auto/${key}`;
  }

  signedUrl(key: string): string {
    const sig = deliverySignature(key, this.creds.apiSecret);
    return `${CDN}/${this.creds.cloudName}/image/authenticated/${sig}/${key}`;
  }
}
