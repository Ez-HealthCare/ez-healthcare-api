import { getBusinessTime } from '../visit/business-time';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { AuditService } from '../common/audit.service';
import { Department } from '../department/entities/department.entity';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { Role } from '../user/enums/role.enum';
import { getClinicAdmissionUsage } from '../visit/clinic-capacity';
import { isPastAdminShift } from './schedule-policy';

export async function deleteDoctorSchedule(
  repository: Repository<DoctorSchedule>,
  audit: AuditService,
  id: string,
  actor: { id: string; role: Role },
  now = new Date(),
) {
  return repository.manager.transaction(async (manager) => {
    const schedules = manager.getRepository(DoctorSchedule);
    const candidate = await schedules.findOne({ where: { id } });
    if (!candidate) throw new NotFoundException('Không tìm thấy lịch trực.');
    if (isPastAdminShift(candidate.shiftDate, candidate.shiftType, now))
      throw new ConflictException('Không thể hủy phân công ca đã kết thúc.');
    // Same room lock as assign/transfer: admission cannot race past cancellation.
    const room = await manager
      .getRepository(Department)
      .findOne({ where: { id: candidate.departmentId }, lock: { mode: 'pessimistic_write' } });
    if (!room) throw new NotFoundException('Không tìm thấy phòng của lịch trực.');
    const schedule = await schedules.findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!schedule || schedule.departmentId !== room.id)
      throw new ConflictException('Lịch trực đã thay đổi. Vui lòng tải lại.');
    if (isPastAdminShift(schedule.shiftDate, schedule.shiftType))
      throw new ConflictException('Không thể hủy phân công ca đã kết thúc.');
    const date =
      schedule.shiftDate instanceof Date
        ? schedule.shiftDate.toISOString().slice(0, 10)
        : String(schedule.shiftDate).slice(0, 10);
    const usage = await getClinicAdmissionUsage(manager, room.code, date, schedule.shiftType);
    if (Number(usage.count) > 0)
      throw new ConflictException({
        code: 'SCHEDULE_HAS_ADMISSIONS',
        message:
          'Ca này đã tiếp nhận bệnh nhân nên không thể hủy phân công. Giữ lịch để bảo toàn lịch sử tiếp nhận và quota.',
        usedQuota: Number(usage.count),
      });
    const current = getBusinessTime();
    if (current.businessDate === date && current.shiftType === schedule.shiftType) {
      const [work] = await manager.query(
        `SELECT count(*)::int count FROM visits v WHERE v.current_department_id=$1 AND v.status NOT IN ('COMPLETED','CANCELLED') AND ((v.current_doctor_id=$2 AND v.status IN ('IN_EXAMINATION','PARACLINICAL_PENDING','RE_EXAM_CALLING')) OR EXISTS(SELECT 1 FROM queue_tickets t WHERE t.visit_id=v.id AND t.kind='CLINIC' AND t.scope_key=$3 AND t.business_date=$4 AND t.status IN ('ACTIVE','CALLED','PAUSED')))`,
        [room.id, schedule.doctorId, room.code, date],
      );
      if (Number(work.count) > 0)
        throw new ConflictException({
          code: 'SCHEDULE_HAS_ACTIVE_WORK',
          message:
            'Phòng còn bệnh nhân đang chờ/đang khám hoặc chờ khám lại trong ca hiện tại. Không thể hủy phân công.',
        });
    }
    await schedules.delete(id);
    await audit.log(
      {
        action: 'DELETE_SCHEDULE',
        actorId: actor.id,
        actorRole: actor.role,
        targetEntityType: 'DoctorSchedule',
        targetEntityId: id,
        metadata: {
          doctorId: schedule.doctorId,
          departmentCode: room.code,
          shiftDate: schedule.shiftDate,
          shiftType: schedule.shiftType,
          admittedVisits: 0,
        },
      },
      manager,
    );
    return { message: 'Đã hủy phân công ca trực.', id };
  });
}
