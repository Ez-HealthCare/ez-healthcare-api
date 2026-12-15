import { Check, Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
@Entity('service_points')
@Index('uq_service_point_kind_code', ['kind', 'code'], { unique: true })
@Check('ck_service_point_kind', `kind IN ('RECEPTION','TRIAGE')`)
@Check('ck_service_point_code', `code ~ '^(0[1-9]|[1-9][0-9])$'`)
@Check('ck_service_point_status', `status IN ('ACTIVE','PAUSED','ARCHIVED')`)
@Check(
  'ck_service_point_archive_time',
  `archived_at IS NULL OR (status='ARCHIVED' AND isfinite(archived_at))`,
)
@Check('ck_service_point_name', `length(trim(name)) > 0`)
export class ServicePoint extends BaseEntity {
  @Column({ type: 'varchar', length: 16 }) kind: 'RECEPTION' | 'TRIAGE';
  @Column({ type: 'varchar', length: 2 }) code: string;
  @Column({ type: 'varchar', length: 120 }) name: string;
  @Column({ type: 'varchar', length: 255, default: '' }) location: string;
  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true }) archivedAt?: Date | null;
  @Column({ type: 'varchar', length: 16, default: 'ACTIVE' }) status:
    'ACTIVE' | 'PAUSED' | 'ARCHIVED';
}
