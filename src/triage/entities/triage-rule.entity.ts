import { vietnameseSymptomName } from '../symptom-labels';
import { AfterLoad, Check, Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../database/entities/base.entity';
import { Department } from '../../department/entities/department.entity';

@Entity('triage_rules')
@Check(
  'ck_triage_code_canonical',
  `length(btrim("symptomCode")) > 0 AND "symptomCode" = upper(btrim("symptomCode"))`,
)
@Check('ck_triage_name_present', `length(btrim("symptomName")) > 0`)
@Check('ck_triage_priority_range', `"priorityWeight" BETWEEN 1 AND 10`)
@Check(
  'ck_triage_tags_elements',
  `"contraindicationTags" IS NULL OR (array_position("contraindicationTags", NULL) IS NULL AND array_position("contraindicationTags", '') IS NULL)`,
)
export class TriageRule extends BaseEntity {
  @Column({ type: 'varchar', length: 50, unique: true })
  symptomCode: string;

  @Column({ type: 'varchar', length: 255 })
  symptomName: string;

  @AfterLoad()
  localizeLegacyName() {
    this.symptomName = vietnameseSymptomName(this.symptomName);
  }

  @Column({ name: 'target_department_id', type: 'uuid' })
  targetDepartmentId: string;

  @ManyToOne(() => Department, { nullable: false, onDelete: 'NO ACTION' })
  @JoinColumn({
    name: 'target_department_id',
    foreignKeyConstraintName: 'FK_029c29e52fc62fe9fb76b7c9385',
  })
  targetDepartment: Department;

  @Column({ type: 'boolean', default: false })
  isRedFlag: boolean;

  @Column({ type: 'text', array: true, nullable: true })
  contraindicationTags?: string[];

  @Column({ type: 'int', default: 1 })
  priorityWeight: number;
}
