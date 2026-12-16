import { Check, Column, Entity, VirtualColumn } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Role } from '../../user/enums/role.enum';

@Entity('users')
@Check('ck_users_gender_canonical', `"gender" IS NULL OR "gender" IN ('MALE','FEMALE')`)
@Check('ck_users_name_present', `length(btrim("name")) > 0`)
export class User extends BaseEntity {
  @Column({ type: 'varchar', length: 255, unique: true })
  email: string;

  @Column({ type: 'varchar', length: 10, nullable: true })
  phone?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  password?: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @VirtualColumn({
    type: 'varchar',
    query: (alias) => `SELECT a.role FROM account_roles a WHERE a.id = ${alias}."id"`,
  })
  role: Role;

  @VirtualColumn({
    type: 'varchar',
    query: (alias) => `SELECT s.staff_code FROM staff s WHERE s.user_id = ${alias}."id"`,
  })
  staffCode?: string;

  @VirtualColumn({
    type: 'uuid',
    query: (alias) => `SELECT s.specialty_id FROM staff s WHERE s.user_id = ${alias}."id"`,
  })
  specialtyId?: string | null;

  @Column({ type: 'varchar', length: 12, unique: true, nullable: true })
  nationalId?: string;

  @VirtualColumn({
    type: 'varchar',
    query: (alias) =>
      `SELECT p."insuranceCardNumber" FROM patients p WHERE p.user_id = ${alias}."id"`,
  })
  insuranceCardNumber?: string;

  @Column({ type: 'varchar', length: 10, nullable: true })
  gender?: string;

  @VirtualColumn({
    type: 'boolean',
    query: (alias) => `SELECT p."isPregnant" FROM patients p WHERE p.user_id = ${alias}."id"`,
  })
  isPregnant: boolean;

  @Column({ type: 'date', nullable: true })
  dateOfBirth?: Date;

  @VirtualColumn({
    type: 'text',
    query: (alias) => `SELECT p."allergies" FROM patients p WHERE p.user_id = ${alias}."id"`,
  })
  allergies?: string[];

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @Column({ type: 'boolean', default: false })
  mustChangePassword: boolean;
}
