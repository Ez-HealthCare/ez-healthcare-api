import { Column, Entity, ForeignKey, PrimaryColumn } from 'typeorm';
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

@Entity('staff')
export class StaffProfile {
  @ForeignKey(() => User, { onDelete: 'CASCADE' })
  @PrimaryColumn('uuid', { name: 'user_id' })
  userId: string;
}
