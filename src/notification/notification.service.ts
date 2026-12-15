import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Notification } from './notification.entity';
import type { NotificationPageQueryDto } from './dto/notification-page-query.dto';

export const notificationLevels = {
  HALL_TICKET_ISSUED: 'info',
  HALL_TICKET_CALLED: 'call',
  HALL_PAUSED: 'warning',
  TICKET_REISSUED: 'info',
  RECEPTION_VERIFIED: 'action',
  VISIT_CANCELLED: 'warning',
  TRIAGE_STARTED: 'action',
  CLINIC_ASSIGNED: 'action',
  CLINIC_TRANSFERRED: 'action',
  ROOM_QUEUE_UPDATED: 'info',
  PATIENT_CALLED: 'call',
  TEMPORARILY_ABSENT: 'warning',
  PATIENT_RETURN_REPORTED: 'action',
  VISIT_REQUEUED: 'action',
  LAB_ORDERED: 'action',
  LAB_STARTED: 'info',
  LAB_RESULT_READY: 'info',
  LAB_CRITICAL_RESULT: 'warning',
  RE_EXAM_READY: 'call',
  VISIT_COMPLETED: 'info',
} as const;
@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(Notification)
    private readonly notifications: Repository<Notification>,
  ) {}

  create(
    data: Pick<Notification, 'userId' | 'visitId' | 'title' | 'message'> & {
      type: keyof typeof notificationLevels;
      eventKey?: string;
    } & Partial<Pick<Notification, 'metadata'>>,
    manager?: EntityManager,
  ) {
    for (const [field, max] of [
      ['type', 50],
      ['title', 255],
      ['message', Infinity],
    ] as const) {
      const value = data[field];
      if (typeof value !== 'string' || !value.trim() || value.length > max)
        throw new BadRequestException('Nội dung thông báo không hợp lệ.');
    }
    if (
      data.metadata != null &&
      (typeof data.metadata !== 'object' || Array.isArray(data.metadata))
    )
      throw new BadRequestException('Metadata thông báo phải là đối tượng JSON.');
    const repo = manager ? manager.getRepository(Notification) : this.notifications;
    const { eventKey, ...fields } = data;
    const key = eventKey ?? data.metadata?.stepId ?? data.visitId;
    if (!data.visitId || typeof key !== 'string' || !key.trim() || key.length > 256)
      throw new BadRequestException('Thiếu mã sự kiện thông báo.');
    const metadata = { ...data.metadata, eventKey: key, level: notificationLevels[data.type] };
    // A unique index arbitrates concurrent deliveries without changing read_at.
    return repo
      .createQueryBuilder()
      .insert()
      .into(Notification)
      .values({ ...fields, metadata })
      .orIgnore()
      .execute();
  }

  list(userId: string) {
    return this.notifications.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: 50,
    });
  }

  async page(userId: string, { limit, filter, cursor }: NotificationPageQueryDto) {
    const query = this.notifications
      .createQueryBuilder('notification')
      .where('notification.user_id = :userId', { userId });
    if (filter === 'unread') query.andWhere('notification.read_at IS NULL');
    if (filter === 'read') query.andWhere('notification.read_at IS NOT NULL');
    if (cursor) {
      // Read the anchor timestamp in PostgreSQL, preserving microsecond precision.
      // The anchor is scoped to the same user even when it has since been read.
      query.andWhere(
        `(notification.created_at, notification.id) < (
        SELECT anchor.created_at, anchor.id FROM notifications anchor
        WHERE anchor.id = :cursor AND anchor.user_id = :userId
      )`,
        { cursor },
      );
    }
    const [rows, counts] = await Promise.all([
      query
        .orderBy('notification.created_at', 'DESC')
        .addOrderBy('notification.id', 'DESC')
        .take(limit + 1)
        .getMany(),
      this.notifications
        .createQueryBuilder('notification')
        .select('COUNT(*)', 'total')
        .addSelect('COUNT(*) FILTER (WHERE notification.read_at IS NULL)', 'unread')
        .where('notification.user_id = :userId', { userId })
        .getRawOne<{ total: string; unread: string }>(),
    ]);
    const items = rows.slice(0, limit);
    return {
      items,
      nextCursor: rows.length > limit ? items[items.length - 1].id : null,
      total: Number(counts?.total || 0),
      unreadCount: Number(counts?.unread || 0),
    };
  }

  async markRead(id: string, userId: string) {
    const result = await this.notifications
      .createQueryBuilder()
      .update(Notification)
      .set({ readAt: () => 'COALESCE(read_at, CURRENT_TIMESTAMP)' })
      .where('id = :id AND user_id = :userId', { id, userId })
      .execute();
    if (!result.affected) throw new NotFoundException('Notification not found');
    const notification = await this.notifications.findOne({ where: { id, userId } });
    if (!notification) throw new NotFoundException('Notification not found');
    return notification;
  }

  async markAllRead(userId: string) {
    await this.notifications
      .createQueryBuilder()
      .update(Notification)
      .set({ readAt: new Date() })
      .where('user_id = :userId AND read_at IS NULL', { userId })
      .execute();
    return { success: true };
  }
}
