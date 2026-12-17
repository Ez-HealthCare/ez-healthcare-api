import { ConflictException, NotFoundException } from '@nestjs/common';
import { Repository, QueryFailedError } from 'typeorm';
import { AuditService } from '../common/audit.service';
import { User } from '../database/entities/user.entity';
import { Role } from '../user/enums/role.enum';
import { ReceptionDeskShift } from '../visit/entities/reception-desk-shift.entity';
import { CreateReceptionShiftDto } from './dto/create-reception-shift.dto';
import { normalizeReceptionDeskCode } from './reception-desk-code';
import { isPastAdminShift } from './schedule-policy';

type Actor = { id: string; role: Role };
export async function createReceptionDeskShift(
  repository: Repository<ReceptionDeskShift>,
  audit: AuditService,
  dto: CreateReceptionShiftDto,
  actor: Actor,
) {
  try {
    return await repository.manager.transaction(async (manager) => {
      // Same governance lock as the staff-role guard; same queue lock as calling/verification.
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('reception-desk-queue'))");
      await manager.query('SELECT pg_advisory_xact_lock(179222,1)');
      const staff = await manager
        .getRepository(User)
        .findOne({ where: { id: dto.receptionistId, role: Role.RECEPTIONIST, isActive: true } });
      if (!staff)
        throw new NotFoundException(
          'Lễ tân không tồn tại, đã bị khóa hoặc không có vai trò phù hợp.',
        );
      if (staff.mustChangePassword)
        throw new ConflictException(
          'Nhân viên chưa đổi mật khẩu kích hoạt tài khoản, chưa thể xếp lịch trực.',
        );
      const shifts = manager.getRepository(ReceptionDeskShift);
      const deskCode = normalizeReceptionDeskCode(dto.deskCode) as string;
      const [point] = await manager.query(
        "SELECT id FROM service_points WHERE kind='RECEPTION' AND code=$1 AND status='ACTIVE'",
        [deskCode],
      );
      if (!point) throw new ConflictException('Chọn quầy tiếp đón đang hoạt động trong danh mục.');
      if (isPastAdminShift(dto.shiftDate, dto.shiftType))
        throw new ConflictException('Không phân công ca đã kết thúc.');
      const existingDesk = await shifts.findOne({
        where: { shiftDate: dto.shiftDate, shiftType: dto.shiftType, deskCode },
      });
      if (existingDesk) throw new ConflictException('Quầy đã có phân công trong ngày/ca này.');
      const existingStaff = await shifts.findOne({
        where: {
          shiftDate: dto.shiftDate,
          shiftType: dto.shiftType,
          receptionistId: dto.receptionistId,
        },
      });
      if (existingStaff) throw new ConflictException('Lễ tân đã có phân công trong ngày/ca này.');
      const shift = await shifts.save(
        shifts.create({
          shiftDate: dto.shiftDate,
          shiftType: dto.shiftType,
          deskCode,
          receptionistId: dto.receptionistId,
          acceptingCalls: dto.acceptingCalls ?? true,
        }),
      );
      await audit.log(
        {
          action: 'CREATE_RECEPTION_SHIFT',
          actorId: actor.id,
          actorRole: actor.role,
          targetEntityType: 'ReceptionDeskShift',
          targetEntityId: shift.id,
          metadata: {
            deskCode,
            shiftType: shift.shiftType,
            shiftDate: shift.shiftDate,
            receptionistName: staff.name,
          },
        },
        manager,
      );
      return shift;
    });
  } catch (error) {
    if (
      error instanceof QueryFailedError &&
      (error.driverError as { code?: string }).code === '23505'
    )
      throw new ConflictException(
        'Quầy hoặc lễ tân đã được phân công trong ngày/ca này. Vui lòng tải lại danh sách.',
      );
    throw error;
  }
}

export async function deleteReceptionDeskShift(
  repository: Repository<ReceptionDeskShift>,
  audit: AuditService,
  id: string,
  actor: Actor,
) {
  return repository.manager.transaction(async (manager) => {
    // Must acquire before reading assignment, just like receptionTransaction.
    await manager.query("SELECT pg_advisory_xact_lock(hashtext('reception-desk-queue'))");
    const shifts = manager.getRepository(ReceptionDeskShift);
    const shift = await shifts.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!shift) throw new NotFoundException('Không tìm thấy ca trực quầy.');
    if (isPastAdminShift(shift.shiftDate, shift.shiftType))
      throw new ConflictException('Không thể hủy phân công ca đã kết thúc.');
    // Any historical ticket reference protects the assignment, regardless of ticket status.
    const [work] = await manager.query(
      'SELECT count(*)::int count FROM queue_tickets WHERE reception_desk_shift_id=$1',
      [id],
    );
    if (Number(work.count) > 0)
      throw new ConflictException({
        code: 'RECEPTION_SHIFT_HAS_ACTIVITY',
        message:
          'Ca quầy đã gọi hoặc xử lý bệnh nhân nên không thể hủy phân công. Hãy tạm dừng nhận gọi mới để giữ lịch sử.',
        linkedTickets: Number(work.count),
      });
    await shifts.delete(id);
    await audit.log(
      {
        action: 'DELETE_RECEPTION_SHIFT',
        actorId: actor.id,
        actorRole: actor.role,
        targetEntityType: 'ReceptionDeskShift',
        targetEntityId: id,
        metadata: {
          deskCode: shift.deskCode,
          shiftDate: shift.shiftDate,
          shiftType: shift.shiftType,
          linkedTickets: 0,
        },
      },
      manager,
    );
    return { message: 'Đã hủy phân công ca trực quầy.', id };
  });
}
