import { ForeignKey } from 'typeorm';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import { ShiftType } from '../../department/enums/shift-type.enum';

@Entity('reception_desk_shifts')
@Check('ck_reception_shift_time_order', `shift_ends_at > shift_starts_at`)
@Check('reception_desk_shifts_shift_type_check', `shift_type IN ('MORNING','AFTERNOON')`)
@Check('reception_desk_shifts_desk_code_check', `desk_code ~ '^(0[1-9]|10)$'`)
@Index('uq_reception_desk_shift', ['shiftDate', 'shiftType', 'deskCode'], { unique: true })
@Index('uq_reception_staff_shift', ['shiftDate', 'shiftType', 'receptionistId'], {
  unique: true,
})
@ForeignKey('StaffProfile', ['receptionistId'], ['userId'])
export class ReceptionDeskShift extends BaseEntity {
  @Column({ name: 'shift_date', type: 'date' })
  shiftDate: string;

  @Column({
    name: 'shift_starts_at',
    type: 'timestamptz',
    asExpression: `(shift_date + CASE shift_type WHEN 'MORNING' THEN time '07:00' WHEN 'AFTERNOON' THEN time '13:00' ELSE time '00:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh'`,
    generatedType: 'STORED',
    insert: false,
    update: false,
  })
  shiftStartsAt: Date;

  @Column({
    name: 'shift_ends_at',
    type: 'timestamptz',
    asExpression: `(shift_date + CASE shift_type WHEN 'MORNING' THEN time '11:30' WHEN 'AFTERNOON' THEN time '17:00' ELSE time '00:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh'`,
    generatedType: 'STORED',
    insert: false,
    update: false,
  })
  shiftEndsAt: Date;

  @Column({ name: 'shift_type', type: 'varchar', length: 16 })
  shiftType: ShiftType;

  @Column({ name: 'desk_code', type: 'varchar', length: 2 })
  deskCode: string;

  @Column({ name: 'receptionist_id', type: 'uuid' })
  receptionistId: string;

  @ManyToOne(() => User, { createForeignKeyConstraints: false, nullable: false })
  @JoinColumn({
    name: 'receptionist_id',
    foreignKeyConstraintName: 'reception_desk_shifts_receptionist_id_fkey',
  })
  receptionist: User;

  @Column({ name: 'accepting_calls', type: 'boolean', default: true })
  acceptingCalls: boolean;
}
