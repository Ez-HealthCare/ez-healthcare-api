import { ShiftType } from '../department/enums/shift-type.enum';
import { EntityManager } from 'typeorm';
import { STAFF_SHIFT_WINDOWS } from '../common/constants/clinical.constants';
import { Department } from '../department/entities/department.entity';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { RoomType } from '../department/enums/room-type.enum';
import { getBusinessTime } from './business-time';
import { clinicalConflict } from './clinical-error';

// Caller must hold the department write lock until the admission ticket is saved.
export async function assertClinicCapacity(
  manager: EntityManager,
  department: Department,
  businessDate: string,
  visitId: string,
  now = new Date(),
) {
  if (
    !department.isActive ||
    department.archivedAt ||
    department.roomType !== RoomType.CONSULTATION
  ) {
    throw clinicalConflict('ROOM_NOT_ASSIGNABLE', 'Vui lòng chọn phòng khám đang hoạt động.');
  }
  const { shiftType, businessDate: currentDate } = getBusinessTime(now);
  if (!shiftType || currentDate !== businessDate) {
    throw clinicalConflict('ROOM_SCHEDULE_MISSING', 'Hiện không trong ca tiếp nhận của bác sĩ.');
  }
  const schedule = await manager.getRepository(DoctorSchedule).findOne({
    where: { departmentId: department.id, shiftDate: new Date(businessDate), shiftType },
  });
  if (!schedule) {
    throw clinicalConflict(
      'ROOM_SCHEDULE_MISSING',
      'Phòng chưa có lịch bác sĩ tiếp nhận trong ca này.',
    );
  }
  if (!Number.isInteger(schedule.maxQuota) || schedule.maxQuota < 1) {
    throw clinicalConflict(
      'ROOM_QUOTA_INVALID',
      'Định mức của ca chưa hợp lệ. Vui lòng nhờ Admin kiểm tra lịch trực.',
    );
  }
  const usage = await getClinicAdmissionUsage(
    manager,
    department.code,
    businessDate,
    shiftType,
    visitId,
  );
  if (Number(usage.count) >= schedule.maxQuota && !usage.already_admitted) {
    throw clinicalConflict(
      'ROOM_QUOTA_REACHED',
      `Phòng ${department.code} đã đủ ${schedule.maxQuota} lượt tiếp nhận trong ca này. Vui lòng chọn phòng phù hợp khác.`,
    );
  }
  return {
    shiftType,
    maxQuota: schedule.maxQuota,
    usedQuota: Number(usage.count),
    admittedAt: now,
  };
}

export async function getClinicAdmissionUsage(
  manager: EntityManager,
  departmentCode: string,
  businessDate: string,
  shiftType: ShiftType,
  visitId?: string,
) {
  const window = STAFF_SHIFT_WINDOWS[shiftType];
  const start = new Date(`${businessDate}T${window.start}:00+07:00`);
  const end = new Date(`${businessDate}T${window.end}:00+07:00`);
  // Admission time is immutable. Cancellation, requeue and transfer never release a used slot.
  // Reissued tickets are not admissions; legacy root tickets remain countable.
  const [usage] = await manager.query(
    `SELECT COUNT(DISTINCT visit_id)::int AS count,
            COALESCE(BOOL_OR(visit_id = $6::uuid), false) AS already_admitted
       FROM queue_tickets
      WHERE kind = 'CLINIC' AND scope_key = $1 AND business_date = $2
        AND created_at >= $3 AND created_at < $4
        AND (operation = ANY($5::varchar[]) OR (operation IS NULL AND reissue_of_id IS NULL))`,
    [
      departmentCode,
      businessDate,
      start,
      end,
      ['CLINIC_ASSIGN', 'CLINIC_TRANSFER'],
      visitId ?? null,
    ],
  );
  return usage as { count: number; already_admitted: boolean };
}
