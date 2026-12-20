import { Global, Logger, Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { CloudinaryFileStorage } from './cloudinary-file-storage.js';
import { FileStorage } from './file-storage.js';
import { FilesService } from './files.service.js';
import { InMemoryFileStorage } from './in-memory-file-storage.js';
import { UnconfiguredFileStorage } from './unconfigured-file-storage.js';

/**
 * Picks the storage provider: Cloudinary when CLOUDINARY_* are all set (and not under tests),
 * otherwise in-memory files (development). Production without Cloudinary rejects uploads.
 */
export function createFileStorage(config: AppConfig): FileStorage {
  const env = config.env;
  const creds =
    env.CLOUDINARY_CLOUD_NAME &&
    env.CLOUDINARY_API_KEY &&
    env.CLOUDINARY_API_SECRET
      ? {
          cloudName: env.CLOUDINARY_CLOUD_NAME,
          apiKey: env.CLOUDINARY_API_KEY,
          apiSecret: env.CLOUDINARY_API_SECRET,
        }
      : undefined;
  if (env.NODE_ENV === 'test') return new InMemoryFileStorage();
  if (creds) return new CloudinaryFileStorage(creds);
  if (config.isProduction) {
    // Do not take the whole API down: forms without a file keep working, uploads answer 500.
    new Logger('Files').error(
      'Cloudinary is not configured (CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET): uploads are disabled.',
    );
    return new UnconfiguredFileStorage();
  }
  new Logger('Files').warn(
    'Cloudinary is not configured: uploads are kept in memory (development only).',
  );
  return new InMemoryFileStorage();
}

/** Cloudinary storage with signed URLs, upload validation (magic bytes, size). */
@Global()
@Module({
  providers: [
    {
      provide: FileStorage,
      useFactory: createFileStorage,
      inject: [AppConfig],
    },
    FilesService,
  ],
  exports: [FilesService, FileStorage],
})
export class FilesModule {}
