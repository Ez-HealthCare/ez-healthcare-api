import { ForeignKey } from 'typeorm';
import { NurseDeskShift } from '../../service-point/entities/nurse-desk-shift.entity';
import type { VisitClinicalSnapshot } from '../clinical-snapshot';
import type { SymptomDeclaration } from '../symptom-workflow';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, OneToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import { Department } from '../../department/entities/department.entity';
import { VisitStatus } from '../enums/visit-status.enum';
import type { VisitVital } from './visit-vital.entity';
import type { VisitOrder } from './visit-order.entity';
import type { VisitStep } from './visit-step.entity';

@Entity('visits')
@Check(
  'ck_visits_clinical_snapshot',
  `clinical_snapshot IS NULL OR (jsonb_typeof(clinical_snapshot)='object' AND clinical_snapshot ?& ARRAY['version','capturedAt','source','allergies','isPregnant'] AND clinical_snapshot->>'version'='1' AND clinical_snapshot->>'source' IN ('PATIENT_PROFILE','NURSE_REVIEW') AND jsonb_typeof(clinical_snapshot->'capturedAt')='string' AND length(clinical_snapshot->>'capturedAt')>0 AND jsonb_typeof(clinical_snapshot->'allergies') IN ('array','null') AND jsonb_typeof(clinical_snapshot->'isPregnant') IN ('boolean','null'))`,
)
@ForeignKey('PatientProfile', ['patientId'], ['userId'])
@ForeignKey('StaffProfile', ['triageNurseId'], ['userId'])
@ForeignKey('StaffProfile', ['receptionistId'], ['userId'])
@ForeignKey('StaffProfile', ['currentDoctorId'], ['userId'])
export class Visit extends BaseEntity {
  @Column({ name: 'patient_id', type: 'uuid' })
  patientId: string;

  @Column({ name: 'clinical_snapshot', type: 'jsonb', nullable: true })
  clinicalSnapshot?: VisitClinicalSnapshot | null;

  @ManyToOne(() => User, { createForeignKeyConstraints: false, nullable: false })
  @JoinColumn({ name: 'patient_id' })
  patient: User;

  @Column({ type: 'varchar', length: 30 })
  @Index('idx_visits_hall_ticket')
  hallTicketNumber: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  @Index('idx_visits_clinic_ticket')
  clinicTicketNumber?: string;

  @Column({ name: 'patient_declaration', type: 'jsonb', nullable: true })
  patientDeclaration?: SymptomDeclaration | null;

  @Column({ name: 'nurse_declaration', type: 'jsonb', nullable: true })
  nurseDeclaration?: SymptomDeclaration | null;

  @Index('idx_visits_triage_desk', { where: 'triage_desk_shift_id IS NOT NULL' })
  @Column({ name: 'triage_desk_shift_id', type: 'uuid', nullable: true })
  triageDeskShiftId?: string | null;
  @ManyToOne(() => NurseDeskShift, { nullable: true, onDelete: 'NO ACTION' })
  @JoinColumn({
    name: 'triage_desk_shift_id',
    foreignKeyConstraintName: 'visits_triage_desk_shift_id_fkey',
  })
  triageDeskShift?: NurseDeskShift;

  @Column({ name: 'triage_nurse_id', type: 'uuid', nullable: true })
  triageNurseId?: string;

  @ManyToOne(() => User, {
    createForeignKeyConstraints: false,
    nullable: true,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({
    name: 'triage_nurse_id',
    foreignKeyConstraintName: 'visits_triage_nurse_id_fkey',
  })
  triageNurse?: User;

  @Column({ name: 'receptionist_id', type: 'uuid', nullable: true })
  receptionistId?: string;

  @ManyToOne(() => User, { createForeignKeyConstraints: false, nullable: true })
  @JoinColumn({ name: 'receptionist_id' })
  receptionist?: User;

  @Column({ name: 'current_doctor_id', type: 'uuid', nullable: true })
  currentDoctorId?: string;

  @ManyToOne(() => User, { createForeignKeyConstraints: false, nullable: true })
  @JoinColumn({ name: 'current_doctor_id' })
  currentDoctor?: User;

  @Column({ name: 'initial_department_id', type: 'uuid', nullable: true })
  initialDepartmentId?: string;

  @ManyToOne(() => Department, { nullable: true })
  @JoinColumn({ name: 'initial_department_id' })
  initialDepartment?: Department;

  @Column({ name: 'current_department_id', type: 'uuid', nullable: true })
  currentDepartmentId?: string;

  @ManyToOne(() => Department, { nullable: true })
  @JoinColumn({ name: 'current_department_id' })
  currentDepartment?: Department;

  @Column({
    type: 'enum',
    enum: VisitStatus,
    default: VisitStatus.HALL_WAITING,
  })
  @Index('idx_visits_status')
  status: VisitStatus;

  @Column({ type: 'boolean', default: false })
  isPriority: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  priorityReason?: string;

  @Column({ type: 'text', nullable: true })
  // Confirmed intake summary; declaration drafts are stored separately.
  chiefComplaint?: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  symptomOnset?: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  symptomSeverity?: string;

  @Column({ type: 'boolean', default: false })
  // Administrative identity verification, not symptom or OTP verification.
  isVerified: boolean;

  @Column({ name: 'return_reported_at', type: 'timestamptz', nullable: true })
  returnReportedAt?: Date | null;

  @Column({ name: 'intake_completed_at', type: 'timestamptz', nullable: true })
  intakeCompletedAt?: Date;

  @Column({ name: 'triage_arrived_at', type: 'timestamptz', nullable: true })
  triageArrivedAt?: Date | null;

  @Column({ name: 'triage_started_at', type: 'timestamptz', nullable: true })
  triageStartedAt?: Date | null;

  @Column({ name: 'clinic_arrived_at', type: 'timestamptz', nullable: true })
  // Current clinic cycle; reset when the patient is queued for another cycle.
  clinicArrivedAt?: Date | null;

  @Column({ name: 'clinic_started_at', type: 'timestamptz', nullable: true })
  clinicStartedAt?: Date | null;

  @OneToOne('VisitVital', (vital: any) => vital.visit)
  vital?: VisitVital;

  @OneToOne('VisitOrder', (order: any) => order.visit)
  order?: VisitOrder;

  @OneToMany('VisitStep', (step: any) => step.visit)
  steps: VisitStep[];
}
