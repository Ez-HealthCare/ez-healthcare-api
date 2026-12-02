import { Repository } from 'typeorm';
import { Department } from '../department/entities/department.entity';
import { AuditService } from '../common/audit.service';
import { changeDepartment } from './department-lifecycle';
export function removeUnusedDepartment(
  repository: Repository<Department>,
  audit: AuditService,
  id: string,
  actor: { id: string; role: string },
) {
  return changeDepartment(repository, audit, id, {}, actor, true);
}
