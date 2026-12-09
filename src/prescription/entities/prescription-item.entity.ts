import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import type { Prescription } from './prescription.entity';

@Entity('prescription_items')
@Check('ck_prescription_items_medication', `length(btrim("medicationName")) > 0`)
@Check('ck_prescription_items_dosage', `length(btrim(dosage)) > 0`)
@Check('ck_prescription_items_route', `length(btrim(route)) > 0`)
@Check('ck_prescription_items_frequency', `length(btrim(frequency)) > 0`)
@Check('ck_prescription_items_duration', `"durationDays" > 0`)
@Check('ck_prescription_items_quantity', `quantity > 0`)
export class PrescriptionItem extends BaseEntity {
  @Column({ name: 'prescription_id', type: 'uuid' })
  @Index('idx_prescription_items_prescription_id')
  prescriptionId: string;

  @ManyToOne('Prescription', (p: any) => p.items, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'prescription_id',
    foreignKeyConstraintName: 'FK_a603d92d4a8459db5fbe45a4aea',
  })
  prescription: Prescription;

  @Column({ type: 'varchar', length: 255 })
  medicationName: string;

  @Column({ type: 'varchar', length: 100 })
  dosage: string;

  @Column({ type: 'varchar', length: 50, default: 'ORAL' })
  route: string;

  @Column({ type: 'varchar', length: 100 })
  frequency: string;

  @Column({ type: 'int', default: 7 })
  durationDays: number;

  @Column({ type: 'int', default: 1 })
  quantity: number;

  @Column({ type: 'text', nullable: true })
  instructions?: string;
}
