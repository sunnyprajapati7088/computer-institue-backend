import { Injectable, Logger } from '@nestjs/common';
import { UPLOAD_LIMITS } from '@vc/shared';
import { ApiException } from '../../common/errors/api-exception.js';
import {
  FileStorage,
  type FileVisibility,
  type StoredFile,
} from './file-storage.js';
import { sniffImage, type SniffedImage } from './image-sniff.js';

/** The part of a multer file this service needs (memory storage). */
export interface UploadedFileLike {
  buffer: Buffer;
  size: number;
}

/**
 * Checks an uploaded image: size ≤ UPLOAD_LIMITS.maxBytes (413 PAYLOAD_TOO_LARGE) and real
 * JPEG/PNG/WebP content by magic bytes (415 UNSUPPORTED_MEDIA). The client's MIME type and file name are ignored.
 */
export function validateImage(
  file: UploadedFileLike,
  maxBytes: number = UPLOAD_LIMITS.maxBytes,
): SniffedImage {
  const size = file.buffer?.length ?? file.size;
  if (size > maxBytes) {
    throw new ApiException(
      'PAYLOAD_TOO_LARGE',
      `The image must be at most ${Math.round(maxBytes / 1024 / 1024)} MB.`,
    );
  }
  const type = size > 0 ? sniffImage(file.buffer) : null;
  if (
    !type ||
    !(UPLOAD_LIMITS.imageTypes as readonly string[]).includes(type.mime)
  ) {
    throw new ApiException(
      'UNSUPPORTED_MEDIA',
      'The image must be a JPEG, PNG or WebP file.',
    );
  }
  return type;
}

/** Upload validation + storage (Cloudinary, or in memory for tests / local development). */
@Injectable()
export class FilesService {
  private readonly logger = new Logger('Files');

  constructor(private readonly storage: FileStorage) {}

  /** Validates and stores an image; returns the storage key to save in the database. */
  async storeImage(
    file: UploadedFileLike,
    folder: string,
    visibility: FileVisibility,
  ): Promise<StoredFile> {
    const type = validateImage(file);
    return this.storage.upload({
      data: file.buffer,
      mime: type.mime,
      folder,
      visibility,
    });
  }

  /** Best-effort delete (e.g. when the database write after an upload failed). Never throws. */
  async deleteQuietly(key: string, visibility: FileVisibility): Promise<void> {
    try {
      await this.storage.delete(key, visibility);
    } catch (err) {
      this.logger.warn(
        `Could not delete an orphaned upload: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  publicUrl(key: string): string {
    return this.storage.publicUrl(key);
  }

  /** URL for a private (authenticated) asset, e.g. a stamp-order reference image in the admin panel. */
  signedUrl(key: string): string {
    return this.storage.signedUrl(key);
  }
}
