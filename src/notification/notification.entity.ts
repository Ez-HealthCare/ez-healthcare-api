import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../database/entities/base.entity';
import { User } from '../database/entities/user.entity';
import type { Visit } from '../visit/entities/visit.entity';

@Entity('notifications')
@Check('ck_notification_type_present', `length(btrim(type)) > 0`)
@Check('ck_notification_title_present', `length(btrim(title)) > 0`)
@Check('ck_notification_message_present', `length(btrim(message)) > 0`)
@Check('ck_notification_metadata_object', `metadata IS NULL OR jsonb_typeof(metadata) = 'object'`)
@Check('ck_notification_read_finite', `read_at IS NULL OR isfinite(read_at)`)
@Index('idx_notification_user_created', ['userId', 'createdAt'])
export class Notification extends BaseEntity {
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'FK_notification_user' })
  user: User;

  @Column({ name: 'visit_id', type: 'uuid', nullable: true })
  visitId?: string;

  @ManyToOne('Visit', { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'visit_id', foreignKeyConstraintName: 'FK_notification_visit' })
  visit?: Visit;

  @Column({ type: 'varchar', length: 50 })
  type: string;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ type: 'text' })
  message: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata?: Record<string, unknown>;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt?: Date;
}
