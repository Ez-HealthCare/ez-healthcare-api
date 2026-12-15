import type { Repository } from 'typeorm';
import type { VisitStep } from '../visit/entities/visit-step.entity';
import type { Department } from '../department/entities/department.entity';
import { StepStatus } from '../visit/enums/step-status.enum';
import { VisitStatus } from '../visit/enums/visit-status.enum';

export async function labWait(steps: Repository<VisitStep>, visitId: string, ids: string[]) {
  const loads = await steps
    .createQueryBuilder('s')
    .innerJoin('s.visit', 'v')
    .select('s.departmentId', 'room')
    .addSelect('COUNT(DISTINCT s.visitId)', 'load')
    .where('s.departmentId IN (:...ids)', { ids })
    .andWhere('s.visitId <> :visitId', { visitId })
    .andWhere('s.isReExam = false')
    .andWhere('v.status = :active', { active: VisitStatus.PARACLINICAL_PENDING })
    .andWhere('s.status IN (:...states)', { states: [StepStatus.WAITING, StepStatus.IN_PROGRESS] })
    .groupBy('s.departmentId')
    .getRawMany<{ room: string; load: string }>();
  const counts = new Map(loads.map((row) => [row.room, Number(row.load)]));
  return (room: Department) => (counts.get(room.id) ?? 0) * room.avgServiceTimeMin;
}
