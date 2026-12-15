import { recommendVisitSymptoms } from './keyword-review';
import { QueueTicketStatus } from './enums/queue-ticket.enum';
import 'reflect-metadata';
import { jest, beforeEach, afterEach } from '@jest/globals';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { User } from '../database/entities/user.entity';
import { Department } from '../department/entities/department.entity';
import { RoomType } from '../department/enums/room-type.enum';
import { Role } from '../user/enums/role.enum';
import { ROLES_KEY } from '../common/constants/auth.constants';
import { BUSINESS_WINDOWS, DEPARTMENT_CODES } from '../common/constants/clinical.constants';
import { SEED_DEPARTMENTS } from '../common/constants/seed.constants';
import { QueueTicket } from './entities/queue-ticket.entity';
import { VisitVital } from './entities/visit-vital.entity';
import { Visit } from './entities/visit.entity';
import { VisitStatus } from './enums/visit-status.enum';
import { ReceptionService } from './reception.service';
import { QueueTicketService } from './queue-ticket.service';
import { VisitController } from './visit.controller';

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-10-28T02:00:00Z'));
});
afterEach(() => jest.useRealTimers());

const normal = {
  chiefComplaint: 'Headache',
  noCurrentSymptoms: true,
  bloodPressureSystolic: 120,
  bloodPressureDiastolic: 80,
  heartRate: 75,
  temperature: 37,
  spo2: 98,
  respiratoryRate: 16,
};
const actor = { id: 'nurse', role: Role.NURSE };

function setup(departmentCode = 'NO') {
  const patient = { id: 'patient', name: 'Patient', allergies: [] };
  const visit = Object.assign(new Visit(), {
    id: 'visit',
    patientId: patient.id,
    patient,
    status: VisitStatus.TRIAGE_PENDING,
    triageStartedAt: new Date(),
    triageNurseId: actor.id,
    receptionistId: 'receptionist',
    hallTicketNumber: 'A-001',
    isPriority: true,
    createdAt: new Date(),
  });
  const department = {
    id: 'clinic',
    code: departmentCode,
    name: 'Nội',
    isActive: true,
    roomType: RoomType.CONSULTATION,
    maxQuotaPerSlot: 50,
  };
  const save = jest.fn(async (value: any) => value);
  const visitRepo = { save, find: jest.fn(async () => [visit]) };
  const vitalRepo = {
    save,
    findOne: async () => visit.vital ?? null,
    create: (value: any) => value,
  };
  const ticketRepo = { save, create: (value: any) => value, update: jest.fn(async () => ({})) };
  const manager = {
    getRepository: (entity: unknown) => {
      if (entity === Visit) return visitRepo;
      if (entity === VisitVital) return vitalRepo;
      if (entity === QueueTicket) return ticketRepo;
      if (entity === User) return { save, findOne: async () => patient };
      if (entity === DoctorSchedule)
        return {
          findOne: async () => ({ doctorId: 'doctor', maxQuota: 50 }),
          find: async () => [],
        };
      if (entity === Department)
        return {
          findOne: async ({ where }: any) =>
            where.code === 'P.001' ? { id: 'emergency', code: 'P.001' } : department,
        };
      return { find: async () => [] };
    },
    query: async (sql: string) => {
      if (sql.includes('FROM nurse_desk_shifts s JOIN service_points'))
        return [{ id: 'shift', nurse_id: actor.id, point_id: 'point' }];
      if (sql.includes('SELECT DISTINCT s.point_id')) return [];
      if (sql.includes('SELECT id FROM users')) return [{ id: actor.id }];
      if (sql.includes('SELECT nurse_id')) return [{ nurse_id: actor.id }];
      if (sql.includes('SELECT id FROM visits')) return [];
      return [{ count: 0 }];
    },
  };
  Object.assign(visitRepo, { manager });
  const queue = {
    transaction: async (callback: any) => callback(manager),
    lockVisit: async () => visit,
    requireIdempotencyKey: (key: string) => key,
    requireIssuanceWindow: () => ({ businessDate: '2026-10-28', expiresAt: new Date() }),
    fingerprint: () => 'fingerprint',
    runIdempotent: async (_key: string, _context: unknown, callback: any) => callback(manager),
    nextSequence: async () => 1,
    displayNumber: QueueTicketService.prototype.displayNumber,
    ticketResponse: (value: Visit) => ({ visitId: value.id, status: value.status }),
  };
  const service = new ReceptionService(
    ticketRepo as any,
    visitRepo as any,
    queue as any,
    { queueIssuanceWindows: BUSINESS_WINDOWS } as any,
    { create: jest.fn(async () => ({})) } as any,
    { log: jest.fn(async () => ({})) } as any,
  );
  return { service, visit, visitRepo, save, queue };
}

