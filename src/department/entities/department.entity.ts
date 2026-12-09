import { vietnameseDepartmentName } from '../department-labels';
import { AfterLoad, Check, Column, Entity } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { RoomType } from '../enums/room-type.enum';

@Entity('departments')
@Check('ck_departments_code_present', `length(btrim("code")) > 0 AND "code" = btrim("code")`)
@Check('ck_departments_name_present', `length(btrim("name")) > 0`)
@Check('ck_departments_floor_range', `"floor" BETWEEN 0 AND 20`)
@Check('ck_departments_service_positive', `"avgServiceTimeMin" > 0`)
@Check('ck_departments_quota_positive', `"maxQuotaPerSlot" > 0`)
@Check('department_archive_inactive', `"archived_at" IS NULL OR "isActive" = false`)
@Check(
  'departments_canonical_room_type',
  `"roomType"::text IN ('RECEPTION','TRIAGE','CONSULTATION','LABORATORY','EMERGENCY')`,
)
export class Department extends BaseEntity {
  @AfterLoad()
  localizeName() {
    if (this.name) this.name = vietnameseDepartmentName(this.name);
  }

  @Column({ type: 'varchar', length: 50, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({
    type: 'enum',
    enum: RoomType,
    default: RoomType.CONSULTATION,
  })
  roomType: RoomType;

  @Column({ type: 'int', default: 0 })
  floor: number;

  @Column({ type: 'int', default: 15 })
  avgServiceTimeMin: number;

  @Column({ type: 'int', default: 40 })
  maxQuotaPerSlot: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'archived_at', type: 'timestamptz', nullable: true })
  archivedAt?: Date | null;
}
