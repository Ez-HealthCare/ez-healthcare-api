import { ForeignKey } from 'typeorm';
import { Check, Column, Entity, JoinColumn, ManyToOne, OneToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import { VisitStep } from '../../visit/entities/visit-step.entity';

@Entity('paraclinical_results')
@Check('ck_paraclinical_service_present', `length(btrim("serviceName")) > 0`)
@Check(
  'ck_paraclinical_values_object',
  `"quantitativeValues" IS NULL OR jsonb_typeof("quantitativeValues") = 'object'`,
)
@Check(
  'ck_paraclinical_panic_details',
  `NOT "isPanicValue" OR length(btrim(COALESCE("panicAlertDetails", ''))) > 0`,
)
@Check(
  'ck_paraclinical_approved_content',
  `"approvedAt" IS NULL OR length(btrim(COALESCE(findings, ''))) > 0 OR length(btrim(COALESCE("resultSummary", ''))) > 0 OR COALESCE("quantitativeValues" <> '{}'::jsonb, false)`,
)
@ForeignKey('StaffProfile', ['technicianId'], ['userId'])
export class ParaclinicalResult extends BaseEntity {
  @Column({ name: 'step_id', type: 'uuid' })
  stepId: string;

  @OneToOne(() => VisitStep, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'step_id', foreignKeyConstraintName: 'FK_b90b6c568d32c3083743e4506ba' })
  step: VisitStep;

  @Column({ name: 'technician_id', type: 'uuid' })
  technicianId: string;

  @ManyToOne(() => User, {
    createForeignKeyConstraints: false,
    nullable: false,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'technician_id', foreignKeyConstraintName: 'FK_7f7c0ccea4ebe26e867e4db50a8' })
  technician: User;

  @Column({ type: 'varchar', length: 255 })
  serviceName: string;

  @Column({ type: 'text', nullable: true })
  resultSummary?: string;

  @Column({ type: 'jsonb', nullable: true })
  quantitativeValues?: Record<string, any>;

  @Column({ type: 'text', nullable: true })
  findings?: string;

  @Column({ type: 'text', array: true, nullable: true })
  dicomImageUrls?: string[];

  @Column({ type: 'boolean', default: false })
  isPanicValue: boolean;

  @Column({ type: 'text', nullable: true })
  panicAlertDetails?: string;

  @Column({ type: 'timestamp with time zone', nullable: true })
  approvedAt?: Date;
}