it.each([QueueTicketStatus.ACTIVE, QueueTicketStatus.CALLED])(
  'pauses a hall ticket in %s and preserves the visit for recall',
  async (status) => {
    const { service, visit, queue, save } = setup();
    visit.status = VisitStatus.HALL_WAITING;
    const ticket = { status, callAttempts: 1 };
    Object.assign(queue, { activeTicket: async () => ticket });
    await expect(
      service.pauseHallTicket(
        visit.id,
        { reason: ' Chưa có mặt ' },
        { id: 'desk', role: Role.RECEPTIONIST },
      ),
    ).resolves.toMatchObject({
      visitId: visit.id,
      status: VisitStatus.HALL_WAITING,
      ticketStatus: QueueTicketStatus.PAUSED,
    });
    expect(save).toHaveBeenCalledWith({
      status: QueueTicketStatus.PAUSED,
      callAttempts: 1,
      reissueReason: 'Chưa có mặt',
    });
  },
);

it('N01: loads triage visits independently of completed hall tickets, with priority ordering', async () => {
  const { service, visitRepo } = setup();
  expect(await service.getTriageQueue()).toEqual([
    expect.objectContaining({
      visitId: 'visit',
      hallTicketNumber: 'A-001',
      intakeCompleted: false,
      patient: expect.objectContaining({ name: 'Patient' }),
      isPriority: true,
      vital: null,
    }),
  ]);
  expect(visitRepo.find).toHaveBeenCalledWith({
    where: { status: VisitStatus.TRIAGE_PENDING, createdAt: expect.anything() },
    relations: { patient: true, vital: true, currentDepartment: true },
    order: { isPriority: 'DESC', createdAt: 'ASC', id: 'ASC' },
  });
  expect(Reflect.getMetadata(ROLES_KEY, VisitController.prototype.getTriageQueue)).toEqual([
    Role.NURSE,
    Role.ADMIN,
  ]);
});

it('N02, N03, N05: blocks assignment until intake, then issues a clinic ticket', async () => {
  const { service, visit } = setup();
  await expect(
    service.assignClinic(
      visit.id,
      { departmentCode: 'NO', overrideReason: 'Điều dưỡng đánh giá trực tiếp' },
      actor,
      'key',
    ),
  ).rejects.toMatchObject({ response: { code: 'VISIT_STATE_CONFLICT' }, status: 409 });
  await service.recordIntake(visit.id, normal, actor);
  expect(visit.intakeCompletedAt).toBeInstanceOf(Date);
  expect((await service.getTriageQueue())[0].intakeCompleted).toBe(true);
  await service.assignClinic(
    visit.id,
    { departmentCode: 'NO', overrideReason: 'Điều dưỡng đánh giá trực tiếp' },
    actor,
    'key',
  );
  expect(visit.status).toBe(VisitStatus.CLINIC_WAITING);
  expect(visit.clinicTicketNumber).toBe('NO-01');
  expect(visit.currentDepartmentId).toBe('clinic');
  expect(visit.receptionistId).toBe('receptionist');
  expect(visit.triageNurseId).toBe(actor.id);
});

