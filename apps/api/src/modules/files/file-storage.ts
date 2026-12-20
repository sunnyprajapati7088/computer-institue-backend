/** Who may fetch a stored file: public assets get a plain CDN URL, private ones only signed URLs. */
export type FileVisibility = 'public' | 'private';

export interface UploadInput {
  data: Buffer;
  /** Sniffed MIME type, e.g. image/png. */
  mime: string;
  /** Folder (prefix) for the key, e.g. vc/stamp-orders. */
  folder: string;
  visibility: FileVisibility;
}

export interface StoredFile {
  /** Opaque storage key (Cloudinary public_id). Store this in the database. */
  key: string;
}

/**
 * Storage provider. Injected with the FileStorage class as the token, so tests and local
 * development swap in InMemoryFileStorage and never call Cloudinary.
 */
export abstract class FileStorage {
  abstract readonly name: string;
  abstract upload(input: UploadInput): Promise<StoredFile>;
  abstract delete(key: string, visibility: FileVisibility): Promise<void>;
  /** Delivery URL of a public asset. */
  abstract publicUrl(key: string): string;
  /** URL for a private asset that only works with a signature (for admin / student views). */
  abstract signedUrl(key: string): string;
}
