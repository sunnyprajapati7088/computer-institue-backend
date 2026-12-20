import { Module } from '@nestjs/common';
import { AdminCertificatesController } from './admin-certificates.controller.js';
import { CertificateIssuer } from './certificate-issuer.js';
import { CertificatesController } from './certificates.controller.js';
import { CertificatesService } from './certificates.service.js';
import { MeCertificatesController } from './me-certificates.controller.js';

/**
 * Certificates (Phase 5): public verify, student list/detail/PDF/email, admin revoke/restore.
 * CertificateIssuer creates the certificate inside the exam marking transaction (ExamsModule imports this
 * module); the daily cron (MaintenanceModule) backfills missing ones and sends the "ready" notices.
 */
@Module({
  controllers: [
    CertificatesController,
    MeCertificatesController,
    AdminCertificatesController,
  ],
  providers: [CertificateIssuer, CertificatesService],
  exports: [CertificateIssuer, CertificatesService],
})
export class CertificatesModule {}