it.each([{ spo2: 85 }, { bloodPressureSystolic: 80 }])(
  'N04: dispatches critical intake to P.001 and blocks ordinary assignment: %j',
  async (vitals) => {
    const { service, visit } = setup();
    const result = await service.recordIntake(visit.id, { ...normal, ...vitals }, actor);
    expect(result.isRedFlag).toBe(true);
    expect(visit.status).toBe(VisitStatus.EMERGENCY_DISPATCHED);
    expect(visit.currentDepartmentId).toBe('emergency');
    await expect(
      service.assignClinic(
        visit.id,
        { departmentCode: 'NO', overrideReason: 'Điều dưỡng đánh giá trực tiếp' },
        actor,
        'key',
      ),
    ).rejects.toMatchObject({ status: 409 });
  },
);

it.each([
  DEPARTMENT_CODES.PULMONOLOGY,
  DEPARTMENT_CODES.CARDIOLOGY,
  DEPARTMENT_CODES.NEPHROLOGY,
  DEPARTMENT_CODES.GERIATRICS,
])('N05: seeds and assigns specialty %s with its own clinic ticket', async (code) => {
  expect(SEED_DEPARTMENTS.find((department) => department.code === code)).toMatchObject({
    roomType: RoomType.CONSULTATION,
    avgServiceTimeMin: 15,
    maxQuotaPerSlot: 35,
  });
  const { service, visit } = setup(code);
  await service.recordIntake(visit.id, normal, actor);
  const result = await service.assignClinic(
    visit.id,
    { departmentCode: code, overrideReason: 'Đối chiếu trực tiếp' },
    actor,
    'key',
  );
  expect(result).toMatchObject({ departmentCode: code });
  expect(visit.status).toBe(VisitStatus.CLINIC_WAITING);
  expect(visit.clinicTicketNumber).toBe(`CL-${code.slice(2)}-01`);
});

it.each([
  normal,
  {
    ...normal,
    chiefComplaint: 'Khởi phát đột ngột méo miệng, liệt yếu nửa người trái, nói ngọng khó hiểu',
    bloodPressureSystolic: 170,
    bloodPressureDiastolic: 95,
    heartRate: 92,
    temperature: 37,
    spo2: 97,
    respiratoryRate: 18,
  },
])('N07: F.A.S.T dispatches to STAT P.001 independently of a score: %j', async (vitals) => {
  const { service, visit } = setup();
  const redFlagReason = 'Cờ đỏ F.A.S.T: Nghi ngờ đột quỵ não cấp (giờ vàng)';
  const result = await service.recordIntake(
    visit.id,
    { ...vitals, isRedFlag: true, redFlagReason },
    actor,
  );
  expect(result.vital).not.toHaveProperty('news2Score');
  expect(result.vital.isRedFlag).toBe(true);
  expect(result.vital.redFlagReason).toBe(redFlagReason);
  expect(result.status).toBe(VisitStatus.EMERGENCY_DISPATCHED);
  expect(visit.currentDepartmentId).toBe('emergency');
  expect(visit.isPriority).toBe(true);
  expect(visit.priorityReason).toBe(redFlagReason);
  await expect(
    service.assignClinic(visit.id, { departmentCode: DEPARTMENT_CODES.GERIATRICS }, actor, 'key'),
  ).rejects.toMatchObject({ response: { code: 'VISIT_STATE_CONFLICT' }, status: 409 });
});

it('rejects verify(false) before mutating the visit without a rejection reason', async () => {
  const { service, visit } = setup();
  visit.status = VisitStatus.HALL_WAITING;
  await expect(
    service.verifyVisit(
      visit.id,
      { nationalIdVerified: false },
      { id: 'desk', role: Role.RECEPTIONIST },
    ),
  ).rejects.toThrow('Từ chối');
  expect(visit.status).toBe(VisitStatus.HALL_WAITING);
});
it('requires start triage before completing intake', async () => {
  const { service, visit } = setup();
  visit.triageStartedAt = undefined;
  await expect(service.recordIntake(visit.id, normal, actor)).rejects.toThrow('Bắt đầu sàng lọc');
  expect(visit.intakeCompletedAt).toBeUndefined();
});
it('requires manual assignment reason without a rule match', async () => {
  const { service, visit } = setup();
  await service.recordIntake(visit.id, normal, actor);
  await expect(
    service.assignClinic(visit.id, { departmentCode: 'NO' }, actor, 'key'),
  ).rejects.toThrow('lý do');
  expect(visit.status).toBe(VisitStatus.TRIAGE_PENDING);
});

