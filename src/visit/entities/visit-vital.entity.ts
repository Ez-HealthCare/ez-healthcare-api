import { ForeignKey } from 'typeorm';
import { Check, Column, Entity, JoinColumn, ManyToOne, OneToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import type { Visit } from './visit.entity';

@Entity('visit_vitals')
@Check('ck_visit_vitals_systolic', `"bloodPressureSystolic" BETWEEN 40 AND 260`)
@Check('ck_visit_vitals_diastolic', `"bloodPressureDiastolic" BETWEEN 30 AND 160`)
@Check('ck_visit_vitals_heart_rate', `"heartRate" BETWEEN 30 AND 240`)
@Check('ck_visit_vitals_temperature', `temperature BETWEEN 34 AND 43`)
@Check('ck_visit_vitals_spo2', `spo2 BETWEEN 50 AND 100`)
@Check('ck_visit_vitals_respiratory_rate', `"respiratoryRate" BETWEEN 8 AND 60`)
@Check('ck_visit_vitals_weight', `weight_kg IS NULL OR weight_kg BETWEEN 0.5 AND 500`)
@Check('ck_visit_vitals_height', `height_cm IS NULL OR height_cm BETWEEN 20 AND 280`)
@ForeignKey('StaffProfile', ['nurseId'], ['userId'])
export class VisitVital extends BaseEntity {
  @Column({ name: 'visit_id', type: 'uuid' })
  visitId: string;

  @OneToOne('Visit', (v: any) => v.vital, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'visit_id', foreignKeyConstraintName: 'FK_8603560a5324d3b484467bc779e' })
  visit: Visit;

  @Column({ name: 'nurse_id', type: 'uuid' })
  nurseId: string;

  @ManyToOne(() => User, {
    createForeignKeyConstraints: false,
    nullable: false,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'nurse_id', foreignKeyConstraintName: 'FK_820c4173678b982d099a6a90057' })
  nurse: User;

  @Column({ type: 'int' })
  bloodPressureSystolic: number;

  @Column({ type: 'int' })
  bloodPressureDiastolic: number;

  @Column({ type: 'int' })
  heartRate: number;

  @Column({ type: 'decimal', precision: 4, scale: 1 })
  temperature: number;

  @Column({ type: 'decimal', precision: 4, scale: 1 })
  spo2: number;

  @Column({ type: 'int' })
  respiratoryRate: number;

  @Column({ name: 'weight_kg', type: 'decimal', precision: 5, scale: 1, nullable: true })
  weightKg?: number;

  @Column({ name: 'height_cm', type: 'decimal', precision: 5, scale: 1, nullable: true })
  heightCm?: number;

  @Column({ type: 'boolean', default: false })
  isRedFlag: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  redFlagReason?: string;

  @Column({ type: 'text', nullable: true })
  notes?: string;
}
