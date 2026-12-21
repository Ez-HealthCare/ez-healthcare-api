import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { validateSpecialty } from './specialty';
import { StaffProfile } from '../database/entities/profile.entity';
import { IsNull, Repository } from 'typeorm';
import { User } from '../database/entities/user.entity';
import { AuthSession } from '../auth/entities/auth-session.entity';
import { Role } from '../user/enums/role.enum';
import { AuditService } from '../common/audit.service';
import { UpdateStaffUserDto } from './dto/update-staff-user.dto';

const STAFF_ROLES = [Role.DOCTOR, Role.NURSE, Role.RECEPTIONIST, Role.LAB_TECHNICIAN, Role.ADMIN];

/** All Admin profile/status/role changes share one transaction and governance lock. */
export async function updateManagedAccount(
  repository: Repository<User>,
  audit: AuditService,
  id: string,
  dto: UpdateStaffUserDto,
  actor: { id: string; role: Role },
) {
  return repository.manager.transaction(async (manager) => {
    // Serializes cross-account demotions/deactivations, including two Admins acting together.
    await manager.query('SELECT pg_advisory_xact_lock(179222, 1)');
    const users = manager.getRepository(User);
    const currentActor = await users.findOne({ where: { id: actor.id, isActive: true } });
    if (currentActor?.role !== Role.ADMIN)
      throw new ForbiddenException('Bạn không còn quyền quản trị. Vui lòng đăng nhập lại.');
    const user = await users.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản.');
    const previousRole = user.role;
    const previousSpecialty = user.specialtyId;
    const previousActive = user.isActive;
    const roleChanged = dto.role !== undefined && dto.role !== previousRole;
    const disabling = dto.isActive === false && previousActive;

    if (id === actor.id && (roleChanged || dto.isActive === false)) {
      throw new BadRequestException(
        'Quản trị viên không thể tự đổi vai trò hoặc tự vô hiệu hóa tài khoản.',
      );
    }
    if (previousRole === Role.ADMIN && previousActive && (roleChanged || disabling)) {
      const remaining = await users.count({ where: { role: Role.ADMIN, isActive: true } });
      if (remaining <= 1)
        throw new ConflictException('Phải giữ ít nhất một quản trị viên đang hoạt động.');
    }

    if (roleChanged) {
      if (previousRole === Role.PATIENT)
        throw new BadRequestException('Tài khoản bệnh nhân phải giữ cố định vai trò Patient.');
      if (!STAFF_ROLES.includes(dto.role!) || !STAFF_ROLES.includes(previousRole))
        throw new BadRequestException('Không hỗ trợ chuyển đổi vai trò này.');
      if (dto.expectedRole !== previousRole)
        throw new ConflictException(
          'Vai trò đã thay đổi hoặc chưa được đối chiếu. Hãy làm mới danh sách.',
        );
      if (!dto.roleChangeReason?.trim())
        throw new BadRequestException('Vui lòng nhập lý do thay đổi vai trò.');
      if (dto.handoverConfirmed !== true)
        throw new BadRequestException(
          'Cần xác nhận đã bàn giao công việc và thông báo cho nhân viên.',
        );
      if (dto.role === Role.ADMIN && dto.confirmAdminGrant !== true)
        throw new BadRequestException('Cấp quyền Admin cần bước xác nhận riêng.');
      if (dto.role === Role.ADMIN && !user.isActive)
        throw new BadRequestException('Cần kích hoạt tài khoản trước khi cấp quyền Admin.');
    }

    const specialtyChanged = dto.specialtyId !== undefined && dto.specialtyId !== previousSpecialty;
    // Deactivation must not become a bypass for handing over active clinical work.
    if ((roleChanged || disabling || specialtyChanged) && previousRole !== Role.PATIENT) {
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
        new Date(),
      );
      const [work] = await manager.query(
        `SELECT
        (SELECT count(*)::int FROM doctor_schedules WHERE doctor_id=$1 AND "shiftDate">=$2::date) AS "doctorSchedules",
        (SELECT count(*)::int FROM reception_desk_shifts WHERE receptionist_id=$1 AND shift_date>=$2::date) AS "receptionShifts",
        (SELECT count(*)::int FROM visits WHERE current_doctor_id=$1 AND status NOT IN ('COMPLETED','CANCELLED')) AS "doctorVisits",
        (SELECT count(*)::int FROM visits WHERE triage_nurse_id=$1 AND status IN ('RECEPTION_VERIFIED','TRIAGE_PENDING') AND created_at>=($2::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')) AS "nurseVisits",
        (SELECT count(*)::int FROM queue_tickets t JOIN reception_desk_shifts s ON s.id=t.reception_desk_shift_id
          WHERE s.receptionist_id=$1 AND t.status='CALLED' AND t.reception_released_at IS NULL AND t.business_date=$2::date) AS "calledTickets",
        (SELECT count(*)::int FROM paraclinical_results r JOIN visit_steps s ON s.id=r.step_id
          WHERE r.technician_id=$1 AND r."approvedAt" IS NULL AND s.status NOT IN ('COMPLETED','SKIPPED')) AS "labDrafts"`,
        [id, today],
      );
      const labels: Record<string, string> = {
        doctorSchedules: 'lịch bác sĩ hôm nay/tương lai',
        receptionShifts: 'ca quầy hôm nay/tương lai',
        doctorVisits: 'lượt khám chưa kết thúc',
        nurseVisits: 'phiếu sàng lọc đang xử lý',
        calledTickets: 'vé đang gọi tại quầy',
        labDrafts: 'kết quả CLS chưa hoàn tất',
      };
      const blockers = Object.entries(labels)
        .filter(([key]) => Number(work[key]) > 0)
        .map(([key, label]) => `${work[key]} ${label}`);
      if (blockers.length)
        throw new ConflictException(
          `Cần bàn giao trước: ${blockers.join('; ')}. Không tự động hủy hoặc chuyển công việc.`,
        );
    }

    for (const field of ['phone', 'nationalId'] as const) {
      if (dto[field] !== undefined) {
        const value = dto[field]!.trim();
        if (!value)
          throw new BadRequestException(
            field === 'phone'
              ? 'Số điện thoại không được để trống.'
              : 'Số CCCD không được để trống.',
          );
        const duplicate = await users.findOne({ where: { [field]: value } });
        if (duplicate && duplicate.id !== id)
          throw new ConflictException(
            field === 'phone' ? 'Số điện thoại đã được sử dụng.' : 'Số CCCD đã được sử dụng.',
          );
        user[field] = value;
      }
    }
    if (dto.name !== undefined) {
      if (!dto.name.trim()) throw new BadRequestException('Họ tên không được để trống.');
      user.name = dto.name.trim();
    }
    if (dto.gender !== undefined) {
      if (!['MALE', 'FEMALE'].includes(dto.gender))
        throw new BadRequestException('Vui lòng chọn Nam hoặc Nữ.');
      if (dto.gender === 'MALE' && user.isPregnant)
        throw new BadRequestException(
          'Cần đối chiếu và cập nhật thai kỳ trước khi đổi giới tính sang Nam.',
        );
      user.gender = dto.gender;
    }
    if (roleChanged || specialtyChanged) {
      const role = dto.role ?? previousRole;
      if (role === Role.PATIENT)
        throw new BadRequestException('Bệnh nhân không có chuyên khoa nhân viên.');
      const specialtyId = await validateSpecialty(
        manager,
        role === Role.DOCTOR,
        dto.specialtyId ?? (role === Role.DOCTOR ? previousSpecialty : null),
      );
      await manager.update(StaffProfile, { userId: id }, { role, specialtyId });
      user.role = role;
      user.specialtyId = specialtyId;
    }
    if (dto.isActive && !previousActive && user.role === Role.DOCTOR) {
      if (!user.specialtyId)
        throw new BadRequestException('Vui lòng gán chuyên khoa trước khi mở khóa bác sĩ.');
      await validateSpecialty(manager, true, user.specialtyId);
    }
    if (dto.isActive !== undefined) user.isActive = dto.isActive;
    const saved = await users.save(user);
    if (roleChanged || disabling)
      await manager
        .getRepository(AuthSession)
        .update({ userId: id, revokedAt: IsNull() }, { revokedAt: new Date() });
    await audit.log(
      {
        action: roleChanged
          ? 'CHANGE_USER_ROLE'
          : dto.isActive !== undefined && Object.keys(dto).length === 1
            ? 'TOGGLE_USER_STATUS'
            : 'UPDATE_STAFF_USER',
        actorId: actor.id,
        actorRole: Role.ADMIN,
        targetEntityType: 'User',
        targetEntityId: id,
        metadata: {
          before: { specialtyId: previousSpecialty, role: previousRole, isActive: previousActive },
          after: { specialtyId: saved.specialtyId, role: saved.role, isActive: saved.isActive },
          reason: roleChanged ? dto.roleChangeReason!.trim() : undefined,
          handoverConfirmed: roleChanged ? true : undefined,
          adminGrantConfirmed: roleChanged && dto.role === Role.ADMIN,
          updates: dto,
        },
      },
      manager,
    );
    const safe = { ...saved } as Partial<User>;
    delete safe.password;
    return safe;
  });
}
