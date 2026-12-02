import { getBusinessTime } from './business-time';
import { clinicalConflict } from './clinical-error';

export function nurseDayBounds(day: string) {
  const start = new Date(`${day}T00:00:00+07:00`);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

export function isNurseVisitToday(visit: { createdAt: Date }, now = new Date()) {
  return (
    !!visit.createdAt &&
    getBusinessTime(new Date(visit.createdAt)).businessDate === getBusinessTime(now).businessDate
  );
}

export function assertNurseVisitToday(visit: { createdAt: Date }) {
  if (!isNurseVisitToday(visit))
    throw clinicalConflict(
      'VISIT_DAY_CLOSED',
      'Lượt thuộc ngày khác đã được lưu vào lịch sử. Không tiếp tục sàng lọc hoặc phân phòng trong hàng đợi hôm nay.',
    );
}
