import { insertAccount } from '../database/insert-account';
import { Specialty } from '../database/entities/profile.entity';
import { validateSpecialty } from './specialty';
import { isPastAdminShift } from './schedule-policy';
import { updateSystemConfig } from './system-config-lifecycle';
import { createReceptionDeskShift, deleteReceptionDeskShift } from './reception-shift-lifecycle';
import { deleteDoctorSchedule } from './doctor-schedule-lifecycle';
import { vietnameseDepartmentName } from '../department/department-labels';
import {
  changeDepartment,
  departmentClosureCheck,
  restoreDepartment,
} from './department-lifecycle';
import { updateManagedAccount } from './account-governance';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { BrevoMailService } from '../auth/brevo-mail.service';
import { ApiConfigService } from '../config/api-config.service';
import { generateTemporaryPassword, sendStaffActivationMail } from './staff-activation-mail';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, IsNull, QueryFailedError, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Role } from '../user/enums/role.enum';
import { RoomType } from '../department/enums/room-type.enum';
import { VisitStatus } from '../visit/enums/visit-status.enum';
import { Department } from '../department/entities/department.entity';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { SystemConfig } from './entities/system-config.entity';
import { User } from '../database/entities/user.entity';
import { AuthSession } from '../auth/entities/auth-session.entity';
import { NewDiagnosticDto, EditDiagnosticDto } from './dto/diagnostic-service.dto';
import { DiagnosticService } from '../department/entities/diagnostic-service.entity';
import { AuditLog } from '../common/entities/audit-log.entity';
import { TriageRule } from '../triage/entities/triage-rule.entity';
import { Visit } from '../visit/entities/visit.entity';
import { VisitVital } from '../visit/entities/visit-vital.entity';
import { ReceptionEtaForecast } from '../visit/entities/reception-eta-forecast.entity';
import { ReceptionDeskShift } from '../visit/entities/reception-desk-shift.entity';
import { VN_OFFSET_MS } from '../common/constants/clinical.constants';
import { AuditService } from '../common/audit.service';
import { CreateDepartmentDto } from './dto/create-department.dto';
import { CreateScheduleDto } from './dto/create-schedule.dto';
import { CreateStaffUserDto } from './dto/create-staff-user.dto';
import { UpdateStaffUserDto } from './dto/update-staff-user.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { AdminUsersQueryDto } from './dto/admin-users-query.dto';
import { UpdateDepartmentDto } from './dto/update-department.dto';
import { AdminReportsQueryDto } from './dto/admin-reports-query.dto';
import { AdminAuditQueryDto } from './dto/admin-audit-query.dto';
import { UpdateSystemConfigDto } from './dto/update-system-config.dto';
import { CreateTriageRuleDto } from './dto/create-triage-rule.dto';
import { UpdateTriageRuleDto } from './dto/update-triage-rule.dto';
import { CreateReceptionShiftDto } from './dto/create-reception-shift.dto';

type Actor = { id: string; role: Role };

function businessDateBoundary(date: string, nextDay = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const timestamp = new Date(date);
    if (nextDay) timestamp.setHours(24, 0, 0, 0);
    return timestamp;
  }

  const midnight = new Date(`${date}T00:00:00.000Z`);
  if (nextDay) midnight.setUTCDate(midnight.getUTCDate() + 1);
  return new Date(midnight.getTime() - VN_OFFSET_MS);
}

