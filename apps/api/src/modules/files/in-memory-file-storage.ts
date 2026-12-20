import { randomUUID } from 'node:crypto';
import {
  FileStorage,
  type FileVisibility,
  type StoredFile,
  type UploadInput,
} from './file-storage.js';

/** Keeps files in process memory. Used by tests and by development without Cloudinary credentials. */
export class InMemoryFileStorage extends FileStorage {
  readonly name = 'memory';
  readonly files = new Map<string, UploadInput>();

  upload(input: UploadInput): Promise<StoredFile> {
    const key = `${input.folder}/${randomUUID()}`;
    this.files.set(key, input);
    return Promise.resolve({ key });
  }

  delete(key: string, _visibility: FileVisibility): Promise<void> {
    this.files.delete(key);
    return Promise.resolve();
  }

  publicUrl(key: string): string {
    return `memory://public/${key}`;
  }

  signedUrl(key: string): string {
    return `memory://signed/${key}`;
  }
}