it('rejects emergency room selection with a business conflict instead of a misleading 404', async () => {
  const { service, visit } = setup();
  await service.recordIntake(visit.id, normal, actor);
  await expect(
    service.assignClinic(
      visit.id,
      { departmentCode: 'P.001', overrideReason: 'Demo' },
      actor,
      'key',
    ),
  ).rejects.toMatchObject({ response: { code: 'ROOM_NOT_ASSIGNABLE' }, status: 409 });
  expect(visit.status).toBe(VisitStatus.TRIAGE_PENDING);
});

it('does not treat a legacy completion timestamp as a complete triage', async () => {
  const { service, visit } = setup();
  visit.intakeCompletedAt = new Date();
  const row = (await service.getTriageQueue())[0];
  expect(row.intakeCompleted).toBe(false);
  expect(row.intakeNeedsCompletion).toBe(true);
  await expect(
    service.assignClinic(
      visit.id,
      { departmentCode: 'NO', overrideReason: 'Demo' },
      actor,
      'legacy',
    ),
  ).rejects.toMatchObject({ response: { code: 'INTAKE_INCOMPLETE' }, status: 409 });
  await service.startTriage(visit.id, actor);
  expect(visit.intakeCompletedAt).toBeNull();
});

it.each([
  'bloodPressureSystolic',
  'bloodPressureDiastolic',
  'heartRate',
  'temperature',
  'spo2',
  'respiratoryRate',
])('blocks assignment when persisted %s is missing', async (field) => {
  const { service, visit } = setup();
  await service.recordIntake(visit.id, normal, actor);
  delete (visit.vital as unknown as Record<string, unknown>)[field];
  expect((await service.getTriageQueue())[0].intakeCompleted).toBe(false);
  await expect(
    service.assignClinic(
      visit.id,
      { departmentCode: 'NO', overrideReason: 'Demo' },
      actor,
      'missing-' + field,
    ),
  ).rejects.toMatchObject({ response: { code: 'INTAKE_INCOMPLETE' }, status: 409 });
  expect(visit.clinicTicketNumber).toBeUndefined();
});

it('blocks assignment when no confirmed symptom declaration was persisted', async () => {
  const { service, visit } = setup();
  await service.recordIntake(visit.id, normal, actor);
  visit.nurseDeclaration = null;
  await expect(
    service.assignClinic(
      visit.id,
      { departmentCode: 'NO', overrideReason: 'Demo' },
      actor,
      'symptoms',
    ),
  ).rejects.toMatchObject({ response: { code: 'INTAKE_INCOMPLETE' } });
});

it('requires a fresh arrival for an old triage visit, then allows the next patient to start', async () => {
  const { service, visit } = setup();
  (service as any).config.downstreamEta = { triageCounters: 1 };
  visit.triageStartedAt = undefined;
  visit.triageArrivedAt = new Date(Date.now() - 7 * 86400000);
  expect((await service.getTriageQueue())[0]).toMatchObject({
    canStartTriage: false,
    triageNeedsArrivalConfirmation: true,
  });
  await service.confirmStageArrival(visit.id, actor, 'triage');
  const refreshed = visit.triageArrivedAt!.getTime();
  expect(refreshed).toBeGreaterThan(Date.now() - 60000);
  await service.confirmStageArrival(visit.id, actor, 'triage');
  expect(visit.triageArrivedAt!.getTime()).toBe(refreshed);
  expect((await service.getTriageQueue())[0]).toMatchObject({
    canStartTriage: true,
    triageNeedsArrivalConfirmation: false,
  });
  await service.startTriage(visit.id, actor);
  expect(visit.triageStartedAt).toBeInstanceOf(Date);
});

