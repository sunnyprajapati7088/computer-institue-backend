import { Module } from '@nestjs/common';
import { StampTypesController } from './stamp-types.controller.js';

@Module({ controllers: [StampTypesController] })
export class StampTypesModule {}
