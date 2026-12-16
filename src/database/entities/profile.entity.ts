import { Role } from '../../user/enums/role.enum';
import { BaseEntity } from './base.entity';
import { Check, Column, Entity, ForeignKey, PrimaryColumn } from 'typeorm';
import { User } from './user.entity';

@Entity('patients')
export class PatientProfile {
  @ForeignKey(() => User, { onDelete: 'CASCADE' })
  @PrimaryColumn('uuid', { name: 'user_id' })
  userId: string;
  @Column({ type: 'varchar', length: 30, nullable: true }) insuranceCardNumber: string | null;
  @Column({ type: 'text', array: true, nullable: true }) allergies: string[] | null;
  @Column({ default: false, type: 'boolean' }) isPregnant: boolean;
}

@Entity('specialties')
export class Specialty extends BaseEntity {
  @Column({ type: 'varchar', length: 20, unique: true }) code: string;
  @Column({ type: 'varchar', length: 255 }) name: string;
  @Column({ default: true, type: 'boolean' }) isActive: boolean;
}

@Entity('staff')
@Check('staff_doctor_specialty', "role='DOCTOR' OR specialty_id IS NULL")
export class StaffProfile {
  @Column({
    name: 'staff_code',
    type: 'varchar',
    length: 20,
    unique: true,
    default: () => "('NV' || to_char(nextval('staff_code_seq'), 'FM0000000000'))",
  })
  staffCode: string;
  @Column({
    type: 'enum',
    enum: Object.values(Role).filter((role) => role !== Role.PATIENT),
    enumName: 'staff_role_enum',
  })
  role: Exclude<Role, Role.PATIENT>;
  @ForeignKey(() => Specialty)
  @Column({ name: 'specialty_id', type: 'uuid', nullable: true })
  specialtyId: string | null;

  @ForeignKey(() => User, { onDelete: 'CASCADE' })
  @PrimaryColumn('uuid', { name: 'user_id' })
  userId: string;
}
