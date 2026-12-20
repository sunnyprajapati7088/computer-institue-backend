import { FileStorage, type StoredFile } from './file-storage.js';

/** Production without Cloudinary credentials: every upload fails (500), URLs are empty. */
export class UnconfiguredFileStorage extends FileStorage {
  readonly name = 'unconfigured';

  upload(): Promise<StoredFile> {
    return Promise.reject(new Error('File storage is not configured'));
  }

  delete(): Promise<void> {
    return Promise.resolve();
  }

  publicUrl(): string {
    return '';
  }

  signedUrl(): string {
    return '';
  }
}
