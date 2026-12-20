import { Injectable } from '@nestjs/common';
import type { NotificationListDto } from '@vc/shared';
import type { AuthUser } from '../../common/auth-user.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

type Db = PrismaService | Prisma.TransactionClient;

export interface NewNotification {
  /** Recipient student; null sends it to every student. */
  studentId: string | null;
  title: string;
  body: string;
}

/** Student notifications: rows created by the system and by staff (admin panel), and the student's own list. */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates one notification row; pass the transaction client to commit it with the change it announces. */
  async create(input: NewNotification, db: Db = this.prisma): Promise<void> {
    await db.notification.create({
      data: {
        studentId: input.studentId,
        title: input.title.slice(0, 150),
        body: input.body.slice(0, 2000),
      },
    });
  }

  /** Unread notifications of a student (dashboard badge). */
  unreadCount(studentId: string, db: Db = this.prisma): Promise<number> {
    return db.notification.count({ where: { studentId, readAt: null } });
  }

  private async studentIdOf(user: AuthUser): Promise<string> {
    const row = await this.prisma.student.findUnique({
      where: { userId: user.id },
      select: { id: true, regNo: true },
    });
    if (!row?.regNo)
      throw new ApiException('NOT_FOUND', 'Student profile not found.');
    return row.id;
  }

  /** My notifications, newest first, with the unread count. */
  async listMine(
    user: AuthUser,
    page: { page: number; limit: number },
  ): Promise<NotificationListDto> {
    const studentId = await this.studentIdOf(user);
    const where = { studentId };
    const [total, unread, rows] = await this.prisma.$transaction([
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { studentId, readAt: null } }),
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page.page - 1) * page.limit,
        take: page.limit,
        select: {
          id: true,
          title: true,
          body: true,
          createdAt: true,
          readAt: true,
        },
      }),
    ]);
    return {
      items: rows.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        createdAt: n.createdAt.toISOString(),
        ...(n.readAt ? { readAt: n.readAt.toISOString() } : {}),
      })),
      page: page.page,
      limit: page.limit,
      total,
      unread,
    };
  }

  /** Marks my notifications read (the given ids, or all). Other students' ids are silently ignored. */
  async markRead(
    user: AuthUser,
    input: { ids?: string[]; all?: true },
  ): Promise<number> {
    const studentId = await this.studentIdOf(user);
    const { count } = await this.prisma.notification.updateMany({
      where: {
        studentId,
        readAt: null,
        ...(input.all ? {} : { id: { in: input.ids ?? [] } }),
      },
      data: { readAt: new Date() },
    });
    return count;
  }
}
