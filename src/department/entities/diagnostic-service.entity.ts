import { Column, Entity, JoinColumn, ManyToOne, VersionColumn } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { Department } from './department.entity';
@Entity('diagnostic_services')
export class DiagnosticService extends BaseEntity {
  @Column({ length: 64, unique: true }) code: string;
  @Column({ length: 255 }) name: string;
  @Column({ name: 'department_id', type: 'uuid' }) departmentId: string;
  @ManyToOne(() => Department, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'department_id' })
  department: Department;
  @Column({ name: 'is_active', default: true }) isActive: boolean;
  @VersionColumn() revision: number;
}