function escapeCsv(val: any): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectRepository(Department)
    private readonly departmentRepository: Repository<Department>,
    @InjectRepository(DoctorSchedule)
    private readonly scheduleRepository: Repository<DoctorSchedule>,
    @InjectRepository(SystemConfig)
    private readonly configRepository: Repository<SystemConfig>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(AuthSession)
    private readonly sessionRepository: Repository<AuthSession>,
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
    @InjectRepository(TriageRule)
    private readonly triageRuleRepository: Repository<TriageRule>,
    @InjectRepository(Visit)
    private readonly visitRepository: Repository<Visit>,
    @InjectRepository(VisitVital)
    private readonly visitVitalRepository: Repository<VisitVital>,
    @InjectRepository(ReceptionEtaForecast)
    private readonly etaForecastRepository: Repository<ReceptionEtaForecast>,
    @InjectRepository(ReceptionDeskShift)
    private readonly receptionShiftRepository: Repository<ReceptionDeskShift>,
    private readonly audit: AuditService,
    @Optional() private readonly brevoMail?: BrevoMailService,
    @Optional() private readonly config?: ApiConfigService,
  ) {}

  // ---------------------------------------------------------
  // USER MANAGEMENT
  // ---------------------------------------------------------

  async listUsers(query: AdminUsersQueryDto) {
    const qb = this.userRepository.createQueryBuilder('user');

    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      qb.andWhere(
        '(user.name ILIKE :term OR user.email ILIKE :term OR user.phone ILIKE :term OR user.nationalId ILIKE :term OR EXISTS (SELECT FROM staff s WHERE s.user_id="user".id AND s.staff_code ILIKE :term))',
        { term },
      );
    }

    if (query.role) {
      qb.andWhere(
        'EXISTS (SELECT FROM account_roles ar WHERE ar.id="user".id AND ar.role = :role)',
        { role: query.role },
      );
    }

    if (query.isActive !== undefined) {
      qb.andWhere('user.isActive = :isActive', { isActive: query.isActive });
    }

    qb.orderBy({ 'user.createdAt': 'DESC', 'user.id': 'DESC' });

    const page = query.page || 1;
    const limit = query.limit || 20;
    qb.skip((page - 1) * limit).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async createStaffUser(dto: CreateStaffUserDto, actor: Actor) {
    if (![Role.DOCTOR, Role.NURSE, Role.RECEPTIONIST, Role.LAB_TECHNICIAN].includes(dto.role)) {
      throw new BadRequestException(
        'Tạo tài khoản nhân viên trước; cấp quyền Admin qua thao tác riêng có xác nhận và lý do. Không tạo Patient qua chức năng nhân viên.',
      );
    }
    const email = dto.email.trim().toLowerCase();
    const temporaryPassword = generateTemporaryPassword();
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(temporaryPassword, salt);

    const { saved, mailResult } = await this.userRepository.manager.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const existingEmail = await users.findOne({ where: { email } });
      if (existingEmail) {
        throw new ConflictException(`Email ${email} đã được sử dụng.`);
      }

      if (dto.phone?.trim()) {
        const phone = dto.phone.trim();
        const existingPhone = await users.findOne({ where: { phone } });
        if (existingPhone) {
          throw new ConflictException(`Số điện thoại ${phone} đã được sử dụng.`);
        }
      }

      if (dto.nationalId?.trim()) {
        const nationalId = dto.nationalId.trim();
        const existingNationalId = await users.findOne({ where: { nationalId } });
        if (existingNationalId) {
          throw new ConflictException(`CCCD/CMND ${nationalId} đã tồn tại trong hệ thống.`);
        }
      }

      const specialtyId = await validateSpecialty(
        manager,
        dto.role === Role.DOCTOR,
        dto.specialtyId,
      );
      const saved = await insertAccount(manager, {
        specialtyId,
        email,
        password: hashedPassword,
        name: dto.name.trim(),
        role: dto.role,
        phone: dto.phone?.trim() || null,
        nationalId: dto.nationalId?.trim() || null,
        gender: dto.gender || null,
        dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : null,
        isActive: true,
        mustChangePassword: true,
      } as Partial<User> & { role: Role });

      let mailResult: { sent: boolean; debugTemporaryPassword?: string } = { sent: false };
      if (this.brevoMail && this.config) {
        mailResult = await sendStaffActivationMail(
          {
            email: saved.email,
            name: saved.name,
            role: saved.role,
            temporaryPassword,
            phone: saved.phone,
            nationalId: saved.nationalId,
            gender: saved.gender,
            dateOfBirth: dto.dateOfBirth || null,
          },
          this.brevoMail,
          this.config,
          this.logger,
        );
      }

      return { saved, mailResult };
    });

    await this.audit.log({
      action: 'CREATE_STAFF_USER',
      actorId: actor.id,
      actorRole: actor.role,
      targetEntityType: 'User',
      targetEntityId: saved.id,
      metadata: {
        email: saved.email,
        role: saved.role,
        name: saved.name,
        mustChangePassword: true,
        activationEmailSent: mailResult.sent,
      },
    });

    // Exclude password from return
    const result = { ...saved } as Partial<User>;
    delete result.password;
    return {
      ...result,
      activationEmailSent: mailResult.sent,
      ...(mailResult.debugTemporaryPassword
        ? { debugTemporaryPassword: mailResult.debugTemporaryPassword }
        : {}),
    };
  }

  async getUserById(id: string) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException(`Không tìm thấy người dùng với ID ${id}`);
    const result = { ...user } as Partial<User>;
    delete result.password;
    return result;
  }

  async updateStaffUser(id: string, dto: UpdateStaffUserDto, actor: Actor) {
    return updateManagedAccount(this.userRepository, this.audit, id, dto, actor);
  }

  async toggleUserStatus(id: string, isActive: boolean, actor: Actor) {
    const user = await updateManagedAccount(
      this.userRepository,
      this.audit,
      id,
      { isActive },
      actor,
    );
    return {
      message: isActive
        ? 'Đã kích hoạt tài khoản'
        : 'Đã vô hiệu hóa tài khoản và thu hồi phiên đăng nhập',
      id: user.id,
      isActive: user.isActive,
    };
  }

  async resetPassword(id: string, dto: ResetPasswordDto, actor: Actor) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException(`Không tìm thấy người dùng với ID ${id}`);

    const salt = await bcrypt.genSalt(10);
    user.password = await bcrypt.hash(dto.newPassword, salt);
    await this.userRepository.save(user);

    await this.sessionRepository.update(
      { userId: id, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );

    await this.audit.log({
      action: 'ADMIN_RESET_PASSWORD',
      actorId: actor.id,
      actorRole: actor.role,
      targetEntityType: 'User',
      targetEntityId: user.id,
      metadata: { resetBy: actor.id },
    });

    return { message: 'Đổi mật khẩu thành công và đã thu hồi tất cả phiên làm việc cũ.' };
  }

  // ---------------------------------------------------------
  // DEPARTMENT MANAGEMENT
  // ---------------------------------------------------------

  listDiagnostics() {
    return this.departmentRepository.manager
      .getRepository(DiagnosticService)
      .find({ relations: { department: true }, order: { code: 'ASC' } });
  }
  async saveDiagnostic(dto: NewDiagnosticDto | EditDiagnosticDto, actor: Actor, id?: string) {
    try {
      return await this.departmentRepository.manager.transaction(async (manager) => {
        const repo = manager.getRepository(DiagnosticService);
        const old = id
          ? await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } })
          : null;
        if (id && !old) throw new NotFoundException('Dịch vụ không tồn tại.');
        if (old && (!('revision' in dto) || old.revision !== dto.revision))
          throw new ConflictException('Dịch vụ đã thay đổi. Hãy tải lại danh sách.');
        const active = 'isActive' in dto ? dto.isActive : true;
        if (active || old?.departmentId !== dto.departmentId) {
          const room = await manager
            .getRepository(Department)
            .findOne({ where: { id: dto.departmentId }, lock: { mode: 'pessimistic_read' } });
          if (!room || room.roomType !== 'LABORATORY' || !room.isActive || room.archivedAt)
            throw new ConflictException('Chọn phòng CLS đang hoạt động.');
        }
        if (
          old &&
          old.departmentId !== dto.departmentId &&
          ['LAB_US_ABD', 'LAB_URINE', 'LAB_XR_CHEST'].includes(old.code)
        )
          throw new ConflictException('Dịch vụ gắn với quy tắc phân luồng, không thể đổi phòng.');
        const saved = await repo.save(
          repo.create({
            ...old,
            code: old?.code ?? (dto as NewDiagnosticDto).code,
            name: dto.name,
            departmentId: dto.departmentId,
            isActive: active,
          }),
        );
        await this.audit.log(
          {
            actorId: actor.id,
            actorRole: actor.role,
            action: old ? 'UPDATE_DIAGNOSTIC_SERVICE' : 'CREATE_DIAGNOSTIC_SERVICE',
            targetEntityType: 'DiagnosticService',
            targetEntityId: saved.id,
            metadata: {
              code: saved.code,
              name: saved.name,
              departmentId: saved.departmentId,
              isActive: saved.isActive,
              revision: saved.revision,
            },
          },
          manager,
        );
        return saved;
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw new ConflictException('Mã đã tồn tại hoặc tên dịch vụ trùng trong phòng này.');
      throw e;
    }
  }
  listSpecialties() {
    return this.departmentRepository.manager.find(Specialty, {
      where: { isActive: true },
      order: { name: 'ASC' },
    });
  }

  async listDepartments(archived = false) {
    return await this.departmentRepository.find({
      where: { archivedAt: archived ? Not(IsNull()) : IsNull() },
      order: { floor: 'ASC', code: 'ASC' },
    });
  }

  async createDepartment(dto: CreateDepartmentDto) {
    const existing = await this.departmentRepository.findOne({
      where: { code: dto.code.trim() },
    });
    if (existing) {
      throw new ConflictException(`Phòng khám với mã ${dto.code} đã tồn tại trong danh mục.`);
    }

    const specialtyId = await validateSpecialty(
      this.departmentRepository.manager,
      dto.roomType === RoomType.CONSULTATION,
      dto.specialtyId,
    );
    const dept = this.departmentRepository.create({
      specialtyId,
      code: dto.code.trim(),
      name: vietnameseDepartmentName(dto.name.trim()),
      roomType: dto.roomType,
      floor: dto.floor ?? 0,
      avgServiceTimeMin: dto.avgServiceTimeMin ?? 15,
      maxQuotaPerSlot: dto.maxQuotaPerSlot ?? 40,
      isActive: true,
    });

    return await this.departmentRepository.save(dept);
  }

  async restoreDepartment(id: string, actor: Actor) {
    return restoreDepartment(this.departmentRepository, this.audit, id, actor);
  }

  async deleteDepartment(id: string, actor: Actor) {
    return changeDepartment(this.departmentRepository, this.audit, id, {}, actor, true);
  }

  async updateDepartment(id: string, dto: UpdateDepartmentDto, actor: Actor) {
    return changeDepartment(this.departmentRepository, this.audit, id, dto, actor);
  }

  async checkDepartmentClosure(id: string) {
    return this.departmentRepository.manager.transaction(async (manager) => {
      const room = await manager.getRepository(Department).findOne({ where: { id } });
      if (!room) throw new NotFoundException('Không tìm thấy phòng.');
      return departmentClosureCheck(manager, room);
    });
  }

  // ---------------------------------------------------------
  // SCHEDULE MANAGEMENT
  // ---------------------------------------------------------

  async listSchedules(shiftDate?: string, departmentCode?: string) {
    const qb = this.scheduleRepository
      .createQueryBuilder('schedule')
      .innerJoinAndSelect('schedule.doctor', 'doctor')
      .innerJoinAndSelect('schedule.department', 'department');

    if (shiftDate) {
      qb.andWhere('schedule.shiftDate = :shiftDate', { shiftDate });
    }

    if (departmentCode) {
      qb.andWhere('department.code = :code', { code: departmentCode });
    }

    qb.orderBy('schedule.shiftDate', 'ASC');
    qb.addOrderBy('department.code', 'ASC');

    return await qb.getMany();
  }

  async createSchedule(dto: CreateScheduleDto) {
    return this.scheduleRepository.manager.transaction(async (manager) => {
      if (isPastAdminShift(dto.shiftDate, dto.shiftType))
        throw new ConflictException('Không phân công ca đã kết thúc.');
      await manager.query('SELECT pg_advisory_xact_lock(179222,1)');
      const departmentRepository = manager.getRepository(Department);
      const userRepository = manager.getRepository(User);
      const scheduleRepository = manager.getRepository(DoctorSchedule);
      const dept = await departmentRepository.findOne({
        where: { code: dto.departmentCode },
        lock: { mode: 'pessimistic_write' },
      });
      if (!dept) throw new NotFoundException(`Department ${dto.departmentCode} not found.`);

      if (!dept.isActive || dept.archivedAt)
        throw new ConflictException('Không thể phân ca cho phòng tạm dừng hoặc đã lưu trữ.');
      if (dept.roomType !== RoomType.CONSULTATION) {
        throw new BadRequestException(
          'Bác sĩ chỉ có thể được xếp lịch vào Phòng Khám bệnh (CONSULTATION).',
        );
      }

      const doctor = await userRepository.findOne({
        where: { id: dto.doctorId, role: Role.DOCTOR, isActive: true },
      });
      if (!doctor)
        throw new NotFoundException(
          `Doctor with ID ${dto.doctorId} not found or role is not DOCTOR.`,
        );
      if (doctor.mustChangePassword)
        throw new ConflictException(
          'Nhân viên chưa đổi mật khẩu kích hoạt tài khoản, chưa thể xếp lịch trực.',
        );

      if (!doctor.specialtyId || doctor.specialtyId !== dept.specialtyId)
        throw new ConflictException('Chuyên khoa của bác sĩ không khớp phòng khám.');
      await validateSpecialty(manager, true, doctor.specialtyId);
      const collision = await scheduleRepository.findOne({
        where: {
          doctorId: dto.doctorId,
          shiftDate: new Date(dto.shiftDate),
          shiftType: dto.shiftType,
        },
      });

      if (collision) {
        throw new ConflictException(
          `Schedule collision: Doctor already assigned to clinic during the ${dto.shiftType} shift on this date.`,
        );
      }

      const roomCollision = await scheduleRepository.findOne({
        where: {
          departmentId: dept.id,
          shiftDate: new Date(dto.shiftDate),
          shiftType: dto.shiftType,
        },
      });
      if (roomCollision)
        throw new ConflictException('Room already has a doctor assigned for this date and shift.');

      const schedule = scheduleRepository.create({
        doctorId: dto.doctorId,
        departmentId: dept.id,
        shiftDate: new Date(dto.shiftDate),
        shiftType: dto.shiftType,
        maxQuota: dto.maxQuota ?? dept.maxQuotaPerSlot,
        slotDurationMin: dto.slotDurationMin ?? dept.avgServiceTimeMin,
      });

      try {
        return await scheduleRepository.save(schedule);
      } catch (error) {
        if (
          error instanceof QueryFailedError &&
          (error.driverError as { code?: string }).code === '23505'
        ) {
          throw new ConflictException(
            'Doctor or room has already been assigned for this date and shift.',
          );
        }
        throw error;
      }
    });
  }

  async deleteSchedule(id: string, actor: Actor) {
    return deleteDoctorSchedule(this.scheduleRepository, this.audit, id, actor);
  }

  // ---------------------------------------------------------
  // RECEPTION DESK SHIFTS
  // ---------------------------------------------------------

  async listReceptionShifts(shiftDate?: string) {
    const qb = this.receptionShiftRepository
      .createQueryBuilder('shift')
      .innerJoinAndSelect('shift.receptionist', 'receptionist');

    if (shiftDate) {
      qb.andWhere('shift.shiftDate = :shiftDate', { shiftDate });
    }

    qb.orderBy('shift.shiftDate', 'DESC');
    qb.addOrderBy('shift.deskCode', 'ASC');

    return await qb.getMany();
  }

  async createReceptionShift(dto: CreateReceptionShiftDto, actor: Actor) {
    return createReceptionDeskShift(this.receptionShiftRepository, this.audit, dto, actor);
  }

  async deleteReceptionShift(id: string, actor: Actor) {
    return deleteReceptionDeskShift(this.receptionShiftRepository, this.audit, id, actor);
  }

  // ---------------------------------------------------------
  // STATS & CONFIGS
  // ---------------------------------------------------------

  async getAdminStats() {
    const [totalUsers, activeUsers, roleCounts] = await Promise.all([
      this.userRepository.count(),
      this.userRepository.count({ where: { isActive: true } }),
      this.userRepository
        .createQueryBuilder('user')
        .select('user.role', 'role')
        .addSelect('COUNT(*)', 'count')
        .groupBy('1')
        .getRawMany(),
    ]);

    const byRole: Record<string, number> = {};
    roleCounts.forEach((r) => {
      byRole[r.role] = parseInt(r.count, 10);
    });

    const [totalDepartments, activeDepartments, totalSchedules, totalVisits] = await Promise.all([
      this.departmentRepository.count({ where: { archivedAt: IsNull() } }),
      this.departmentRepository.count({ where: { isActive: true } }),
      this.scheduleRepository.count(),
      this.visitRepository.count(),
    ]);

    return {
      users: {
        total: totalUsers,
        active: activeUsers,
        byRole,
      },
      departments: {
        total: totalDepartments,
        active: activeDepartments,
      },
      schedules: {
        total: totalSchedules,
      },
      visits: {
        total: totalVisits,
      },
    };
  }

  async getConfigs() {
    return await this.configRepository.find({ order: { configKey: 'ASC' } });
  }

  async updateConfig(key: string, dto: UpdateSystemConfigDto, actor: Actor) {
    return this.configRepository.manager.transaction((manager) =>
      updateSystemConfig(manager, key, dto, actor, this.audit),
    );
  }

  // ---------------------------------------------------------
  // TRIAGE RULES MANAGEMENT
  // ---------------------------------------------------------

  async listTriageRules() {
    return await this.triageRuleRepository.find({
      relations: { targetDepartment: true },
      order: { priorityWeight: 'DESC', symptomCode: 'ASC' },
    });
  }

  async createTriageRule(dto: CreateTriageRuleDto, actor: Actor) {
    const existing = await this.triageRuleRepository.findOne({
      where: { symptomCode: dto.symptomCode.trim().toUpperCase() },
    });
    if (existing) {
      throw new ConflictException(`Mã triệu chứng sàng lọc ${dto.symptomCode} đã tồn tại.`);
    }

    const dept = await this.departmentRepository.findOne({
      where: { id: dto.targetDepartmentId },
    });
    if (!dept) {
      throw new NotFoundException(
        `Phòng khám chỉ định với ID ${dto.targetDepartmentId} không tồn tại.`,
      );
    }

    const rule = this.triageRuleRepository.create({
      symptomCode: dto.symptomCode.trim().toUpperCase(),
      symptomName: dto.symptomName.trim(),
      targetDepartmentId: dto.targetDepartmentId,
      isRedFlag: dto.isRedFlag || false,
      contraindicationTags: dto.contraindicationTags || [],
      priorityWeight: dto.priorityWeight ?? 1,
    });

    const saved = await this.triageRuleRepository.save(rule);

    await this.audit.log({
      action: 'CREATE_TRIAGE_RULE',
      actorId: actor.id,
      actorRole: actor.role,
      targetEntityType: 'TriageRule',
      targetEntityId: saved.id,
      metadata: {
        symptomCode: saved.symptomCode,
        symptomName: saved.symptomName,
        isRedFlag: saved.isRedFlag,
        departmentCode: dept.code,
      },
    });

    return saved;
  }

  async updateTriageRule(id: string, dto: UpdateTriageRuleDto, actor: Actor) {
    const rule = await this.triageRuleRepository.findOne({
      where: { id },
      relations: { targetDepartment: true },
    });
    if (!rule) throw new NotFoundException(`Không tìm thấy quy tắc sàng lọc với ID ${id}`);

    if (dto.targetDepartmentId && dto.targetDepartmentId !== rule.targetDepartmentId) {
      const dept = await this.departmentRepository.findOne({
        where: { id: dto.targetDepartmentId },
      });
      if (!dept) {
        throw new NotFoundException(
          `Phòng khám chỉ định với ID ${dto.targetDepartmentId} không tồn tại.`,
        );
      }
      rule.targetDepartmentId = dto.targetDepartmentId;
    }

    if (dto.symptomName?.trim()) rule.symptomName = dto.symptomName.trim();
    if (dto.isRedFlag !== undefined) rule.isRedFlag = dto.isRedFlag;
    if (dto.contraindicationTags !== undefined)
      rule.contraindicationTags = dto.contraindicationTags;
    if (dto.priorityWeight !== undefined) rule.priorityWeight = dto.priorityWeight;

    const saved = await this.triageRuleRepository.save(rule);

    await this.audit.log({
      action: 'UPDATE_TRIAGE_RULE',
      actorId: actor.id,
      actorRole: actor.role,
      targetEntityType: 'TriageRule',
      targetEntityId: rule.id,
      metadata: { updates: dto },
    });

    return saved;
  }

  async deleteTriageRule(id: string, actor: Actor) {
    const rule = await this.triageRuleRepository.findOne({ where: { id } });
    if (!rule) throw new NotFoundException(`Không tìm thấy quy tắc sàng lọc với ID ${id}`);

    await this.triageRuleRepository.delete(id);

    await this.audit.log({
      action: 'DELETE_TRIAGE_RULE',
      actorId: actor.id,
      actorRole: actor.role,
      targetEntityType: 'TriageRule',
      targetEntityId: id,
      metadata: { symptomCode: rule.symptomCode },
    });

    return { message: 'Đã xóa quy tắc sàng lọc.', id };
  }

  // ---------------------------------------------------------
  // AUDIT LOGS (ACTIVITY TRAIL)
  // ---------------------------------------------------------

  async listAuditLogs(query: AdminAuditQueryDto) {
    const qb = this.auditLogRepository.createQueryBuilder('log');

    if (query.action?.trim()) {
      qb.andWhere('log.action = :action', { action: query.action.trim() });
    }

    if (query.actorRole?.trim()) {
      qb.andWhere('log.actorRole = :actorRole', { actorRole: query.actorRole.trim() });
    }

    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      qb.andWhere(
        '(log.targetEntityType ILIKE :term OR log.action ILIKE :term OR CAST(log.targetEntityId AS text) ILIKE :term OR CAST(log.metadata AS text) ILIKE :term)',
        { term },
      );
    }

    qb.orderBy({ 'log.createdAt': 'DESC', 'log.id': 'DESC' });

    const page = query.page || 1;
    const limit = query.limit || 20;
    qb.skip((page - 1) * limit).take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  // ---------------------------------------------------------
  // HOSPITAL ANALYTICS & REPORTS
  // ---------------------------------------------------------

  async getReportSummary(query: AdminReportsQueryDto) {
    const qb = this.visitRepository
      .createQueryBuilder('visit')
      .leftJoinAndSelect('visit.vital', 'vital');

    if (query.startDate) {
      qb.andWhere('visit.createdAt >= :startDate', {
        startDate: businessDateBoundary(query.startDate),
      });
    }
    if (query.endDate) {
      qb.andWhere('visit.createdAt < :endDate', {
        endDate: businessDateBoundary(query.endDate, true),
      });
    }
    if (query.departmentId) {
      qb.andWhere('(visit.initialDepartmentId = :deptId OR visit.currentDepartmentId = :deptId)', {
        deptId: query.departmentId,
      });
    }

    const visits = await qb.getMany();
    const totalVisits = visits.length;
    const byStatus: Record<string, number> = {};
    let statEmergencyCount = 0;
    const uniquePatients = new Set<string>();

    for (const v of visits) {
      byStatus[v.status] = (byStatus[v.status] || 0) + 1;
      if (v.patientId) uniquePatients.add(v.patientId);
      if (v.vital?.isRedFlag) statEmergencyCount++;
    }

    return {
      totalVisits,
      uniquePatients: uniquePatients.size,
      statEmergencyCount,
      emergencyRate:
        totalVisits > 0 ? Number(((statEmergencyCount / totalVisits) * 100).toFixed(1)) : 0,
      byStatus,
    };
  }

  async getDepartmentReports(query: AdminReportsQueryDto) {
    const departments = await this.departmentRepository.find({
      order: { floor: 'ASC', code: 'ASC' },
    });

    const qb = this.visitRepository.createQueryBuilder('visit');
    if (query.startDate) {
      qb.andWhere('visit.createdAt >= :startDate', {
        startDate: businessDateBoundary(query.startDate),
      });
    }
    if (query.endDate) {
      qb.andWhere('visit.createdAt < :endDate', {
        endDate: businessDateBoundary(query.endDate, true),
      });
    }

    const visits = await qb.getMany();
    const initialCounts: Record<string, number> = {};
    const currentCounts: Record<string, number> = {};
    const completedCounts: Record<string, number> = {};

    for (const v of visits) {
      if (v.initialDepartmentId) {
        initialCounts[v.initialDepartmentId] = (initialCounts[v.initialDepartmentId] || 0) + 1;
      }
      if (v.currentDepartmentId) {
        currentCounts[v.currentDepartmentId] = (currentCounts[v.currentDepartmentId] || 0) + 1;
        if (v.status === VisitStatus.COMPLETED) {
          completedCounts[v.currentDepartmentId] =
            (completedCounts[v.currentDepartmentId] || 0) + 1;
        }
      }
    }

    return departments.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      roomType: d.roomType,
      floor: d.floor,
      totalInitialVisits: initialCounts[d.id] || 0,
      totalCurrentVisits: currentCounts[d.id] || 0,
      completedVisits: completedCounts[d.id] || 0,
      avgServiceTimeMin: d.avgServiceTimeMin,
    }));
  }

  async getEtaPerformance(query: AdminReportsQueryDto) {
    const qb = this.etaForecastRepository.createQueryBuilder('forecast');
    if (query.startDate) {
      qb.andWhere('forecast.queuedAt >= :startDate', {
        startDate: businessDateBoundary(query.startDate),
      });
    }
    if (query.endDate) {
      qb.andWhere('forecast.queuedAt < :endDate', {
        endDate: businessDateBoundary(query.endDate, true),
      });
    }

    const forecasts = await qb.getMany();
    const evaluated = forecasts.filter((f) => f.actualStartedAt && f.estimatedStartAt);

    if (evaluated.length === 0) {
      return {
        totalForecasts: forecasts.length,
        evaluatedCount: 0,
        maeMinutes: 0,
        avgActualWaitMinutes: 0,
        avgEstimatedWaitMinutes: 0,
        within3MinCount: 0,
        within3MinRate: 0,
        within5MinCount: 0,
        within5MinRate: 0,
        distribution: {
          under3Min: 0,
          from3To5Min: 0,
          from5To10Min: 0,
          over10Min: 0,
        },
      };
    }

    let totalAbsErrorSec = 0;
    let totalActualWaitSec = 0;
    let totalEstimatedWaitSec = 0;
    let within3MinCount = 0;
    let within5MinCount = 0;
    let under3Min = 0;
    let from3To5Min = 0;
    let from5To10Min = 0;
    let over10Min = 0;

    for (const f of evaluated) {
      const actualStart = new Date(f.actualStartedAt!).getTime();
      const estStart = new Date(f.estimatedStartAt!).getTime();
      const queued = new Date(f.queuedAt).getTime();

      const absErrorSec = Math.abs(actualStart - estStart) / 1000;
      const absErrorMin = absErrorSec / 60;
      totalAbsErrorSec += absErrorSec;

      const actualWaitSec = Math.max(0, (actualStart - queued) / 1000);
      const estWaitSec = Math.max(0, (estStart - queued) / 1000);
      totalActualWaitSec += actualWaitSec;
      totalEstimatedWaitSec += estWaitSec;

      if (absErrorMin <= 3) {
        within3MinCount++;
        under3Min++;
      } else if (absErrorMin <= 5) {
        within5MinCount++;
        from3To5Min++;
      } else if (absErrorMin <= 10) {
        from5To10Min++;
      } else {
        over10Min++;
      }
    }

    within5MinCount += within3MinCount; // within 5 min includes within 3 min

    const n = evaluated.length;
    const maeMinutes = Number((totalAbsErrorSec / (n * 60)).toFixed(2));
    const avgActualWaitMinutes = Number((totalActualWaitSec / (n * 60)).toFixed(1));
    const avgEstimatedWaitMinutes = Number((totalEstimatedWaitSec / (n * 60)).toFixed(1));
    const within3MinRate = Number(((within3MinCount / n) * 100).toFixed(1));
    const within5MinRate = Number(((within5MinCount / n) * 100).toFixed(1));

    return {
      totalForecasts: forecasts.length,
      evaluatedCount: n,
      maeMinutes,
      avgActualWaitMinutes,
      avgEstimatedWaitMinutes,
      within3MinCount,
      within3MinRate,
      within5MinCount,
      within5MinRate,
      distribution: {
        under3Min,
        from3To5Min,
        from5To10Min,
        over10Min,
      },
    };
  }

  async getTriageRiskReport(query: AdminReportsQueryDto) {
    const qb = this.visitVitalRepository
      .createQueryBuilder('vital')
      .innerJoinAndSelect('vital.visit', 'visit');

    if (query.startDate) {
      qb.andWhere('vital.createdAt >= :startDate', {
        startDate: businessDateBoundary(query.startDate),
      });
    }
    if (query.endDate) {
      qb.andWhere('vital.createdAt < :endDate', {
        endDate: businessDateBoundary(query.endDate, true),
      });
    }

    const vitals = await qb.getMany();
    const total = vitals.length;

    let redFlagCount = 0;
    const redFlagReasons: Record<string, number> = {};

    for (const v of vitals) {
      if (v.isRedFlag) {
        redFlagCount++;
        const reason = v.redFlagReason?.trim() || 'STAT Cấp cứu';
        redFlagReasons[reason] = (redFlagReasons[reason] || 0) + 1;
      }
    }

    return {
      totalVitals: total,
      redFlags: {
        count: redFlagCount,
        percentage: total > 0 ? Number(((redFlagCount / total) * 100).toFixed(1)) : 0,
        reasons: redFlagReasons,
      },
    };
  }

  async exportReportCsv(query: AdminReportsQueryDto): Promise<string> {
    const qb = this.visitRepository
      .createQueryBuilder('visit')
      .leftJoinAndSelect('visit.patient', 'patient')
      .leftJoinAndSelect('visit.initialDepartment', 'initialDepartment')
      .leftJoinAndSelect('visit.currentDepartment', 'currentDepartment')
      .leftJoinAndSelect('visit.vital', 'vital')
      .orderBy('visit.createdAt', 'DESC');

    if (query.startDate) {
      qb.andWhere('visit.createdAt >= :startDate', {
        startDate: businessDateBoundary(query.startDate),
      });
    }
    if (query.endDate) {
      qb.andWhere('visit.createdAt < :endDate', {
        endDate: businessDateBoundary(query.endDate, true),
      });
    }
    if (query.departmentId) {
      qb.andWhere('(visit.initialDepartmentId = :deptId OR visit.currentDepartmentId = :deptId)', {
        deptId: query.departmentId,
      });
    }

    const visits = await qb.getMany();

    const headers = [
      'Mã Lượt Khám',
      'Số Vé Sảnh',
      'Số Vé Khám',
      'Tên Bệnh Nhân',
      'Số Điện Thoại',
      'Khoa Tiếp Nhận Ban Đầu',
      'Khoa Khám Hiện Tại',
      'Trạng Thái',
      'Cờ Cấp Cứu STAT',
      'Lý Do Cấp Cứu',
      'Triệu Chứng Chính',
      'Thời Gian Tạo',
      'Thời Gian Tiếp Nhận Xong',
    ];

    const rows = visits.map((v) => [
      v.id,
      v.hallTicketNumber || '',
      v.clinicTicketNumber || '',
      v.patient?.name || '',
      v.patient?.phone || '',
      v.initialDepartment ? `${v.initialDepartment.code} - ${v.initialDepartment.name}` : '',
      v.currentDepartment ? `${v.currentDepartment.code} - ${v.currentDepartment.name}` : '',
      v.status,
      v.vital?.isRedFlag ? 'CÓ (STAT)' : 'Không',
      v.vital?.redFlagReason || '',
      v.chiefComplaint || '',
      v.createdAt ? new Date(v.createdAt).toISOString() : '',
      v.intakeCompletedAt ? new Date(v.intakeCompletedAt).toISOString() : '',
    ]);

    const csvContent = [
      headers.map(escapeCsv).join(','),
      ...rows.map((row) => row.map(escapeCsv).join(',')),
    ].join('\r\n');

    // Return with UTF-8 BOM for Microsoft Excel compatibility
    return '\uFEFF' + csvContent;
  }
}