it('excludes yesterday even if its arrival was refreshed today and blocks reopening it', async () => {
  const { service, visit } = setup();
  visit.createdAt = new Date(Date.now() - 7 * 86400000);
  visit.triageArrivedAt = new Date();
  expect(await service.getTriageQueue()).toEqual([]);
  await expect(service.startTriage(visit.id, actor)).rejects.toMatchObject({
    response: { code: 'VISIT_DAY_CLOSED' },
  });
  await expect(service.recordIntake(visit.id, normal, actor)).rejects.toMatchObject({
    response: { code: 'VISIT_DAY_CLOSED' },
  });
  await expect(
    service.assignClinic(visit.id, { departmentCode: 'NO', overrideReason: 'Demo' }, actor, 'old'),
  ).rejects.toMatchObject({ response: { code: 'VISIT_DAY_CLOSED' } });
});

it('blocks unreviewed or stale keyword assignment before issuing a ticket; preserves notes on intake', async () => {
  const { service, visit, save } = setup();
  await service.recordIntake(
    visit.id,
    {
      ...normal,
      chiefComplaint: 'Ho nhiều',
      noCurrentSymptoms: false,
      freeTextSymptomsVerified: true,
      patientNote: 'Ho có đòm',
    },
    actor,
  );
  expect(visit.nurseDeclaration).toMatchObject({
    symptomCodes: [],
    freeTextSymptomsVerified: true,
    patientNote: 'Ho có đòm',
  });
  expect((await service.getTriageQueue())[0].intakeCompleted).toBe(true);
  const original = JSON.stringify(visit.nurseDeclaration);
  const snapshot = recommendVisitSymptoms(visit, []);
  const count = save.mock.calls.length;
  await expect(
    service.assignClinic(
      visit.id,
      { departmentCode: 'NO', overrideReason: 'Đối chiếu trực tiếp' },
      actor,
      'review-missing',
    ),
  ).rejects.toThrow(/tích xác nhận/);
  await expect(
    service.assignClinic(
      visit.id,
      {
        departmentCode: 'NO',
        overrideReason: 'Đối chiếu trực tiếp',
        keywordReviewConfirmed: true,
        keywordReviewToken: 'old',
      },
      actor,
      'review-stale',
    ),
  ).rejects.toThrow(/đã thay đổi/);
  expect(save.mock.calls.length).toBe(count);
  expect(visit.status).toBe(VisitStatus.TRIAGE_PENDING);
  await service.assignClinic(
    visit.id,
    {
      departmentCode: 'NO',
      overrideReason: 'Đối chiếu trực tiếp',
      keywordReviewConfirmed: true,
      keywordReviewToken: snapshot.keywordReview.token,
    },
    actor,
    'review-ok',
  );
  expect(visit.status).toBe(VisitStatus.CLINIC_WAITING);
  expect(JSON.stringify(visit.nurseDeclaration)).toBe(original);
});

it.each([
  [{ respiratoryRate: 25, heartRate: 135, temperature: 38.5 }, false],
  [{ spo2: 85 }, true],
  [{ bloodPressureSystolic: 80 }, true],
])(
  'intake uses retained direct red flags, not an aggregate score: %j',
  async (changes, expected) => {
    const { service, visit } = setup();
    const result = await service.recordIntake(visit.id, { ...normal, ...changes }, actor);
    expect(result.vital.isRedFlag).toBe(expected);
    expect(result.vital).not.toHaveProperty('news2Score');
    expect(result.vital).not.toHaveProperty('news2Risk');
    if (expected) expect(result.status).toBe(VisitStatus.EMERGENCY_DISPATCHED);
  },
);

