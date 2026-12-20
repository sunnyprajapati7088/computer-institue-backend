import { Module } from '@nestjs/common';
import { StudentsController } from './students.controller.js';
import { StudentsService } from './students.service.js';

/** Student profile, photo, password and dashboard (/me/*). */
@Module({
  controllers: [StudentsController],
  providers: [StudentsService],
})
export class StudentsModule {}
