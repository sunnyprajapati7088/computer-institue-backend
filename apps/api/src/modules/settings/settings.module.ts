import { Module } from '@nestjs/common';
import { SettingsController } from './settings.controller.js';

/** Public, allow-listed settings; admin editing in Phase 6. */
@Module({ controllers: [SettingsController] })
export class SettingsModule {}
