import { Injectable } from '@nestjs/common';
import type {
  AdminUserDto,
  AuditLogDto,
  Paginated,
  auditLogQuerySchema,
  createStaffSchema,
  updateStaffSchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { isUniqueViolation } from '../../prisma/prisma-errors.js';
import { AuditService } from '../audit/audit.service.js';
import { PasswordService } from '../auth/password.service.js';
import {
  isUuid,
  istDayStart,
  notFound,
  pageArgs,
  toPage,
} from './admin-common.js';
import { ADMIN_MESSAGES, checkUserChange } from './admin-rules.js';

export type AuditLogQuery = z.output<typeof auditLogQuerySchema>;
type Tx = Prisma.TransactionClient;

const STAFF_ROLES = ['STAFF', 'ADMIN'] as const;
const USER_SELECT = {
  id: true,
  email: true,
  role: true,
  createdAt: true,
  lockedUntil: true,
  sessions: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { createdAt: true },
  },
} as const satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;

/**
 * Staff accounts (ADMIN_ONLY) and the audit log. Self and last-ADMIN rules are checked inside a
 * transaction that locks every ADMIN row (SELECT ... FOR UPDATE), so two admins demoting or deleting
 * each other at the same moment cannot leave the institute without an admin.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
  ) {}

  private toUser(u: UserRow, actor: AuthUser, now = new Date()): AdminUserDto {
    const last = u.sessions[0]?.createdAt;
    return {
      id: u.id,
      email: u.email,
      role: u.role === 'ADMIN' ? 'ADMIN' : 'STAFF',
      createdAt: u.createdAt.toISOString(),
      ...(last ? { lastLoginAt: last.toISOString() } : {}),
      locked: !!u.lockedUntil && u.lockedUntil > now,
      isMe: u.id === actor.id,
    };
  }

  async list(actor: AuthUser): Promise<AdminUserDto[]> {
    const rows = await this.prisma.user.findMany({
      where: { role: { in: [...STAFF_ROLES] } },
      orderBy: [{ role: 'asc' }, { email: 'asc' }],
      select: USER_SELECT,
    });
    return rows.map((u) => this.toUser(u, actor));
  }

  async create(
    actor: AuthUser,
    input: z.output<typeof createStaffSchema>,
    ip?: string,
  ): Promise<AdminUserDto> {
    const passwordHash = await this.passwords.hash(input.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            email: input.email,
            role: input.role,
            passwordHash,
            emailVerifiedAt: new Date(),
          },
          select: USER_SELECT,
        });
        await this.audit.log(
          {
            actorId: actor.id,
            action: 'user.create',
            entity: 'user',
            entityId: u.id,
            meta: { role: input.role },
            ip: ip ?? null,
          },
          tx,
        );
        return this.toUser(u, actor);
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ApiException('CONFLICT', ADMIN_MESSAGES.emailTaken, {
          email: ADMIN_MESSAGES.emailTaken,
        });
      throw err;
    }
  }

  /** Locks the ADMIN rows and returns the target (STAFF/ADMIN only, else 404) and the admin count. */
  private async lockAdmins(tx: Tx, id: string) {
    const admins = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM users WHERE role = 'ADMIN' FOR UPDATE`;
    const target = await tx.user.findUnique({
      where: { id },
      select: { id: true, role: true },
    });
    if (!target || target.role === 'STUDENT') throw notFound('User');
    return {
      target: { id: target.id, role: target.role as 'STAFF' | 'ADMIN' },
      adminCount: admins.length,
    };
  }

  /** Role and/or password. Either change ends that user's sessions (the actor keeps their own). */
  async update(
    actor: AuthUser,
    id: string,
    input: z.output<typeof updateStaffSchema>,
    ip?: string,
  ): Promise<AdminUserDto> {
    if (!isUuid(id)) throw notFound('User');
    const passwordHash = input.newPassword
      ? await this.passwords.hash(input.newPassword)
      : undefined;
    return this.prisma.$transaction(async (tx) => {
      const { target, adminCount } = await this.lockAdmins(tx, id);
      const check = checkUserChange({
        actorId: actor.id,
        target,
        change: { kind: 'update', role: input.role },
        adminCount,
      });
      if (!check.ok) throw new ApiException('CONFLICT', check.message);
      const roleChanged =
        input.role !== undefined && input.role !== target.role;
      await tx.user.update({
        where: { id },
        data: {
          ...(roleChanged ? { role: input.role } : {}),
          ...(passwordHash
            ? { passwordHash, failedLogins: 0, lockedUntil: null }
            : {}),
        },
      });
      let sessionsEnded = 0;
      if (roleChanged || passwordHash) {
        const { count } = await tx.session.deleteMany({
          where: {
            userId: id,
            ...(id === actor.id ? { id: { not: actor.sessionId } } : {}),
          },
        });
        sessionsEnded = count;
      }
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'user.update',
          entity: 'user',
          entityId: id,
          meta: {
            fields: [
              ...(input.role !== undefined ? ['role'] : []),
              ...(passwordHash ? ['password'] : []),
            ],
            ...(roleChanged ? { from: target.role, to: input.role } : {}),
            sessionsEnded,
          },
          ip: ip ?? null,
        },
        tx,
      );
      return this.toUser(
        await tx.user.findUniqueOrThrow({ where: { id }, select: USER_SELECT }),
        actor,
      );
    });
  }

  /** Deletes a staff account (sessions cascade; audit rows keep actor_id NULL = "deleted user"). */
  async remove(actor: AuthUser, id: string, ip?: string): Promise<void> {
    if (!isUuid(id)) throw notFound('User');
    await this.prisma.$transaction(async (tx) => {
      const { target, adminCount } = await this.lockAdmins(tx, id);
      const check = checkUserChange({
        actorId: actor.id,
        target,
        change: { kind: 'delete' },
        adminCount,
      });
      if (!check.ok) throw new ApiException('CONFLICT', check.message);
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.user.delete({ where: { id } });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'user.delete',
          entity: 'user',
          entityId: id,
          meta: { role: target.role },
          ip: ip ?? null,
        },
        tx,
      );
    });
  }

  // ---------- audit log ----------

  async auditLogs(query: AuditLogQuery): Promise<Paginated<AuditLogDto>> {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) createdAt.gte = istDayStart(query.from);
    if (query.to)
      createdAt.lt = new Date(istDayStart(query.to).getTime() + 86_400_000);
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.entity ? { entity: query.entity } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.from || query.to ? { createdAt } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
        select: {
          id: true,
          action: true,
          entity: true,
          entityId: true,
          meta: true,
          createdAt: true,
          actor: { select: { email: true } },
        },
      }),
    ]);
    return toPage(
      rows.map((r) => ({
        id: r.id,
        action: r.action,
        entity: r.entity,
        ...(r.entityId ? { entityId: r.entityId } : {}),
        ...(r.actor ? { actorEmail: r.actor.email } : {}),
        ...(r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta)
          ? { meta: r.meta as Record<string, unknown> }
          : {}),
        createdAt: r.createdAt.toISOString(),
      })),
      query,
      total,
    );
  }
}
