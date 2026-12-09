import { Check, Column, Entity } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Role } from '../../user/enums/role.enum';

@Entity('users')
@Check('users_account_origin_check', `account_origin IN ('PATIENT','STAFF','UNVERIFIED')`)
@Check('ck_users_gender_canonical', `"gender" IS NULL OR "gender" IN ('MALE','FEMALE')`)
@Check('ck_users_name_present', `length(btrim("name")) > 0`)
@Check(
  'ck_users_pregnancy_gender',
  `NOT "isPregnant" OR ("gender" IS NOT NULL AND "gender" = 'FEMALE')`,
)
export class User extends BaseEntity {
  @Column({ type: 'varchar', length: 255, unique: true })
  email: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  phone?: string;

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  password?: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({
    type: 'enum',
    enum: Role,
    default: Role.PATIENT,
  })
  role: Role;

  @Column({ name: 'account_origin', type: 'varchar', length: 16, default: 'UNVERIFIED' })
  accountOrigin: 'PATIENT' | 'STAFF' | 'UNVERIFIED';

  @Column({ type: 'varchar', length: 20, unique: true, nullable: true })
  nationalId?: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  insuranceCardNumber?: string;

  @Column({ type: 'varchar', length: 10, nullable: true })
  gender?: string;

  @Column({ type: 'boolean', default: false })
  isPregnant: boolean;

  @Column({ type: 'date', nullable: true })
  dateOfBirth?: Date;

  @Column({ type: 'text', array: true, nullable: true })
  allergies?: string[];

  @Column({ type: 'boolean', default: true })
  isActive: boolean;
}
