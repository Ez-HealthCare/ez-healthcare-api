import { ForeignKey } from 'typeorm';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { Department } from '../../department/entities/department.entity';
import { StepStatus } from '../enums/step-status.enum';
import type { Visit } from './visit.entity';
import type { User } from '../../database/entities/user.entity';
import type { VisitOrder } from './visit-order.entity';

@Entity('visit_steps')
@Check(
  'ck_step_service_pair',
  `(service_code IS NULL AND service_name IS NULL) OR (NOT "isReExam" AND service_code IS NOT NULL AND service_name IS NOT NULL AND length(btrim(service_code)) > 0 AND length(btrim(service_name)) > 0)`,
)
@Check('ck_visit_steps_execution_pair', `(started_at IS NULL) = (started_by_id IS NULL)`)
@Check('ck_visit_steps_started_finite', `started_at IS NULL OR isfinite(started_at)`)
@Check('ck_visit_steps_sequence_positive', `"sequenceOrder" > 0`)
@Check('ck_visit_steps_not_self', `prerequisite_step_id IS NULL OR prerequisite_step_id <> id`)
@ForeignKey('StaffProfile', ['startedById'], ['userId'])
export class VisitStep extends BaseEntity {
  @Column({ name: 'service_code', type: 'varchar', length: 64, nullable: true })
  serviceCode?: string | null;
  @Column({ name: 'service_name', type: 'varchar', length: 255, nullable: true })
  serviceName?: string | null;

  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt?: Date | null;

  @Column({ name: 'started_by_id', type: 'uuid', nullable: true })
  startedById?: string | null;

  @ManyToOne('User', { createForeignKeyConstraints: false, nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'started_by_id', foreignKeyConstraintName: 'fk_visit_steps_started_by' })
  startedBy?: User;

  @Column({ name: 'visit_id', type: 'uuid' })
  @Index('idx_visit_steps_visit_id')
  visitId: string;

  @ManyToOne('Visit', (v: any) => v.steps, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'visit_id', foreignKeyConstraintName: 'FK_67fc54827639c7487f08ac7319d' })
  visit: Visit;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId?: string;

  @ManyToOne('VisitOrder', { nullable: true })
  @JoinColumn({ name: 'order_id', foreignKeyConstraintName: 'FK_2210cf2e88796a25b043a682fee' })
  order?: VisitOrder;

  @Column({ name: 'department_id', type: 'uuid' })
  departmentId: string;

  @ManyToOne(() => Department, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'department_id', foreignKeyConstraintName: 'FK_d41d63fc66827fc5dd6600bc294' })
  department: Department;

  @Column({ type: 'int', default: 1 })
  sequenceOrder: number;

  @Column({ name: 'prerequisite_step_id', type: 'uuid', nullable: true })
  prerequisiteStepId?: string;

  @ManyToOne('VisitStep', { nullable: true })
  @JoinColumn({
    name: 'prerequisite_step_id',
    foreignKeyConstraintName: 'FK_1517e24db762a897aca055151a3',
  })
  prerequisiteStep?: VisitStep;

  @Column({
    type: 'enum',
    enum: StepStatus,
    default: StepStatus.PENDING,
  })
  status: StepStatus;

  @Column({ type: 'boolean', default: false })
  isReExam: boolean;
}
