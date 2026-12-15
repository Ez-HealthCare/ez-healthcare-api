import { EntityManager } from 'typeorm';
import { getBusinessTime } from '../visit/business-time';
export interface PointRecord {
  id: string;
  kind: 'RECEPTION' | 'TRIAGE';
  code: string;
  name: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
}
export async function pointClosureCheck(
  manager: EntityManager,
  point: PointRecord,
  now = new Date(),
) {
  const { businessDate, shiftType } = getBusinessTime(now);
  const [work] = await manager.query(
    `SELECT
 (SELECT count(*)::int FROM visits v JOIN nurse_desk_shifts s ON s.id=v.triage_desk_shift_id WHERE s.point_id=$1 AND v.status='TRIAGE_PENDING') AS visits,
 (SELECT count(*)::int FROM queue_tickets t WHERE $3='RECEPTION' AND t.kind='HALL' AND t.reception_desk_code=$2 AND t.status IN ('ACTIVE','CALLED','PAUSED') AND t.reception_released_at IS NULL) AS tickets`,
    [point.id, point.code, point.kind],
  );
  const schedules = await manager.query(
    `SELECT id,shift_date::text AS date,shift_type AS type FROM nurse_desk_shifts WHERE point_id=$1 AND shift_ends_at>$4 UNION ALL SELECT id,shift_date::text AS date,shift_type AS type FROM reception_desk_shifts WHERE $3='RECEPTION' AND desk_code=$2 AND shift_ends_at>$4 ORDER BY date,type`,
    [point.id, point.code, point.kind, now],
  );
  const blockers: string[] = [];
  if (point.status === 'ARCHIVED')
    blockers.push('Điểm đã lưu trữ. Khôi phục về Tạm dừng trước khi sử dụng.');
  if (shiftType)
    blockers.push('Ca hiện tại chưa kết thúc. Chỉ tạm dừng hoặc lưu trữ sau khi hết ca.');
  if (Number(work.visits)) blockers.push(`Còn ${work.visits} lượt sàng lọc chưa bàn giao.`);
  if (Number(work.tickets)) blockers.push(`Còn ${work.tickets} lượt tiếp đón chưa xử lý xong.`);
  if (schedules.length)
    blockers.push(
      `Còn ${schedules.length} phân công hiện tại/tương lai chưa kết thúc. Xử lý lịch trực trước khi tiếp tục.`,
    );
  return {
    pointId: point.id,
    code: point.code,
    kind: point.kind,
    canPause: !blockers.length,
    blockers,
    businessDate,
    currentShift: shiftType,
    schedules,
    work,
  };
}