it.each([
  [0, null, 'NO_DESK'],
  [1, 21, undefined],
  [2, 7, undefined],
])('uses only the %i assigned active nurse desks', async (count, minutes, reason) => {
  const { service, visit, visitRepo } = setup();
  const runtime = service as any;
  runtime.config.downstreamEta = { triageCounters: 99, triageMinutes: 7 };
  const now = Date.now();
  const rows = ['005', '007', '003', '008'].map((id, i) => ({
    ...visit,
    id,
    triageStartedAt: null,
    triageArrivedAt: new Date(now - 5000 + i * 1000),
  }));
  runtime.visits.manager.query = async () =>
    Array.from({ length: Number(count) }, (_, i) => ({
      id: 'desk' + i,
      nurse_id: 'n' + i,
      point_id: 'p' + i,
    }));
  visitRepo.find.mockResolvedValue([
    { ...visit, triageDeskShiftId: 'desk0', triageStartedAt: new Date(now) },
    ...rows,
  ] as any);
  const eta = await runtime.getStageEta(rows[2], '2026-10-28');
  expect(eta).toMatchObject({
    waitingAhead: 2,
    reason,
    estimatedStartAt: minutes === null ? null : new Date(now + Number(minutes) * 60000),
  });
});
it('rejects skipping a waiting patient at an assigned desk', async () => {
  const { service, visit, visitRepo } = setup();
  (service as any).config.downstreamEta = { triageMinutes: 7 };
  Object.assign(visit, { triageStartedAt: null, triageArrivedAt: new Date() });
  visitRepo.find.mockResolvedValue([
    visit,
    { ...visit, id: 'first', triageArrivedAt: new Date(Date.now() - 1000) },
  ] as any);
  await expect(service.startTriage(visit.id, actor)).rejects.toMatchObject({ status: 409 });
});
it('serializes two starts on one desk and refuses the second until handoff', async () => {
  const { service, visit, queue, visitRepo } = setup();
  const runtime = service as any;
  runtime.config.downstreamEta = { triageMinutes: 7 };
  const rows = ['a', 'b'].map((id, i) => ({
    ...visit,
    id,
    triageStartedAt: null,
    triageArrivedAt: new Date(Date.now() - 2000 + i * 1000),
  }));
  visitRepo.find.mockResolvedValue(rows as any);
  Object.assign(queue, {
    lockVisit: async (_: unknown, id: string) => rows.find((r) => r.id === id),
  });
  const manager = runtime.visits.manager;
  const query = manager.query;
  let tail = Promise.resolve();
  manager.query = async (sql: string) => {
    if (sql.includes('SELECT id FROM visits')) return rows.filter((row) => row.triageStartedAt);
    return query(sql);
  };
  // Simulate the transaction-scoped Postgres advisory lock, including release on rollback.
  queue.transaction = async (callback: any) => {
    let release = () => {};
    const tx = {
      ...manager,
      query: async (sql: string) => {
        if (sql.includes('triage-ready-queue')) {
          const prev = tail;
          tail = new Promise<void>((resolve) => {
            release = resolve;
          });
          await prev;
        }
        return manager.query(sql);
      },
    };
    try {
      return await callback(tx);
    } finally {
      release();
    }
  };
  const results = await Promise.allSettled(rows.map((row) => service.startTriage(row.id, actor)));
  expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  expect(rows[1].triageStartedAt).toBeNull();
});

it('blocks a second call at a busy reception desk and rejects skipping the first ticket', async () => {
  const { service, queue } = setup();
  const runtime = service as any;
  runtime.config.receptionDeskShiftsEnabled = true;
  runtime.requireDesk = async () => ({
    deskCode: '01',
    shiftDate: '2026-10-28',
    acceptingCalls: true,
  });
  runtime.findNextHallTicket = async () => ({ visitId: 'head' });
  runtime.tickets.findOneBy = async () => ({ visitId: 'busy', verificationStartedAt: new Date() });
  Object.assign(queue, { expireDueTickets: async () => {} });
  const staff = { id: 'staff', role: Role.RECEPTIONIST };
  await expect(service.callHallTicket('later', staff)).rejects.toMatchObject({
    status: 409,
    response: { code: 'VISIT_STATE_CONFLICT' },
  });
  await expect(service.callHallTicket('head', staff)).rejects.toMatchObject({
    status: 409,
    response: { code: 'RECEPTION_DESK_BUSY' },
  });
  await expect(service.callNextHallTicket(staff)).rejects.toMatchObject({
    status: 409,
    response: { code: 'RECEPTION_DESK_BUSY' },
  });
});
