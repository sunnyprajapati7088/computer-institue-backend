import { Module } from '@nestjs/common';
import { CertificatesModule } from '../certificates/certificates.module.js';
import { AdminAttemptsController } from './admin-attempts.controller.js';
import { ExamClock } from './exam-clock.js';
import { ExamsService } from './exams.service.js';
import { MeExamsController } from './me-exams.controller.js';

/**
 * Online exam (PROJECT_PLAN.md §3.5): /me/exams, /me/attempts, /me/results for students and
 * /admin/attempts/:id/reset for admin/staff. ExamsService also fills AdmissionDetailDto.attempt.
 */
@Module({
  imports: [CertificatesModule],
  controllers: [MeExamsController, AdminAttemptsController],
  providers: [ExamsService, ExamClock],
  exports: [ExamsService],
})
export class ExamsModule {}
