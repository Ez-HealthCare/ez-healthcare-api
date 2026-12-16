import { getBusinessTime } from '../visit/business-time';
import { nurseDayBounds } from '../visit/nurse-day';
import { ForbiddenException, ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Visit } from '../visit/entities/visit.entity';
import { Role } from '../user/enums/role.enum';
export type PointActor = { id: string; role: Role };
export async function activeTriageShifts(manager: EntityManager, now = new Date()) {
  return manager.query(
    `SELECT s.*,p.name,p.code,p.location FROM nurse_desk_shifts s JOIN service_points p ON p.id=s.point_id JOIN account_roles u ON u.id=s.nurse_id WHERE p.status='ACTIVE' AND u."isActive"=true AND u.role='NURSE' AND s.accepting_calls=true AND s.shift_starts_at <= $1 AND s.shift_ends_at > $1`,
    [now],
  );
}
export async function assertTriageOwner(manager: EntityManager, visit: Visit, actor: PointActor) {
  if (actor.role !== Role.NURSE)
    throw new ForbiddenException('Chỉ Điều dưỡng phụ trách được xử lý sàng lọc.');
  // Historical visits without a recorded desk may be resumed only by their recorded nurse.
  if (!visit.triageNurseId || visit.triageNurseId !== actor.id)
    throw new ForbiddenException(
      'Lượt này chưa được nhận bởi bạn hoặc đang do Điều dưỡng khác phụ trách.',
    );
  const [user] = await manager.query(
    `SELECT id FROM account_roles WHERE id=$1 AND role='NURSE' AND "isActive"=true`,
    [actor.id],
  );
  if (!user) throw new ForbiddenException('Tài khoản Điều dưỡng không còn hoạt động.');
  if (visit.triageDeskShiftId) {
    const [shift] = await manager.query('SELECT nurse_id FROM nurse_desk_shifts WHERE id=$1', [
      visit.triageDeskShiftId,
    ]);
    if (!shift || shift.nurse_id !== actor.id)
      throw new ConflictException('Phân công bàn không khớp với người phụ trách.');
  }
}
export async function claimTriagePoint(manager: EntityManager, visit: Visit, actor: PointActor) {
  if (actor.role !== Role.NURSE)
    throw new ForbiddenException('Chỉ Điều dưỡng được nhận lượt sàng lọc.');
  await manager.query("SELECT pg_advisory_xact_lock(hashtext('triage-ready-queue'))");
  await manager.query('SELECT pg_advisory_xact_lock(179222,1)');
  if (visit.triageStartedAt) {
    await assertTriageOwner(manager, visit, actor);
    return;
  }
  const shifts = await activeTriageShifts(manager);
  const own = shifts.find((s: { nurse_id: string }) => s.nurse_id === actor.id);
  if (!own)
    throw new ForbiddenException(
      'Bạn chưa có bàn sàng lọc đang nhận lượt trong ca hiện tại. Liên hệ Admin để phân ca.',
    );
  const { start, end } = nurseDayBounds(getBusinessTime().businessDate);
  const [held] = await manager.query(
    `SELECT id FROM visits WHERE status='TRIAGE_PENDING' AND triage_started_at IS NOT NULL AND (triage_desk_shift_id IN (SELECT id FROM nurse_desk_shifts WHERE point_id=$1) OR triage_nurse_id=$2) AND id<>$3 AND created_at >= $4 AND created_at < $5 LIMIT 1`,
    [own.point_id, actor.id, visit.id, start, end],
  );
  if (held)
    throw new ConflictException(
      'Bàn hoặc Điều dưỡng đang phụ trách một lượt chưa bàn giao. Hoàn tất lượt hiện tại trước.',
    );
  visit.triageDeskShiftId = own.id;
  visit.triageNurseId = actor.id;
}
