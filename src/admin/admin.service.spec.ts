import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { Department } from '../department/entities/department.entity';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { SystemConfig } from './entities/system-config.entity';
import { User } from '../database/entities/user.entity';
import { AuthSession } from '../auth/entities/auth-session.entity';
import { AuditLog } from '../common/entities/audit-log.entity';
import { TriageRule } from '../triage/entities/triage-rule.entity';
import { Visit } from '../visit/entities/visit.entity';
import { VisitVital } from '../visit/entities/visit-vital.entity';
import { ReceptionEtaForecast } from '../visit/entities/reception-eta-forecast.entity';
import { ReceptionDeskShift } from '../visit/entities/reception-desk-shift.entity';
import { AuditService } from '../common/audit.service';
import { Role } from '../user/enums/role.enum';
import { RoomType } from '../department/enums/room-type.enum';
import { ShiftType } from '../department/enums/shift-type.enum';
import { VisitStatus } from '../visit/enums/visit-status.enum';

describe('AdminService', () => {
  let service: AdminService;

  const mockDepartmentRepo: any = {
    find: jest.fn<any>().mockResolvedValue([
      {
        id: 'dept-1',
        code: 'P.101',
        name: 'Reception',
        roomType: RoomType.RECEPTION,
        floor: 1,
        avgServiceTimeMin: 10,
      },
      {
        id: 'dept-2',
        code: 'P.102',
        name: 'Internal Medicine',
        roomType: RoomType.CONSULTATION,
        specialtyId: 'cardio',
        floor: 1,
        avgServiceTimeMin: 15,
      },
    ]),
    findOne: jest.fn<any>(),
    create: jest.fn<any>((dto) => dto),
    save: jest.fn<any>((entity) => Promise.resolve({ id: 'dept-1', ...(entity as any) })),
    count: jest.fn<any>().mockResolvedValue(10),
  };

  const mockScheduleRepo: any = {
    find: jest.fn<any>(),
    findOne: jest.fn<any>(),
    create: jest.fn<any>((dto) => dto),
    save: jest.fn<any>((entity) => Promise.resolve({ id: 'sched-1', ...(entity as any) })),
    delete: jest.fn<any>().mockResolvedValue({ affected: 1 }),
    count: jest.fn<any>().mockResolvedValue(5),
    createQueryBuilder: jest.fn<any>(() => ({
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn<any>().mockResolvedValue([]),
    })),
  };

  const mockConfigRepo: any = {
    find: jest.fn<any>().mockResolvedValue([
      {
        id: 'cfg-1',
        configKey: 'BR-QUEUE-PRIORITY',
        configValue: '{"alphaWaitWeight":0.7}',
        version: 1,
      },
    ]),
    findOne: jest.fn<any>(),
    save: jest.fn<any>((entity) => Promise.resolve({ ...(entity as any) })),
  };

  const mockUserRepo: any = {
    find: jest.fn<any>(),
    findOne: jest.fn<any>(),
    create: jest.fn<any>((dto) => dto),
    save: jest.fn<any>((entity) => Promise.resolve({ id: 'user-1', ...(entity as any) })),
    update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
    count: jest.fn<any>().mockResolvedValue(50),
    createQueryBuilder: jest.fn<any>(() => ({
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn<any>().mockResolvedValue([[{ id: 'u1', name: 'Test' }], 1]),
      getRawMany: jest.fn<any>().mockResolvedValue([
        { role: 'DOCTOR', count: '10' },
        { role: 'NURSE', count: '15' },
      ]),
    })),
  };

  const mockSessionRepo: any = {
    update: jest.fn<any>().mockResolvedValue({ affected: 1 }),
  };

  const mockAuditRepo: any = {
    createQueryBuilder: jest.fn<any>(() => ({
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest
        .fn<any>()
        .mockResolvedValue([
          [{ id: 'log-1', action: 'CREATE_STAFF_USER', actorRole: 'ADMIN', createdAt: new Date() }],
          1,
        ]),
    })),
  };

  const mockTriageRuleRepo: any = {
    find: jest.fn<any>().mockResolvedValue([
      {
        id: 'rule-1',
        symptomCode: 'SYM_FEVER',
        symptomName: 'Sốt cao',
        targetDepartmentId: 'dept-2',
        priorityWeight: 3,
      },
    ]),
    findOne: jest.fn<any>(),
    create: jest.fn<any>((dto) => dto),
    save: jest.fn<any>((entity) => Promise.resolve({ id: 'rule-1', ...(entity as any) })),
    delete: jest.fn<any>().mockResolvedValue({ affected: 1 }),
  };

  const mockVisitRepo: any = {
    count: jest.fn<any>().mockResolvedValue(100),
    createQueryBuilder: jest.fn<any>(() => ({
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn<any>().mockResolvedValue([
        {
          id: 'v-1',
          hallTicketNumber: 'T-001',
          clinicTicketNumber: 'K-001',
          status: VisitStatus.COMPLETED,
          patientId: 'p-1',
          initialDepartmentId: 'dept-1',
          currentDepartmentId: 'dept-2',
          patient: { name: 'Nguyen Van A', phone: '0901234567' },
          initialDepartment: { code: 'P.101', name: 'Reception' },
          currentDepartment: { code: 'P.102', name: 'Internal Medicine' },
          vital: { news2Score: 2, news2Risk: 'LOW', isRedFlag: false },
          createdAt: new Date('2026-11-20T08:00:00Z'),
          intakeCompletedAt: new Date('2026-11-20T08:15:00Z'),
        },
      ]),
    })),
  };

  const mockVisitVitalRepo: any = {
    createQueryBuilder: jest.fn<any>(() => ({
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn<any>().mockResolvedValue([
        { id: 'vit-1', news2Score: 2, news2Risk: 'LOW', isRedFlag: false },
        {
          id: 'vit-2',
          news2Score: 7,
          news2Risk: 'HIGH',
          isRedFlag: true,
          redFlagReason: 'Khó thở cấp',
        },
      ]),
    })),
  };

  const mockEtaForecastRepo: any = {
    createQueryBuilder: jest.fn<any>(() => ({
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn<any>().mockResolvedValue([
        {
          ticketId: 't-1',
          queuedAt: new Date('2026-11-20T08:00:00Z'),
          estimatedStartAt: new Date('2026-11-20T08:10:00Z'),
          actualStartedAt: new Date('2026-11-20T08:11:30Z'), // error 1.5 min
        },
      ]),
    })),
  };

  const mockReceptionShiftRepo: any = {
    createQueryBuilder: jest.fn<any>(() => ({
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn<any>().mockResolvedValue([]),
    })),
    findOne: jest.fn<any>(),
    create: jest.fn<any>((dto) => dto),
    save: jest.fn<any>((entity) => Promise.resolve({ id: 'rshift-1', ...(entity as any) })),
    delete: jest.fn<any>().mockResolvedValue({ affected: 1 }),
  };

  const mockAuditService: any = {
    log: jest.fn<any>().mockResolvedValue({ id: 'audit-1' }),
  };

  const adminActor = { id: 'admin-id-1', role: Role.ADMIN };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: getRepositoryToken(Department), useValue: mockDepartmentRepo },
        { provide: getRepositoryToken(DoctorSchedule), useValue: mockScheduleRepo },
        { provide: getRepositoryToken(SystemConfig), useValue: mockConfigRepo },
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
        { provide: getRepositoryToken(AuthSession), useValue: mockSessionRepo },
        { provide: getRepositoryToken(AuditLog), useValue: mockAuditRepo },
        { provide: getRepositoryToken(TriageRule), useValue: mockTriageRuleRepo },
        { provide: getRepositoryToken(Visit), useValue: mockVisitRepo },
        { provide: getRepositoryToken(VisitVital), useValue: mockVisitVitalRepo },
        { provide: getRepositoryToken(ReceptionEtaForecast), useValue: mockEtaForecastRepo },
        { provide: getRepositoryToken(ReceptionDeskShift), useValue: mockReceptionShiftRepo },
        { provide: AuditService, useValue: mockAuditService },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
    mockDepartmentRepo.manager = { existsBy: async () => true };
    mockConfigRepo.manager = {
      transaction: async (run: any) => run({ getRepository: () => mockConfigRepo }),
    };
    mockScheduleRepo.manager = {
      transaction: async (run: (manager: unknown) => Promise<unknown>) =>
        run({
          existsBy: async () => true,
          query: jest.fn<any>().mockResolvedValue([{ count: 0, already_admitted: false }]),
          getRepository: (entity: unknown) =>
            entity === DoctorSchedule
              ? mockScheduleRepo
              : entity === Department
                ? mockDepartmentRepo
                : mockUserRepo,
        }),
    };
    mockReceptionShiftRepo.manager = {
      transaction: async (run: (manager: unknown) => Promise<unknown>) =>
        run({
          existsBy: async () => true,
          query: jest.fn<any>().mockResolvedValue([{ count: 0 }]),
          getRepository: (entity: unknown) =>
            entity === ReceptionDeskShift ? mockReceptionShiftRepo : mockUserRepo,
        }),
    };
    mockUserRepo.manager = {
      transaction: async (run: (manager: unknown) => Promise<unknown>) =>
        run({
          existsBy: async () => true,
          query: jest.fn<any>().mockResolvedValue([{}]),
          getRepository: (entity: unknown) => (entity === User ? mockUserRepo : mockSessionRepo),
        }),
    };
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('listUsers', () => {
    it('returns paginated users with total and pages', async () => {
      const res = await service.listUsers({ page: 1, limit: 10 });
      expect(res.items.length).toBe(1);
      expect(res.total).toBe(1);
      expect(res.page).toBe(1);
      expect(res.limit).toBe(10);
    });
    it('combines keyword, role and inactive status before fetching the second page', async () => {
      await service.listUsers({
        search: '  Ví dụ  ',
        role: Role.NURSE,
        isActive: false,
        page: 2,
        limit: 10,
      });
      const builder = mockUserRepo.createQueryBuilder.mock.results[0].value;
      expect(builder.andWhere).toHaveBeenCalledWith(expect.stringContaining('user.email ILIKE'), {
        term: '%Ví dụ%',
      });
      expect(builder.andWhere).toHaveBeenCalledWith(expect.stringContaining('ar.role = :role'), {
        role: Role.NURSE,
      });
      expect(builder.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', {
        isActive: false,
      });
      expect(builder.skip).toHaveBeenCalledWith(10);
      expect(builder.take).toHaveBeenCalledWith(10);
    });
  });

  describe('createStaffUser', () => {
    it('throws ConflictException if email is already registered', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({ id: 'existing', email: 'doc@ez.com' });
      await expect(
        service.createStaffUser(
          {
            email: 'doc@ez.com',
            password: 'Password@123',
            name: 'Dr. John',
            role: Role.DOCTOR,
          },
          adminActor,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('creates and returns staff user without password hash', async () => {
      mockUserRepo.findOne.mockResolvedValue(null);
      const res = await service.createStaffUser(
        {
          email: 'newdoc@ez.com',
          password: 'Password@123',
          name: 'Dr. New',
          role: Role.DOCTOR,
          specialtyId: 'cardio',
        },
        adminActor,
      );
      expect(res.email).toBe('newdoc@ez.com');
      expect((res as any).password).toBeUndefined();
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CREATE_STAFF_USER' }),
      );
    });
  });

  describe('toggleUserStatus', () => {
    it('prevents admin from deactivating their own account', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...adminActor, isActive: true })
        .mockResolvedValueOnce({ ...adminActor, isActive: true });
      await expect(service.toggleUserStatus(adminActor.id, false, adminActor)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('revokes active sessions on account deactivation', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...adminActor, isActive: true })
        .mockResolvedValueOnce({ id: 'staff-2', role: Role.NURSE, isActive: true });
      const res = await service.toggleUserStatus('staff-2', false, adminActor);
      expect(res.isActive).toBe(false);
      expect(mockSessionRepo.update).toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it('hashes new password and revokes existing sessions', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({ id: 'staff-3', password: 'old' });
      const res = await service.resetPassword(
        'staff-3',
        { newPassword: 'NewPassword@123' },
        adminActor,
      );
      expect(res.message).toBeDefined();
      expect(mockSessionRepo.update).toHaveBeenCalled();
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ADMIN_RESET_PASSWORD' }),
      );
    });
  });

  describe('configs and rules', () => {
    it('updates system config and validates JSON for BR-QUEUE-PRIORITY', async () => {
      mockConfigRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        configKey: 'BR-QUEUE-PRIORITY',
        configValue: '{}',
        version: 1,
      });

      const res = await service.updateConfig(
        'BR-QUEUE-PRIORITY',
        { configValue: JSON.stringify({ alphaWaitWeight: 0.8 }) },
        adminActor,
      );
      expect(res.version).toBe(2);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UPDATE_SYSTEM_CONFIG' }),
        expect.anything(),
      );
    });

    it('rejects invalid JSON for BR-QUEUE-PRIORITY', async () => {
      mockConfigRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        configKey: 'BR-QUEUE-PRIORITY',
        configValue: '{}',
        version: 1,
      });

      await expect(
        service.updateConfig('BR-QUEUE-PRIORITY', { configValue: 'not a json' }, adminActor),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects moving a rule to a missing room before writing or logging', async () => {
      mockTriageRuleRepo.findOne.mockResolvedValueOnce({ id: 'r', targetDepartmentId: 'old' });
      mockDepartmentRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.updateTriageRule('r', { targetDepartmentId: 'missing' }, adminActor),
      ).rejects.toMatchObject({ status: 404 });
      expect(mockTriageRuleRepo.save).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
    it('preserves explicit false and empty tags, then audits removal by symptom code', async () => {
      const rule = {
        id: 'r',
        symptomCode: 'SYM_TEST',
        isRedFlag: true,
        contraindicationTags: ['old'],
      };
      mockTriageRuleRepo.findOne.mockResolvedValueOnce({ ...rule }).mockResolvedValueOnce(rule);
      const patch = {
        isRedFlag: false,
        contraindicationTags: [],
        priorityWeight: 1,
        symptomName: ' Test ',
      };
      await expect(service.updateTriageRule('r', patch, adminActor)).resolves.toMatchObject({
        ...patch,
        symptomName: 'Test',
      });
      await service.deleteTriageRule('r', adminActor);
      expect(mockTriageRuleRepo.delete).toHaveBeenCalledWith('r');
      expect(mockAuditService.log).toHaveBeenLastCalledWith(
        expect.objectContaining({
          action: 'DELETE_TRIAGE_RULE',
          targetEntityId: 'r',
          metadata: { symptomCode: rule.symptomCode },
        }),
      );
    });
    it('creates a new triage rule', async () => {
      mockTriageRuleRepo.findOne.mockResolvedValueOnce(null);
      mockDepartmentRepo.findOne.mockResolvedValueOnce({ id: 'dept-2', code: 'P.102' });

      const res = await service.createTriageRule(
        {
          symptomCode: 'SYM_COUGH',
          symptomName: 'Ho khan kéo dài',
          targetDepartmentId: 'dept-2',
          priorityWeight: 2,
        },
        adminActor,
      );

      expect(res.symptomCode).toBe('SYM_COUGH');
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CREATE_TRIAGE_RULE' }),
      );
    });
  });

  describe('account handover', () => {
    const user = { id: 'u', role: Role.NURSE, isActive: true, password: 'hidden' };
    const grant = {
      role: Role.ADMIN,
      expectedRole: Role.NURSE,
      roleChangeReason: ' promotion ',
      handoverConfirmed: true,
      confirmAdminGrant: true,
    };
    function setup(target: object = user, work: object = {}) {
      const manager = {
        query: async () => [work],
        getRepository: (entity: unknown) => (entity === User ? mockUserRepo : mockSessionRepo),
        update: jest.fn(async () => ({ affected: 1 })),
        existsBy: async () => true,
      };
      mockUserRepo.manager.transaction = (fn: (m: typeof manager) => unknown) => fn(manager);
      mockUserRepo.findOne.mockResolvedValueOnce(adminActor).mockResolvedValueOnce({ ...target });
      return manager;
    }
    it.each([
      [{ ...grant, expectedRole: Role.DOCTOR }, /đã thay đổi/],
      [{ ...grant, roleChangeReason: ' ' }, /lý do/],
      [{ ...grant, handoverConfirmed: false }, /bàn giao/],
      [{ ...grant, confirmAdminGrant: false }, /xác nhận riêng/],
    ] as const)('checks the old role and explicit consent for %j', async (dto, reason) => {
      const manager = setup();
      await expect(service.updateStaffUser('u', dto, adminActor)).rejects.toThrow(reason);
      expect(manager.update).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
    it('requires handover even on deactivation', async () => {
      setup(user, { nurseVisits: 1 });
      await expect(service.updateStaffUser('u', { isActive: false }, adminActor)).rejects.toThrow(
        /sàng lọc/,
      );
      expect(mockSessionRepo.update).not.toHaveBeenCalled();
    });
    it('changes staff role, revokes sessions and omits the password from the result', async () => {
      const manager = setup();
      const saved = await service.updateStaffUser('u', grant, adminActor);
      expect(saved.role).toBe(Role.ADMIN);
      expect(saved).not.toHaveProperty('password');
      expect(manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { userId: 'u' },
        { role: Role.ADMIN, specialtyId: null },
      );
      expect(mockSessionRepo.update).toHaveBeenCalledTimes(1);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CHANGE_USER_ROLE',
          metadata: expect.objectContaining({ reason: 'promotion', adminGrantConfirmed: true }),
        }),
        manager,
      );
    });
    it('requires a specialty to enable a doctor', async () => {
      setup({ ...user, role: Role.DOCTOR, isActive: false });
      await expect(service.updateStaffUser('u', { isActive: true }, adminActor)).rejects.toThrow(
        /chuyên khoa/,
      );
    });
    it('checks duplicate contacts after trimming and allows the current owner', async () => {
      setup();
      mockUserRepo.findOne.mockResolvedValueOnce(user).mockResolvedValueOnce({ id: 'other' });
      await expect(
        service.updateStaffUser(
          'u',
          { phone: ' 0901234567 ', nationalId: '123456789012' },
          adminActor,
        ),
      ).rejects.toThrow(/CCCD/);
      expect(mockUserRepo.findOne).toHaveBeenCalledWith({ where: { phone: '0901234567' } });
      expect(mockUserRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('diagnostic catalog', () => {
    const input = { code: 'LAB_TEST', name: 'Test', departmentId: 'lab' };
    const existing = { ...input, id: 'svc', revision: 2, isActive: true };
    const changes = { name: 'New name', departmentId: 'lab', revision: 2, isActive: true };
    const lab = { roomType: RoomType.LABORATORY, isActive: true };

    function catalog(old: unknown, room: unknown = lab) {
      const repo = {
        findOne: jest.fn(async () => old),
        create: (item: object) => item,
        save: jest.fn(async (item: object) => ({ id: 'svc', revision: 1, ...item })),
      };
      const manager = {
        getRepository: (entity: unknown) =>
          entity === Department ? { findOne: async () => room } : repo,
      };
      mockDepartmentRepo.manager.transaction = (run: (m: typeof manager) => unknown) =>
        run(manager);
      return { repo, manager };
    }

    it('creates an active service and records its identifier in the same transaction', async () => {
      const { manager } = catalog(null);
      await expect(service.saveDiagnostic(input, adminActor)).resolves.toMatchObject({
        ...input,
        isActive: true,
      });
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'CREATE_DIAGNOSTIC_SERVICE',
          targetEntityId: 'svc',
          actorId: adminActor.id,
        }),
        manager,
      );
    });
    it.each([
      null,
      { ...lab, isActive: false },
      { ...lab, archivedAt: new Date() },
      { roomType: RoomType.CONSULTATION, isActive: true },
    ])('rejects an unavailable laboratory %j', async (room) => {
      const { repo } = catalog(null, room);
      await expect(service.saveDiagnostic(input, adminActor)).rejects.toThrow(ConflictException);
      expect(repo.save).not.toHaveBeenCalled();
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
    it('rejects stale revisions and moves of services referenced by routing rules', async () => {
      const { repo } = catalog({ ...existing, code: 'LAB_URINE' });
      await expect(
        service.saveDiagnostic({ ...changes, revision: 1 }, adminActor, 'svc'),
      ).rejects.toThrow(/đã thay đổi/);
      await expect(
        service.saveDiagnostic({ ...changes, departmentId: 'other' }, adminActor, 'svc'),
      ).rejects.toThrow(/không thể đổi phòng/);
      expect(repo.save).not.toHaveBeenCalled();
    });
    it('allows retiring a service in a closed lab without moving it', async () => {
      catalog(existing, null);
      await expect(
        service.saveDiagnostic({ ...changes, isActive: false }, adminActor, 'svc'),
      ).resolves.toMatchObject({ code: input.code, isActive: false });
    });
    it('translates unique conflicts but propagates other persistence errors', async () => {
      const { repo } = catalog(null);
      repo.save
        .mockRejectedValueOnce({ code: '23505' })
        .mockRejectedValueOnce(new Error('offline'));
      await expect(service.saveDiagnostic(input, adminActor)).rejects.toThrow(ConflictException);
      await expect(service.saveDiagnostic(input, adminActor)).rejects.toThrow('offline');
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
  });

  describe('report boundaries', () => {
    const period = { startDate: '2026-12-31', endDate: '2026-12-31' };
    it('applies the same local day to every source, using the station-specific timestamp', async () => {
      await service.getDepartmentReports(period);
      await service.getEtaPerformance(period);
      await service.getTriageRiskReport(period);
      await service.exportReportCsv({ ...period, departmentId: 'dept-1' });
      for (const [builder, field] of [
        [mockVisitRepo.createQueryBuilder.mock.results[0].value, 'visit.createdAt'],
        [mockEtaForecastRepo.createQueryBuilder.mock.results[0].value, 'forecast.queuedAt'],
        [mockVisitVitalRepo.createQueryBuilder.mock.results[0].value, 'vital.createdAt'],
        [mockVisitRepo.createQueryBuilder.mock.results[1].value, 'visit.createdAt'],
      ] as const) {
        expect(builder.andWhere).toHaveBeenCalledWith(field + ' >= :startDate', {
          startDate: new Date('2026-12-30T17:00Z'),
        });
        expect(builder.andWhere).toHaveBeenCalledWith(field + ' < :endDate', {
          endDate: new Date('2026-12-31T17:00Z'),
        });
      }
      expect(mockVisitRepo.createQueryBuilder.mock.results[1].value.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('visit.currentDepartmentId'),
        { deptId: 'dept-1' },
      );
    });
    it('counts the original room separately from the room that completed the visit', async () => {
      expect(await service.getDepartmentReports({})).toEqual([
        expect.objectContaining({
          id: 'dept-1',
          totalInitialVisits: 1,
          totalCurrentVisits: 0,
          completedVisits: 0,
        }),
        expect.objectContaining({
          id: 'dept-2',
          totalInitialVisits: 0,
          totalCurrentVisits: 1,
          completedVisits: 1,
        }),
      ]);
    });
    it('uses disjoint ETA buckets, cumulative accuracy and only evaluated forecasts', async () => {
      const queuedAt = new Date('2026-12-31T01:00Z');
      const builder = mockEtaForecastRepo.createQueryBuilder();
      const rows = [3, 5, 10, 11].map((minutes) => ({
        queuedAt,
        estimatedStartAt: queuedAt,
        actualStartedAt: new Date(+queuedAt + minutes * 60000),
      }));
      builder.getMany.mockResolvedValueOnce([
        ...rows,
        { queuedAt },
        { queuedAt, actualStartedAt: queuedAt },
      ]);
      mockEtaForecastRepo.createQueryBuilder.mockReturnValueOnce(builder);
      expect(await service.getEtaPerformance({})).toEqual({
        totalForecasts: 6,
        evaluatedCount: 4,
        maeMinutes: 7.25,
        avgActualWaitMinutes: 7.3,
        avgEstimatedWaitMinutes: 0,
        within3MinCount: 1,
        within3MinRate: 25,
        within5MinCount: 2,
        within5MinRate: 50,
        distribution: { under3Min: 1, from3To5Min: 1, from5To10Min: 1, over10Min: 1 },
      });
    });
    it('keeps total forecasts and returns finite metrics before any actual start', async () => {
      const builder = mockEtaForecastRepo.createQueryBuilder();
      builder.getMany.mockResolvedValueOnce([{ actualStartedAt: null }]);
      mockEtaForecastRepo.createQueryBuilder.mockReturnValueOnce(builder);
      expect(await service.getEtaPerformance({})).toEqual({
        totalForecasts: 1,
        evaluatedCount: 0,
        maeMinutes: 0,
        avgActualWaitMinutes: 0,
        avgEstimatedWaitMinutes: 0,
        within3MinCount: 0,
        within3MinRate: 0,
        within5MinCount: 0,
        within5MinRate: 0,
        distribution: { under3Min: 0, from3To5Min: 0, from5To10Min: 0, over10Min: 0 },
      });
    });
    it('groups staff counts as numbers', async () => {
      expect((await service.getAdminStats()).users.byRole).toEqual({ DOCTOR: 10, NURSE: 15 });
    });
  });

  describe('reports and analytics', () => {
    it('calculates summary with visit status breakdown and STAT count', async () => {
      const summary = await service.getReportSummary({});
      expect(summary.totalVisits).toBe(1);
      expect(summary.uniquePatients).toBe(1);
      expect(summary.byStatus[VisitStatus.COMPLETED]).toBe(1);
    });

    it('uses Vietnam business-day boundaries for inclusive report dates', async () => {
      await service.getReportSummary({ startDate: '2026-11-23', endDate: '2026-11-23' });
      const builder = mockVisitRepo.createQueryBuilder.mock.results[0].value;
      expect(builder.andWhere).toHaveBeenCalledWith('visit.createdAt >= :startDate', {
        startDate: new Date('2026-11-22T17:00:00.000Z'),
      });
      expect(builder.andWhere).toHaveBeenCalledWith('visit.createdAt < :endDate', {
        endDate: new Date('2026-11-23T17:00:00.000Z'),
      });
    });

    it('evaluates ETA algorithm performance (MAE & accuracy within 3 min)', async () => {
      const eta = await service.getEtaPerformance({});
      expect(eta.evaluatedCount).toBe(1);
      expect(eta.maeMinutes).toBe(1.5);
      expect(eta.within3MinRate).toBe(100);
      expect(eta.distribution.under3Min).toBe(1);
    });

    it('reports recorded red flags without a retired risk score', async () => {
      const triage = await service.getTriageRiskReport({});
      expect(triage.totalVitals).toBe(2);
      expect(triage).not.toHaveProperty('riskTiers');
      expect(triage.redFlags.count).toBe(1);
    });

    it('generates Excel-compatible CSV with UTF-8 BOM', async () => {
      const csv = await service.exportReportCsv({});
      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv).toContain('Mã Lượt Khám');
      expect(csv).toContain('T-001');
      expect(csv).toContain('Nguyen Van A');
    });
  });

  describe('audit logs', () => {
    it('returns paginated audit trail', async () => {
      const logs = await service.listAuditLogs({ page: 1, limit: 10 });
      expect(logs.items.length).toBe(1);
      expect(logs.total).toBe(1);
    });
    it('includes target ID and metadata in audit keyword matching', async () => {
      await service.listAuditLogs({ search: 'quay-01', page: 2, limit: 10 });
      const builder = mockAuditRepo.createQueryBuilder.mock.results[0].value;
      expect(builder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('CAST(log.targetEntityId AS text)'),
        { term: '%quay-01%' },
      );
      expect(builder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('CAST(log.metadata AS text)'),
        { term: '%quay-01%' },
      );
      expect(builder.skip).toHaveBeenCalledWith(10);
      expect(builder.take).toHaveBeenCalledWith(10);
    });
  });

  describe('reception desk shifts', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-20T00:00:00Z'));
    });
    afterEach(() => jest.useRealTimers());
    it('creates a reception shift assignment after verifying role and collision', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'rec-1',
        name: 'Le Tan A',
        role: Role.RECEPTIONIST,
      });
      mockReceptionShiftRepo.findOne.mockResolvedValue(null);

      const res = await service.createReceptionShift(
        {
          shiftDate: '2026-11-20',
          shiftType: ShiftType.MORNING,
          deskCode: '01',
          receptionistId: 'rec-1',
        },
        adminActor,
      );

      expect(res.deskCode).toBe('01');
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CREATE_RECEPTION_SHIFT' }),
        expect.anything(),
      );
    });
  });
  describe('past assignment protection', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-11-26T04:30:00Z'));
    });
    afterEach(() => {
      jest.useRealTimers();
    });
    it('rejects creating an ended doctor shift before saving', async () => {
      await expect(
        service.createSchedule({
          doctorId: 'doctor',
          departmentCode: 'P.105',
          shiftDate: '2026-11-26',
          shiftType: ShiftType.MORNING,
        }),
      ).rejects.toThrow('Không phân công ca đã kết thúc.');
      expect(mockScheduleRepo.save).not.toHaveBeenCalled();
    });
    it.each(['doctor', 'reception'])(
      'rejects ended %s shift without deletion or audit success',
      async (kind) => {
        const repo = kind === 'doctor' ? mockScheduleRepo : mockReceptionShiftRepo;
        repo.findOne.mockResolvedValue({
          id: 'shift-1',
          departmentId: 'room',
          shiftDate: '2026-11-26',
          shiftType: ShiftType.MORNING,
        });
        const result =
          kind === 'doctor'
            ? service.deleteSchedule('shift-1', adminActor)
            : service.deleteReceptionShift('shift-1', adminActor);
        await expect(result).rejects.toThrow('Không thể hủy phân công ca đã kết thúc.');
        expect(repo.delete).not.toHaveBeenCalled();
        expect(mockAuditService.log).not.toHaveBeenCalled();
      },
    );
    it.each(['doctor', 'reception'])(
      'allows ongoing/future %s shift and keeps audit',
      async (kind) => {
        const repo = kind === 'doctor' ? mockScheduleRepo : mockReceptionShiftRepo;
        repo.findOne.mockResolvedValue({
          id: 'shift-1',
          departmentId: 'room',
          shiftDate: '2026-11-26',
          shiftType: ShiftType.AFTERNOON,
        });
        if (kind === 'doctor')
          mockDepartmentRepo.findOne.mockResolvedValue({ id: 'room', code: 'P.105' });
        await (kind === 'doctor'
          ? service.deleteSchedule('shift-1', adminActor)
          : service.deleteReceptionShift('shift-1', adminActor));
        expect(repo.delete).toHaveBeenCalledWith('shift-1');
        expect(mockAuditService.log).toHaveBeenCalled();
      },
    );
  });
  describe('doctor schedule defaults', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-12-04T00:00:00Z'));
    });
    afterEach(() => jest.useRealTimers());
    it.each([
      ['doctor', { id: 'busy' }, null, /Doctor already assigned/],
      ['room', null, { id: 'busy' }, /Room already has/],
    ] as const)(
      'rejects the same %s in the same date and shift',
      async (_, doctorBooking, roomBooking, reason) => {
        mockDepartmentRepo.findOne.mockResolvedValueOnce({
          id: 'room',
          roomType: RoomType.CONSULTATION,
          specialtyId: 'cardio',
          isActive: true,
        });
        mockUserRepo.findOne.mockResolvedValueOnce({ id: 'doctor', specialtyId: 'cardio' });
        mockScheduleRepo.findOne.mockResolvedValueOnce(doctorBooking);
        if (!doctorBooking) mockScheduleRepo.findOne.mockResolvedValueOnce(roomBooking);
        await expect(
          service.createSchedule({
            doctorId: 'doctor',
            departmentCode: 'P.103',
            shiftDate: '2026-12-05',
            shiftType: ShiftType.MORNING,
          }),
        ).rejects.toThrow(reason);
        const slot = { shiftDate: new Date('2026-12-05'), shiftType: ShiftType.MORNING };
        expect(mockScheduleRepo.findOne).toHaveBeenCalledWith({
          where: { doctorId: 'doctor', ...slot },
        });
        if (!doctorBooking)
          expect(mockScheduleRepo.findOne).toHaveBeenCalledWith({
            where: { departmentId: 'room', ...slot },
          });
        expect(mockScheduleRepo.save).not.toHaveBeenCalled();
      },
    );
    it('scopes schedules to the selected day and room, reception shifts to the day', async () => {
      await service.listSchedules('2026-12-05', 'P.103');
      const doctors = mockScheduleRepo.createQueryBuilder.mock.results[0].value;
      expect(doctors.andWhere).toHaveBeenCalledWith('schedule.shiftDate = :shiftDate', {
        shiftDate: '2026-12-05',
      });
      expect(doctors.andWhere).toHaveBeenCalledWith('department.code = :code', { code: 'P.103' });
      await service.listReceptionShifts('2026-12-05');
      const shifts = mockReceptionShiftRepo.createQueryBuilder.mock.results[0].value;
      expect(shifts.andWhere).toHaveBeenCalledWith('shift.shiftDate = :shiftDate', {
        shiftDate: '2026-12-05',
      });
    });
    it.each([undefined, 8])(
      'creates a schedule with room default or explicit quota: %s',
      async (quota) => {
        mockDepartmentRepo.findOne.mockResolvedValue({
          id: 'room',
          isActive: true,
          roomType: RoomType.CONSULTATION,
          specialtyId: 'cardio',
          maxQuotaPerSlot: 23,
          avgServiceTimeMin: 17,
        });
        mockUserRepo.findOne.mockResolvedValue({
          id: 'doctor',
          specialtyId: 'cardio',
          role: Role.DOCTOR,
        });
        mockScheduleRepo.findOne.mockResolvedValue(null);
        await service.createSchedule({
          doctorId: 'doctor',
          departmentCode: 'P.105',
          shiftDate: '2026-12-05',
          shiftType: ShiftType.MORNING,
          maxQuota: quota,
        });
        expect(mockScheduleRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({ maxQuota: quota ?? 23, slotDurationMin: 17 }),
        );
      },
    );
    it('creates rooms on floor 0 by default and persists normalized Vietnamese labels', async () => {
      mockDepartmentRepo.findOne.mockResolvedValue(null);
      await service.createDepartment({
        code: ' P.555 ',
        name: ' General Internal Medicine Clinic ',
        roomType: RoomType.CONSULTATION,
        specialtyId: 'cardio',
      });
      expect(mockDepartmentRepo.findOne).toHaveBeenCalledWith({ where: { code: 'P.555' } });
      expect(mockDepartmentRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'P.555', name: 'Phòng khám Nội tổng quát', floor: 0 }),
      );
    });
    it('preserves explicit shift duration instead of replacing it with the room default', async () => {
      mockDepartmentRepo.findOne.mockResolvedValue({
        id: 'room',
        isActive: true,
        roomType: RoomType.CONSULTATION,
        specialtyId: 'cardio',
        maxQuotaPerSlot: 23,
        avgServiceTimeMin: 17,
      });
      mockUserRepo.findOne.mockResolvedValue({
        id: 'doctor',
        specialtyId: 'cardio',
        role: Role.DOCTOR,
        isActive: true,
      });
      mockScheduleRepo.findOne.mockResolvedValue(null);
      await service.createSchedule({
        doctorId: 'doctor',
        departmentCode: 'P.105',
        shiftDate: '2026-12-05',
        shiftType: ShiftType.MORNING,
        slotDurationMin: 12,
      });
      expect(mockScheduleRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ slotDurationMin: 12, maxQuota: 23 }),
      );
      expect(mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'doctor', role: Role.DOCTOR, isActive: true },
      });
    });
  });
});
