import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  ENQUIRY_SUBJECT_CODES,
  type AdminEnquiryDto,
  type AdminNotificationRowDto,
  type AdminStampOrderDto,
  type EnquirySubject,
  type Paginated,
  type adminEnquiriesQuerySchema,
  type adminStampOrdersQuerySchema,
  type sendNotificationSchema,
  type updateEnquirySchema,
  type updateStampOrderSchema,
} from '@vc/shared';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { FilesService } from '../files/files.service.js';
import {
  changedFields,
  ilike,
  isUuid,
  notFound,
  pageArgs,
  searchOf,
  toPage,
  type ListQuery,
} from './admin-common.js';
import { ADMIN_MESSAGES, canMoveStampOrder } from './admin-rules.js';

export type EnquiriesQuery = z.output<typeof adminEnquiriesQuerySchema>;
export type StampOrdersQuery = z.output<typeof adminStampOrdersQuerySchema>;
export type UpdateEnquiryInput = z.output<typeof updateEnquirySchema>;
export type UpdateStampOrderInput = z.output<typeof updateStampOrderSchema>;
export type SendNotificationInput = z.output<typeof sendNotificationSchema>;

const SUBJECT_LABEL = Object.fromEntries(
  Object.entries(ENQUIRY_SUBJECT_CODES).map(([label, code]) => [code, label]),
) as Record<string, EnquirySubject>;

type EnquiryRow = Prisma.EnquiryGetPayload<object>;
type StampOrderRow = Prisma.StampOrderGetPayload<object>;

