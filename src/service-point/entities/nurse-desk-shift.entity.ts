import { ForeignKey } from 'typeorm';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import { ServicePoint } from './service-point.entity';
@Entity('nurse_desk_shifts')
@Index('uq_nurse_point_shift', ['pointId', 'shiftDate', 'shiftType'], { unique: true })
@Index('uq_nurse_staff_shift', ['nurseId', 'shiftDate', 'shiftType'], { unique: true })
@Check('ck_nurse_shift_type', `shift_type IN ('MORNING','AFTERNOON')`)
@Check('ck_nurse_shift_order', `shift_ends_at > shift_starts_at`)
@ForeignKey('StaffProfile', ['nurseId'], ['userId'])
export class NurseDeskShift extends BaseEntity {
  @Column({ name: 'point_id', type: 'uuid' }) pointId: string;
  @ManyToOne(() => ServicePoint, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'point_id', foreignKeyConstraintName: 'nurse_desk_shifts_point_id_fkey' })
  point: ServicePoint;
  @Column({ name: 'nurse_id', type: 'uuid' }) nurseId: string;
  @ManyToOne(() => User, { createForeignKeyConstraints: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'nurse_id', foreignKeyConstraintName: 'nurse_desk_shifts_nurse_id_fkey' })
  nurse: User;
  @Column({ name: 'shift_date', type: 'date' }) shiftDate: string;
  @Column({ name: 'shift_type', type: 'varchar', length: 16 }) shiftType: string;
  @Column({ name: 'accepting_calls', type: 'boolean', default: true }) acceptingCalls: boolean;
  @Column({
    name: 'shift_starts_at',
    type: 'timestamptz',
    asExpression: `(shift_date + CASE shift_type WHEN 'MORNING' THEN time '07:00' ELSE time '13:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh'`,
    generatedType: 'STORED',
    insert: false,
    update: false,
  })
  shiftStartsAt: Date;
  @Column({
    name: 'shift_ends_at',
    type: 'timestamptz',
    asExpression: `(shift_date + CASE shift_type WHEN 'MORNING' THEN time '11:30' ELSE time '17:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh'`,
    generatedType: 'STORED',
    insert: false,
    update: false,
  })
  shiftEndsAt: Date;
}
