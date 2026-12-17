import { RoomType } from '../department/enums/room-type.enum';
import { validateSpecialty } from './specialty';
import { vietnameseDepartmentName } from '../department/department-labels';
import { getBusinessTime } from '../visit/business-time';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';
import { Department } from '../department/entities/department.entity';
import { AuditService } from '../common/audit.service';

export function currentBusinessShift(now = new Date()) {
  const { businessDate, shiftType } = getBusinessTime(now);
  return { date: businessDate, current: shiftType };
}

export async function departmentClosureCheck(
  manager: EntityManager,
  department: Department,
  now = new Date(),
) {
  const { date, current } = currentBusinessShift(now);
  const [work] = await manager.query(
    `SELECT
    (SELECT count(*)::int FROM visits WHERE (initial_department_id=$1 OR current_department_id=$1) AND status NOT IN ('COMPLETED','CANCELLED')) AS visits,
    (SELECT count(*)::int FROM visit_steps s JOIN visits v ON v.id=s.visit_id WHERE s.department_id=$1 AND s.status IN ('PENDING','WAITING','IN_PROGRESS') AND v.status NOT IN ('COMPLETED','CANCELLED')) AS steps,
    (SELECT count(*)::int FROM queue_tickets t JOIN visits v ON v.id=t.visit_id WHERE t.scope_key=$2 AND t.status IN ('ACTIVE','CALLED','PAUSED') AND v.status NOT IN ('COMPLETED','CANCELLED')) AS tickets`,
    [department.id, department.code],
  );
  const schedules = await manager.query(
    `SELECT id, "shiftDate"::text AS date, "shiftType" AS type FROM doctor_schedules
    WHERE department_id=$1 AND (
      CASE "shiftType"::text WHEN 'MORNING' THEN ("shiftDate"+time '11:30') AT TIME ZONE 'Asia/Ho_Chi_Minh'
      WHEN 'AFTERNOON' THEN ("shiftDate"+time '17:00') AT TIME ZONE 'Asia/Ho_Chi_Minh'
      ELSE ("shiftDate"+time '23:59:59') AT TIME ZONE 'Asia/Ho_Chi_Minh' END) > $2::timestamptz
    ORDER BY "shiftDate", CASE "shiftType"::text WHEN 'MORNING' THEN 0 ELSE 1 END`,
    [department.id, now],
  );
  const blockers: string[] = [];
  if (['P.001', 'P.101'].includes(department.code))
    blockers.push('Phòng hệ thống không được tạm dừng hoặc lưu trữ.');
  if (department.archivedAt) blockers.push('Phòng đã được lưu trữ.');
  if (current) blockers.push('Ca hiện tại chưa kết thúc. Chỉ tạm dừng sau khi hết ca.');
  if (Number(work.visits))
    blockers.push('Còn ' + work.visits + ' lượt khám chưa kết thúc cần phòng xử lý.');
  if (Number(work.steps))
    blockers.push('Còn ' + work.steps + ' bước khám/cận lâm sàng đang chờ hoặc thực hiện.');
  if (Number(work.tickets))
    blockers.push('Còn ' + work.tickets + ' vé đang chờ hoặc được gọi tại phòng.');
  if (schedules.length)
    blockers.push(
      'Còn ' +
        schedules.length +
        ' phân công chưa kết thúc. Kiểm tra Lịch trực và xử lý các ca tương lai.',
    );
  return {
    departmentId: department.id,
    code: department.code,
    canPause: !blockers.length,
    blockers,
    businessDate: date,
    currentShift: current,
    schedules,
    work,
  };
}

export async function changeDepartment(
  repository: Repository<Department>,
  audit: AuditService,
  id: string,
  updates: Partial<Department>,
  actor: { id: string; role: string },
  archive = false,
  now = new Date(),
) {
  return repository.manager.transaction(async (manager) => {
    if (updates.roomType !== undefined || updates.specialtyId !== undefined)
      await manager.query('SELECT pg_advisory_xact_lock(179222,1)');
    const repo = manager.getRepository(Department);
    const room = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!room) throw new NotFoundException('Không tìm thấy phòng.');
    if (room.archivedAt)
      throw new ConflictException('Phòng đã lưu trữ; không thể cập nhật hoặc mở lại.');
    if (archive && room.isActive)
      throw new ConflictException('Cần tạm dừng phòng trước khi lưu trữ.');
    if (updates.isActive === false || archive) {
      const check = await departmentClosureCheck(manager, room, now);
      if (!check.canPause)
        throw new ConflictException({ message: check.blockers.join(' '), closureCheck: check });
    }
    if (updates.roomType !== undefined || updates.specialtyId !== undefined) {
      const consultation = (updates.roomType ?? room.roomType) === RoomType.CONSULTATION;
      const specialtyId = await validateSpecialty(
        manager,
        consultation,
        updates.specialtyId ?? (consultation ? room.specialtyId : null),
      );
      if (specialtyId !== room.specialtyId) {
        const { work, schedules } = await departmentClosureCheck(manager, room, now);
        if (schedules.length || Number(work.visits) || Number(work.steps) || Number(work.tickets))
          throw new ConflictException('Phòng còn lịch hoặc lượt khám chưa kết thúc.');
        room.specialtyId = specialtyId;
      }
    }
    const wasActive = room.isActive;
    Object.assign(
      room,
      updates,
      updates.name !== undefined ? { name: vietnameseDepartmentName(updates.name.trim()) } : {},
    );
    if (archive) {
      room.isActive = false;
      room.archivedAt = new Date();
    }
    const saved = await repo.save(room);
    await audit.log(
      {
        action: archive
          ? 'ARCHIVE_DEPARTMENT'
          : wasActive !== room.isActive
            ? room.isActive
              ? 'RESUME_DEPARTMENT'
              : 'PAUSE_DEPARTMENT'
            : 'UPDATE_DEPARTMENT',
        actorId: actor.id,
        actorRole: actor.role,
        targetEntityType: 'Department',
        targetEntityId: id,
        metadata: {
          code: room.code,
          previousActive: wasActive,
          isActive: room.isActive,
          archivedAt: room.archivedAt,
          updates,
        },
      },
      manager,
    );
    return saved;
  });
}

export async function restoreDepartment(
  repository: Repository<Department>,
  audit: AuditService,
  id: string,
  actor: { id: string; role: string },
) {
  return repository.manager.transaction(async (manager) => {
    const repo = manager.getRepository(Department);
    const room = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!room) throw new NotFoundException('Không tìm thấy phòng.');
    if (!room.archivedAt)
      throw new ConflictException('Phòng không ở trạng thái lưu trữ. Vui lòng tải lại danh sách.');
    const previousArchivedAt = room.archivedAt;
    room.archivedAt = null;
    room.isActive = false;
    const saved = await repo.save(room);
    await audit.log(
      {
        action: 'RESTORE_DEPARTMENT',
        actorId: actor.id,
        actorRole: actor.role,
        targetEntityType: 'Department',
        targetEntityId: id,
        metadata: { code: room.code, previousArchivedAt, isActive: false },
      },
      manager,
    );
    return saved;
  });
}
