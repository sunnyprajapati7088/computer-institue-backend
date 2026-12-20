import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service.js';

/** audit_logs writer (AuditService). The interceptor for every admin write comes in Phase 6 (PROJECT_PLAN.md §3.4). */
@Global()
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
