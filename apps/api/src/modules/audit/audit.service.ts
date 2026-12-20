import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

type Db = PrismaService | Prisma.TransactionClient;

export interface AuditEntry {
  /** The signed-in user who did it (null for system jobs). */
  actorId: string | null;
  /** Verb in dotted form, e.g. "admission.approve". */
  action: string;
  /** Table / aggregate name, e.g. "admission". */
  entity: string;
  entityId?: string | null;
  /** Small, non-personal context (ids, old/new status). Never passwords, Aadhaar or contact details. */
  meta?: Prisma.InputJsonValue;
  ip?: string | null;
}

/**
 * Writes audit_logs rows. Pass the transaction client so the audit row commits (or rolls back)
 * together with the change it describes. The automatic interceptor for every admin write is Phase 6.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry, db: Db = this.prisma): Promise<void> {
    await db.auditLog.create({
      data: {
        actorId: entry.actorId,
        action: entry.action.slice(0, 60),
        entity: entry.entity.slice(0, 60),
        entityId: entry.entityId ?? null,
        ...(entry.meta === undefined ? {} : { meta: entry.meta }),
        ip: entry.ip ? entry.ip.slice(0, 64) : null,
      },
    });
  }
}
