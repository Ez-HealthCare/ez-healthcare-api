import { ForeignKey } from 'typeorm';
import { Column, Entity, JoinColumn, ManyToOne, OneToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { User } from '../../database/entities/user.entity';
import type { Visit } from './visit.entity';

@Entity('visit_orders')
@ForeignKey('StaffProfile', ['doctorId'], ['userId'])
export class VisitOrder extends BaseEntity {
  @Column({ name: 'visit_id', type: 'uuid' })
  visitId: string;

  @OneToOne('Visit', (v: any) => v.order, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'visit_id', foreignKeyConstraintName: 'FK_68abdfd4159090b0f4f1f7d214c' })
  visit: Visit;

  @Column({ name: 'doctor_id', type: 'uuid' })
  doctorId: string;

  @ManyToOne(() => User, {
    createForeignKeyConstraints: false,
    nullable: false,
    onDelete: 'NO ACTION',
  })
  @JoinColumn({ name: 'doctor_id', foreignKeyConstraintName: 'FK_d7466ae952adae1ec31610c7780' })
  doctor: User;

  @Column({ type: 'text', nullable: true })
  workingDiagnosis?: string;

  @Column({ type: 'boolean', default: false })
  isStat: boolean;

  @Column({ type: 'boolean', default: false })
  pregnancySuspected: boolean;

  @Column({ type: 'text', nullable: true })
  doctorNotes?: string;
}
