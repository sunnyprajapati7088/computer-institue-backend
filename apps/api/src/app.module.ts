import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AadhaarCryptoModule } from './common/crypto/aadhaar-crypto.module.js';
import { IdsModule } from './common/ids/ids.module.js';
import { RateLimitGuard } from './common/rate-limit/rate-limit.guard.js';
import { RateLimitModule } from './common/rate-limit/rate-limit.module.js';
import { ConfigModule } from './config/config.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AdmissionsModule } from './modules/admissions/admissions.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CsrfGuard } from './modules/auth/csrf.guard.js';
import { RolesGuard } from './modules/auth/roles.guard.js';
import { SessionGuard } from './modules/auth/session.guard.js';
import { CertificatesModule } from './modules/certificates/certificates.module.js';
import { CoursesModule } from './modules/courses/courses.module.js';
import { EnquiriesModule } from './modules/enquiries/enquiries.module.js';
import { ExamsModule } from './modules/exams/exams.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { GalleryModule } from './modules/gallery/gallery.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { JansevaModule } from './modules/janseva/janseva.module.js';
import { MailModule } from './modules/mail/mail.module.js';
import { MaintenanceModule } from './modules/maintenance/maintenance.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { StampOrdersModule } from './modules/stamp-orders/stamp-orders.module.js';
import { StampTypesModule } from './modules/stamp-types/stamp-types.module.js';
import { StudentsModule } from './modules/students/students.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    // infrastructure (global)
    ConfigModule,
    PrismaModule,
    RateLimitModule,
    IdsModule,
    AadhaarCryptoModule,
    AuthModule,
    // features
    HealthModule,
    CoursesModule,
    JansevaModule,
    StampTypesModule,
    MaintenanceModule,
    // later phases (empty for now)
    StudentsModule,
    AdmissionsModule,
    ExamsModule,
    CertificatesModule,
    EnquiriesModule,
    StampOrdersModule,
    GalleryModule,
    NotificationsModule,
    SettingsModule,
    FilesModule,
    MailModule,
    AuditModule,
    // Phase 6
    AdminModule,
  ],
  // Global guards run in this order: rate limit → session → CSRF → roles.
  providers: [
    { provide: APP_GUARD, useExisting: RateLimitGuard },
    { provide: APP_GUARD, useExisting: SessionGuard },
    { provide: APP_GUARD, useExisting: CsrfGuard },
    { provide: APP_GUARD, useExisting: RolesGuard },
  ],
})
export class AppModule {}
