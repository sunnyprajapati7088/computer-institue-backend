import { Module } from '@nestjs/common';
import { CertificatesModule } from '../certificates/certificates.module.js';
import { ExamsModule } from '../exams/exams.module.js';
import { AdminAdmissionsController } from './admin-admissions.controller.js';
import { AdmissionsService } from './admissions.service.js';
import { MeAdmissionsController } from './me-admissions.controller.js';

/**
 * Online admission: students apply (/me/admissions), admins/staff approve or reject (/admin/admissions).
 * Admission numbers come from IdGeneratorService.nextAdmissionNo inside the insert transaction.
 * The printable A4 form is rendered by the web app from GET /me/admissions/:id (no server PDF in Phase 3).
 */
@Module({
  imports: [ExamsModule, CertificatesModule],
  controllers: [MeAdmissionsController, AdminAdmissionsController],
  providers: [AdmissionsService],
  exports: [AdmissionsService],
})
export class AdmissionsModule {}
