import { Module } from '@nestjs/common';
import { JansevaController } from './janseva.controller.js';

@Module({ controllers: [JansevaController] })
export class JansevaModule {}
