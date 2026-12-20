import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CertificatesService } from '../certificates/certificates.service.js';
import type { CronResult } from '../../openapi/dto-schemas.js';

/** Longest rate-limit window in use; rows older than this can no longer matter. */
const RATE_LIMIT_RETENTION_MS = 24 * 3600_000;

@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly certificates: CertificatesService,
  ) {}

  /**
   * Daily job: delete expired or used OTP codes, expired sessions and old rate-limit windows; create any
   * missing certificate for passed attempts; tell students (once) that their certificate is ready.
   */
  async runDaily(now = new Date()): Promise<CronResult> {
    const [otp, sessions, rateLimits] = await this.prisma.$transaction([
      this.prisma.otpCode.deleteMany({
        where: { OR: [{ expiresAt: { lte: now } }, { usedAt: { not: null } }] },
      }),
      this.prisma.session.deleteMany({ where: { expiresAt: { lte: now } } }),
      this.prisma.rateLimit.deleteMany({
        where: {
          windowStart: {
            lt: new Date(now.getTime() - RATE_LIMIT_RETENTION_MS),
          },
        },
      }),
    ]);
    const certificates = await this.certificates.runDaily(now);
    const result: CronResult = {
      ok: true,
      deleted: {
        otpCodes: otp.count,
        sessions: sessions.count,
        rateLimits: rateLimits.count,
      },
      certificates,
    };
    this.logger.log(
      `Cron: deleted ${JSON.stringify(result.deleted)}, certificates ${JSON.stringify(certificates)}`,
    );
    return result;
  }
}
