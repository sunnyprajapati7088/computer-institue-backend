import { Module } from '@nestjs/common';
import { GalleryController } from './gallery.controller.js';

/** Public gallery list; admin upload in Phase 6. */
@Module({ controllers: [GalleryController] })
export class GalleryModule {}
