import { ForeignKey } from 'typeorm';
import { Check, Column, Entity, JoinColumn, ManyToOne, OneToMany, OneToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import { Visit } from '../../visit/entities/visit.entity';
import type { PrescriptionItem } from './prescription-item.entity';

@Entity('prescriptions')
@Check('ck_prescriptions_code_present', `length(btrim("icd10Code")) > 0`)
@Check('ck_prescriptions_name_present', `length(btrim("icd10Name")) > 0`)
@Check(
  'ck_prescriptions_signature_present',
  `"digitalSignature" IS NULL OR length(btrim("digitalSignature")) > 0`,
)
@Check('ck_prescriptions_revisit_finite', `"revisitDate" IS NULL OR isfinite("revisitDate")`)
@ForeignKey('StaffProfile', ['doctorId'], ['userId'])
export class Prescription extends BaseEntity {
  @Column({ name: 'visit_id', type: 'uuid' })
  visitId: string;

  @OneToOne(() => Visit, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'visit_id', foreignKeyConstraintName: 'FK_a6578313f14ea989bb422597ff8' })
  visit: Visit;

  @Column({ name: 'doctor_id', type: 'uuid' })
  doctorId: string;

  @ManyToOne(() => User, {
    createForeignKeyConstraints: false,
    nullable: false,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'doctor_id', foreignKeyConstraintName: 'FK_2d6a1941bd705056030c2b9e07d' })
  doctor: User;

  @Column({ type: 'varchar', length: 20 })
  icd10Code: string;

  @Column({ type: 'varchar', length: 255 })
  icd10Name: string;

  @Column({ type: 'text', nullable: true })
  notes?: string;

  @Column({ type: 'date', nullable: true })
  revisitDate?: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  digitalSignature?: string;

  @OneToMany('PrescriptionItem', (item: any) => item.prescription, { cascade: true })
  items: PrescriptionItem[];
}