/** Enquiries, stamp orders and notifications (STAFF and ADMIN). */
@Injectable()
export class AdminInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  // ---------- enquiries ----------

  private toEnquiry(r: EnquiryRow): AdminEnquiryDto {
    return {
      id: r.id,
      name: r.name,
      phone: r.phone,
      email: r.email,
      subject: SUBJECT_LABEL[r.subject] ?? 'Other Enquiry',
      message: r.message,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async enquiries(query: EnquiriesQuery): Promise<Paginated<AdminEnquiryDto>> {
    const q = searchOf(query.q);
    const where: Prisma.EnquiryWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(q
        ? {
            OR: [
              { name: ilike(q) },
              { email: ilike(q) },
              { phone: { contains: q } },
              { message: ilike(q) },
            ],
          }
        : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.enquiry.count({ where }),
      this.prisma.enquiry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
    ]);
    return toPage(
      rows.map((r) => this.toEnquiry(r)),
      query,
      total,
    );
  }

  async updateEnquiry(
    actor: AuthUser,
    id: string,
    input: UpdateEnquiryInput,
    ip?: string,
  ): Promise<AdminEnquiryDto> {
    if (!isUuid(id)) throw notFound('Enquiry');
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.enquiry.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!before) throw notFound('Enquiry');
      const row = await tx.enquiry.update({
        where: { id },
        data: { status: input.status },
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'enquiry.update',
          entity: 'enquiry',
          entityId: id,
          meta: { from: before.status, to: input.status },
          ip: ip ?? null,
        },
        tx,
      );
      return this.toEnquiry(row);
    });
  }

  // ---------- stamp orders ----------

  private toStampOrder(r: StampOrderRow): AdminStampOrderDto {
    return {
      id: r.id,
      orderNo: r.orderNo,
      customerName: r.customerName,
      mobile: r.mobile,
      ...(r.email ? { email: r.email } : {}),
      stampType: r.stampType,
      ...(r.size ? { size: r.size } : {}),
      quantity: r.quantity,
      requiredText: r.requiredText,
      address: r.address,
      ...(r.referenceImageKey
        ? { referenceImageUrl: this.files.signedUrl(r.referenceImageKey) }
        : {}),
      status: r.status,
      ...(r.price !== null ? { price: r.price } : {}),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  async stampOrders(
    query: StampOrdersQuery,
  ): Promise<Paginated<AdminStampOrderDto>> {
    const q = searchOf(query.q);
    const where: Prisma.StampOrderWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(q
        ? {
            OR: [
              { orderNo: ilike(q) },
              { customerName: ilike(q) },
              { mobile: { contains: q } },
              { stampType: ilike(q) },
            ],
          }
        : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.stampOrder.count({ where }),
      this.prisma.stampOrder.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
    ]);
    return toPage(
      rows.map((r) => this.toStampOrder(r)),
      query,
      total,
    );
  }

  /**
   * Status may only move along STAMP_ORDER_FLOW (else 409). The update is conditional on the status that
   * was checked (WHERE status = <from>), so two concurrent moves cannot both pass the check.
   */
  async updateStampOrder(
    actor: AuthUser,
    id: string,
    input: UpdateStampOrderInput,
    ip?: string,
  ): Promise<AdminStampOrderDto> {
    if (!isUuid(id)) throw notFound('Stamp order');
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.stampOrder.findUnique({
        where: { id },
        select: { status: true, orderNo: true },
      });
      if (!before) throw notFound('Stamp order');
      const to = input.status ?? before.status;
      // Only a requested status change is checked; a price-only PATCH keeps the status as it is.
      if (input.status !== undefined && !canMoveStampOrder(before.status, to))
        throw new ApiException(
          'CONFLICT',
          ADMIN_MESSAGES.stampFlow(before.status, to),
        );
      const { count } = await tx.stampOrder.updateMany({
        where: { id, status: before.status },
        data: {
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.price !== undefined ? { price: input.price } : {}),
        },
      });
      if (count === 0)
        throw new ApiException(
          'CONFLICT',
          'This order was changed by someone else. Please reload and try again.',
        );
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'stamp_order.update',
          entity: 'stamp_order',
          entityId: id,
          meta: {
            orderNo: before.orderNo,
            fields: changedFields(input),
            ...(input.status !== undefined && input.status !== before.status
              ? { from: before.status, to: input.status }
              : {}),
          },
          ip: ip ?? null,
        },
        tx,
      );
      return this.toStampOrder(
        await tx.stampOrder.findUniqueOrThrow({ where: { id } }),
      );
    });
  }

  // ---------- notifications ----------

  /**
   * ALL: one row per verified student, written with ONE createMany; STUDENT: one row for that Reg No.
   * Every row of a send shares a batch id (the history groups by it). Audit meta has counts, never the text.
   */
  async sendNotification(
    actor: AuthUser,
    input: SendNotificationInput,
    ip?: string,
  ): Promise<{ sent: number }> {
    const batchId = randomUUID();
    let studentIds: string[];
    if (input.audience === 'STUDENT') {
      const s = await this.prisma.student.findFirst({
        where: {
          regNo: input.regNo ?? '',
          user: { emailVerifiedAt: { not: null } },
        },
        select: { id: true },
      });
      if (!s)
        throw new ApiException('VALIDATION_FAILED', ADMIN_MESSAGES.notStudent, {
          regNo: ADMIN_MESSAGES.notStudent,
        });
      studentIds = [s.id];
    } else {
      studentIds = (
        await this.prisma.student.findMany({
          where: {
            regNo: { not: null },
            user: { emailVerifiedAt: { not: null } },
          },
          select: { id: true },
        })
      ).map((s) => s.id);
      if (!studentIds.length)
        throw new ApiException('CONFLICT', ADMIN_MESSAGES.noStudents);
    }
    const sent = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.notification.createMany({
        data: studentIds.map((studentId) => ({
          studentId,
          title: input.title,
          body: input.body,
          batchId,
          audience: input.audience,
          sentById: actor.id,
        })),
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'notification.send',
          entity: 'notification',
          entityId: batchId,
          meta: {
            audience: input.audience,
            recipients: count,
            ...(input.audience === 'STUDENT'
              ? { studentId: studentIds[0] }
              : {}),
          },
          ip: ip ?? null,
        },
        tx,
      );
      return count;
    });
    return { sent };
  }

  /** Admin sends, one row per send (batch), newest first. */
  async notificationHistory(
    query: ListQuery,
  ): Promise<Paginated<AdminNotificationRowDto>> {
    const { skip, take } = pageArgs(query);
    const [countRows, rows] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(DISTINCT batch_id)::int AS total FROM notifications WHERE batch_id IS NOT NULL`,
      this.prisma.$queryRaw<
        {
          title: string;
          body: string;
          audience: string | null;
          recipients: number;
          sent_at: Date;
          student_id: string | null;
        }[]
      >`
        SELECT min(title) AS title, min(body) AS body, min(audience) AS audience,
               count(*)::int AS recipients, min(created_at) AS sent_at,
               (array_agg(student_id ORDER BY id))[1]::text AS student_id
        FROM notifications WHERE batch_id IS NOT NULL
        GROUP BY batch_id
        ORDER BY min(created_at) DESC, batch_id DESC
        LIMIT ${take} OFFSET ${skip}`,
    ]);
    const single = rows
      .filter((r) => r.audience === 'STUDENT' && r.student_id)
      .map((r) => r.student_id!);
    const students = single.length
      ? await this.prisma.student.findMany({
          where: { id: { in: single } },
          select: { id: true, regNo: true, fullName: true },
        })
      : [];
    const byId = new Map(students.map((s) => [s.id, s]));
    return toPage(
      rows.map((r) => {
        const audience = r.audience === 'STUDENT' ? 'STUDENT' : 'ALL';
        const s = r.student_id ? byId.get(r.student_id) : undefined;
        return {
          title: r.title,
          body: r.body,
          audience,
          ...(audience === 'STUDENT' && s
            ? { studentName: s.fullName, regNo: s.regNo ?? '' }
            : {}),
          recipients: r.recipients,
          sentAt: new Date(r.sent_at).toISOString(),
        } satisfies AdminNotificationRowDto;
      }),
      query,
      countRows[0]?.total ?? 0,
    );
  }
}
