import 'reflect-metadata';
import { jest } from '@jest/globals';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../common/audit.service';
import { ApiConfigService } from '../config/api-config.service';
import { User } from '../database/entities/user.entity';
import { Department } from '../department/entities/department.entity';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { NotificationService } from '../notification/notification.service';
import { Role } from '../user/enums/role.enum';
import { ClinicQueueService } from './clinic-queue.service';
import { QueueTicket } from './entities/queue-ticket.entity';
import { Visit } from './entities/visit.entity';
import {
  QueueTicketKind as Kind,
  QueueTicketOperation as Operation,
  QueueTicketStatus as Status,
} from './enums/queue-ticket.enum';
import { VisitStatus } from './enums/visit-status.enum';
import { QueueTicketService } from './queue-ticket.service';

const patient = { id: 'patient', role: Role.PATIENT };
const staff = { id: 'desk', role: Role.RECEPTIONIST };
const identity = { actor: patient, operation: Operation.HALL_ISSUE, fingerprint: 'request' };
const now = new Date('2026-10-15T08:00:00+07:00');

function repository<T extends object>() {
  return {
    findOne: jest.fn<() => Promise<Partial<T> | null>>().mockResolvedValue(null),
    create: (value: Partial<T>) => value,
    save: jest.fn(async (value: Partial<T>) => ({ id: 'new', ...value })),
  };
}

// Keep transaction boundaries observable without relying on a live database.
function setup(downstreamEta = false) {
  const users = repository<User>();
  users.findOne.mockResolvedValue({
    ...patient,
    isActive: true,
    name: 'Test',
    dateOfBirth: new Date('1990-01-01'),
    gender: 'MALE',
    phone: 'test',
    nationalId: 'test',
    allergies: [],
  } as Partial<User>);
  const visitQuery = {
    getCount: jest.fn(async () => 0),
    andWhere: jest.fn().mockReturnThis(),
    setLock: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest.fn<() => Promise<Partial<Visit> | null>>().mockResolvedValue(null),
  };
  const visits = {
    ...repository<Visit>(),
    find: jest.fn<() => Promise<Partial<Visit>[]>>().mockResolvedValue([]),
    createQueryBuilder: () => visitQuery,
  };
  const ticketQuery = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    execute: jest.fn(async () => ({ affected: 2 })),
    getOne: jest.fn<() => Promise<Partial<QueueTicket> | null>>().mockResolvedValue(null),
  };
  const tickets = {
    ...repository<QueueTicket>(),
    find: jest.fn<() => Promise<Partial<QueueTicket>[]>>().mockResolvedValue([]),
    createQueryBuilder: () => ticketQuery,
  };
  const schedules = {
    ...repository<DoctorSchedule>(),
    find: jest
      .fn<() => Promise<Partial<DoctorSchedule>[]>>()
      .mockResolvedValue([{ doctorId: 'doctor' }]),
  };
  const rooms = repository<Department>();
  rooms.findOne.mockResolvedValue({ id: 'room', code: 'P.101', name: 'Clinic' });
  const repos = new Map<unknown, unknown>([
    [
      Department,
      {
        ...rooms,
        createQueryBuilder: () => ({ ...visitQuery, getOne: async () => ({ id: 'room' }) }),
      },
    ],
    [User, users],
    [Visit, visits],
    [QueueTicket, tickets],
    [DoctorSchedule, schedules],
  ]);
  const manager = {
    getRepository: (entity: unknown) => repos.get(entity),
    query: jest.fn(async (sql: string) =>
      sql.includes('queue_counters') ? [{ last_issued: '8' }] : [],
    ),
  };
  type Action = (manager: EntityManager) => Promise<unknown>;
  const transaction = jest.fn(async (first: Action | string, second?: Action) => {
    const work = typeof first === 'function' ? first : second;
    if (!work) throw new Error('Missing transaction callback');
    return work(manager as unknown as EntityManager);
  });
  const config = {
    downstreamEta: downstreamEta ? { triageCounters: 2, triageMinutes: 7 } : undefined,
    queueIssuanceWindows: [{ start: '07:00', end: '17:00' }],
  } as ApiConfigService;
  const notifications = { create: jest.fn() };
  const audit = { log: jest.fn() };
  const queue = new QueueTicketService(
    tickets as unknown as Repository<QueueTicket>,
    { transaction } as unknown as DataSource,
    config,
    notifications as unknown as NotificationService,
    audit as unknown as AuditService,
  );
  const clinic = new ClinicQueueService(
    { ...schedules, manager } as unknown as Repository<DoctorSchedule>,
    queue,
    config,
    notifications as unknown as NotificationService,
    audit as unknown as AuditService,
  );
  return {
    queue,
    clinic,
    users,
    visits,
    tickets,
    schedules,
    manager,
    rooms,
    visitQuery,
    ticketQuery,
    notifications,
    audit,
    transaction,
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now, doNotFake: ['setTimeout', 'setImmediate', 'nextTick'] });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('Queue ticket requests', () => {
  it('trims valid keys and enforces the header length after trimming', () => {
    const { queue } = setup();
    for (const key of [undefined, '   ', 'x'.repeat(101)])
      expect(() => queue.requireIdempotencyKey(key)).toThrow('Idempotency-Key');
    const key = 'x'.repeat(100);
    expect(queue.requireIdempotencyKey(' ' + key + ' ')).toBe(key);
  });
  it('uses hospital time and stops issuing at the end of the window', () => {
    const { queue } = setup();
    expect(queue.requireIssuanceWindow(new Date('2026-10-15T00:00:00Z')).businessDate).toBe(
      '2026-10-15',
    );
    expect(() => queue.requireIssuanceWindow(new Date('2026-10-15T10:00:00Z'))).toThrow(
      'outside configured clinic hours',
    );
  });
  it('coalesces concurrent duplicates, rejects a conflicting request and releases the key', async () => {
    const { queue, transaction } = setup();
    const action = jest.fn(async () => 'first');
    const first = queue.runIdempotent('k', identity, action);
    const duplicate = queue.runIdempotent('k', identity, action);
    await expect(
      queue.runIdempotent('k', { ...identity, actor: staff }, action),
    ).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    await expect(Promise.all([first, duplicate])).resolves.toEqual(['first', 'first']);
    expect(action).toHaveBeenCalledTimes(1);
    await queue.runIdempotent('k', identity, action);
    expect(transaction).toHaveBeenCalledTimes(2);
  });
  it('recovers the persisted ticket after a unique constraint race without issuing twice', async () => {
    const { queue, tickets, transaction } = setup();
    transaction.mockRejectedValueOnce({ driverError: { code: '23505' } });
    tickets.findOne.mockResolvedValue({
      issuedById: patient.id,
      operation: identity.operation,
      requestFingerprint: identity.fingerprint,
      visit: { id: 'v' } as Visit,
      displayNumber: 'A-001',
    });
    const action = jest.fn(async () => null);
    await expect(queue.runIdempotent('k', identity, action)).resolves.toMatchObject({
      visitId: 'v',
      ticket: { number: 'A-001' },
    });
    expect(action).not.toHaveBeenCalled();
    await expect(queue.replay('k', { ...identity, fingerprint: 'other' })).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_CONFLICT' },
    });
  });
  it('retries a serialization failure but propagates unrelated errors', async () => {
    const { queue, transaction } = setup();
    transaction.mockRejectedValueOnce({ code: '40001' });
    await expect(queue.runIdempotent('k', identity, async () => 7)).resolves.toBe(7);
    expect(transaction).toHaveBeenCalledTimes(2);
    const error = new Error('connection lost');
    transaction.mockRejectedValueOnce(error);
    await expect(queue.runIdempotent('k', identity, async () => 8)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(3);
  });
  it('limits serializable transaction retries to three attempts', async () => {
    const { queue, transaction } = setup();
    const error = { code: '40P01' };
    transaction.mockRejectedValue(error);
    await expect(queue.transaction(async () => 1)).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(transaction).toHaveBeenCalledWith('SERIALIZABLE', expect.any(Function));
  });
  it('rejects the wrong actor before starting a transaction', async () => {
    const { queue, transaction } = setup();
    await expect(queue.createHallTicket({}, staff, 'k')).rejects.toMatchObject({ status: 403 });
    await expect(queue.createWalkInTicket({ patientId: 'p' }, patient, 'k')).rejects.toMatchObject({
      status: 403,
    });
    await expect(queue.reissueTicket('v', { kind: Kind.HALL }, patient, 'k')).rejects.toMatchObject(
      { status: 403 },
    );
    expect(transaction).not.toHaveBeenCalled();
  });
  it('issues a self-service number and records a single notification and audit event', async () => {
    const { queue, visits, tickets, notifications, audit, manager } = setup();
    const result = await queue.createHallTicket({}, patient, ' key ');
    expect(result).toMatchObject({
      hallTicketNumber: 'A-008',
      status: VisitStatus.HALL_WAITING,
      ticket: { status: Status.ACTIVE, number: 'A-008' },
    });
    expect(visits.save).toHaveBeenCalledWith(
      expect.objectContaining({ patientId: patient.id, isPriority: false }),
    );
    expect(tickets.save).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'key',
        kind: Kind.HALL,
        operation: Operation.HALL_ISSUE,
      }),
    );
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CREATE_HALL_TICKET', actorId: patient.id }),
      manager,
    );
  });
  it('rejects missing profiles and incomplete intake before persisting a visit', async () => {
    const { queue, users, visits } = setup();
    users.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(patient);
    await expect(queue.createHallTicket({}, patient, 'one')).rejects.toMatchObject({ status: 404 });
    await expect(queue.createHallTicket({}, patient, 'two')).rejects.toMatchObject({
      response: { code: 'INTAKE_INCOMPLETE' },
    });
    expect(visits.save).not.toHaveBeenCalled();
  });
  it('keeps the walk-in patient distinct from the issuing receptionist', async () => {
    const { queue, visits, tickets, notifications, manager } = setup();
    await queue.createWalkInTicket({ patientId: patient.id }, staff, 'walk');
    expect(visits.save).toHaveBeenCalledWith(
      expect.objectContaining({ patientId: patient.id, receptionistId: staff.id }),
    );
    expect(tickets.save).toHaveBeenCalledWith(
      expect.objectContaining({ operation: Operation.HALL_WALK_IN, issuedById: staff.id }),
    );
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: patient.id }),
      manager,
    );
  });
  it('prevents duplicate active visits on both issuance paths', async () => {
    const { queue, ticketQuery, tickets } = setup();
    ticketQuery.getOne.mockResolvedValue({ id: 'existing' });
    const error = { response: { code: 'VISIT_STATE_CONFLICT' } };
    await expect(queue.createHallTicket({}, patient, 'a')).rejects.toMatchObject(error);
    await expect(
      queue.createWalkInTicket({ patientId: patient.id }, staff, 'b'),
    ).rejects.toMatchObject(error);
    expect(tickets.save).not.toHaveBeenCalled();
  });
  it('associates a reception request with its original patient and complaint', async () => {
    const { queue, manager, visits } = setup();
    const result = await queue.issueReceptionHallTicket(manager as unknown as EntityManager, {
      patientId: patient.id,
      actor: staff,
      idempotencyKey: 'k',
      operation: Operation.HALL_RECEPTION_REQUEST,
      requestFingerprint: 'request',
      businessDate: '2026-10-15',
      expiresAt: new Date('2026-10-15T10:00:00Z'),
      chiefComplaint: 'example',
    });
    expect(result.ticket).toMatchObject({
      visitId: result.visit.id,
      displayNumber: 'A-008',
      issuedById: staff.id,
    });
    expect(visits.save).toHaveBeenCalledWith(
      expect.objectContaining({ chiefComplaint: 'example', patientId: patient.id }),
    );
  });
});

describe('Ticket replacement', () => {
  const dto = { kind: Kind.HALL, reason: 'lost ticket' };
  const previous = { id: 'old', status: Status.EXPIRED, displayNumber: 'A-007' };
  function waiting() {
    const ctx = setup();
    ctx.visitQuery.getOne.mockResolvedValue({
      id: 'v',
      patientId: patient.id,
      status: VisitStatus.HALL_WAITING,
    });
    ctx.tickets.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...previous })
      .mockResolvedValueOnce(null);
    return ctx;
  }
  it('links the replacement to the superseded number and records both numbers', async () => {
    const { queue, tickets, audit, manager } = waiting();
    tickets.findOne.mockResolvedValueOnce({ ...previous });
    const response = await queue.reissueTicket('v', dto, staff, 'key');
    expect(response.hallTicketNumber).toBe('A-008');
    expect(tickets.save).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'old', status: Status.SUPERSEDED }),
    );
    expect(tickets.save).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        reissueOfId: 'old',
        status: Status.ACTIVE,
        reissueReason: dto.reason,
      }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'REISSUE_TICKET',
        metadata: { oldNumber: 'A-007', newNumber: 'A-008', reason: dto.reason },
      }),
      manager,
    );
  });
  it('rejects a changed ticket after locking the visit', async () => {
    const { queue, tickets } = waiting();
    tickets.findOne.mockResolvedValueOnce({ ...previous, id: 'already-replaced' });
    await expect(queue.reissueTicket('v', dto, staff, 'key')).rejects.toMatchObject({
      response: { code: 'VISIT_STATE_CONFLICT' },
    });
    expect(tickets.save).not.toHaveBeenCalled();
  });
  it('requires a reason and does not replace an active hall ticket', async () => {
    const { queue, tickets } = waiting();
    tickets.findOne.mockResolvedValueOnce({ ...previous });
    await expect(
      queue.reissueTicket('v', { ...dto, reason: '  ' }, staff, 'key'),
    ).rejects.toMatchObject({ status: 400 });
    tickets.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(previous)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...previous, status: Status.ACTIVE });
    await expect(queue.reissueTicket('v', dto, staff, 'key2')).rejects.toMatchObject({
      response: { code: 'VISIT_STATE_CONFLICT' },
    });
    expect(tickets.save).not.toHaveBeenCalled();
  });
  it('returns a paused clinic visit to its existing room queue', async () => {
    const { queue, visitQuery, tickets } = waiting();
    visitQuery.getOne.mockResolvedValue({
      id: 'v',
      patientId: patient.id,
      status: VisitStatus.TEMPORARILY_ABSENT,
    });
    tickets.findOne.mockResolvedValueOnce({
      ...previous,
      status: Status.PAUSED,
      scopeKey: 'P.101',
    });
    const result = await queue.reissueTicket(
      'v',
      { ...dto, kind: Kind.CLINIC },
      { id: 'n', role: Role.NURSE },
      'clinic',
    );
    expect(result).toMatchObject({
      clinicTicketNumber: 'CL-101-08',
      status: VisitStatus.CLINIC_WAITING,
    });
  });
});

describe('Clinic handover', () => {
  const called = {
    id: 'v',
    currentDepartmentId: 'room',
    currentDoctorId: 'doctor',
    status: VisitStatus.CLINIC_CALLED,
  };
  it('completes the called ticket and preserves the original arrival timestamp', async () => {
    const { clinic, visitQuery, tickets, visits, audit, manager } = setup();
    const arrival = new Date(now.getTime() - 60000);
    visitQuery.getOne.mockResolvedValue({ ...called, clinicArrivedAt: arrival });
    tickets.findOne.mockResolvedValue({ id: 'ticket', status: Status.CALLED });
    await expect(clinic.startExamination('v', 'doctor')).resolves.toMatchObject({
      status: VisitStatus.IN_EXAMINATION,
    });
    expect(tickets.save).toHaveBeenCalledWith({ id: 'ticket', status: Status.COMPLETED });
    expect(visits.save).toHaveBeenCalledWith(
      expect.objectContaining({ clinicStartedAt: now, clinicArrivedAt: arrival }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'START_EXAMINATION' }),
      manager,
    );
  });
  it('blocks an occupied room and overlapping doctor shifts', async () => {
    const { clinic, visitQuery, schedules, visits } = setup();
    visitQuery.getOne.mockResolvedValue({ ...called });
    visitQuery.getCount.mockResolvedValueOnce(1);
    await expect(clinic.startExamination('v', 'doctor')).rejects.toMatchObject({
      response: { code: 'ROOM_BUSY' },
    });
    schedules.find.mockResolvedValueOnce([{ doctorId: 'doctor' }, { doctorId: 'other' }]);
    await expect(clinic.startExamination('v', 'doctor')).rejects.toMatchObject({
      response: { code: 'ROOM_SCHEDULE_CONFLICT' },
    });
    expect(visits.save).not.toHaveBeenCalled();
  });
  it('rejects a missing visit, an uncalled patient and a doctor outside the assigned shift', async () => {
    const { clinic, visitQuery, visits } = setup();
    await expect(clinic.startExamination('v', 'doctor')).rejects.toMatchObject({ status: 404 });
    visitQuery.getOne
      .mockResolvedValueOnce({ ...called, status: VisitStatus.CLINIC_WAITING })
      .mockResolvedValueOnce({ ...called });
    await expect(clinic.startExamination('v', 'doctor')).rejects.toMatchObject({
      response: { code: 'VISIT_STATE_CONFLICT' },
    });
    await expect(clinic.startExamination('v', 'other')).rejects.toMatchObject({
      response: { code: 'ROOM_ACCESS_DENIED' },
    });
    expect(visits.save).not.toHaveBeenCalled();
  });
  it('reports a return once and alerts the scheduled doctor', async () => {
    const { clinic, visitQuery, tickets, schedules, visits, notifications, manager } = setup();
    visitQuery.getOne.mockResolvedValue({
      ...called,
      status: VisitStatus.TEMPORARILY_ABSENT,
      patientId: patient.id,
    });
    tickets.findOne.mockResolvedValue({ status: Status.PAUSED });
    schedules.findOne.mockResolvedValue({ doctorId: 'on-duty' });
    for (let i = 0; i < 2; i++) {
      await expect(clinic.reportPatientReturn('v', patient.id)).resolves.toMatchObject({
        returnReportedAt: now,
      });
    }
    expect(visits.save).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'PATIENT_RETURN_REPORTED', userId: 'on-duty' }),
      manager,
    );
  });
  it('requires the original patient, an absent visit and a paused ticket', async () => {
    const { clinic, visitQuery, visits } = setup();
    visitQuery.getOne
      .mockResolvedValueOnce({ ...called, patientId: 'other' })
      .mockResolvedValueOnce({ ...called, patientId: patient.id })
      .mockResolvedValueOnce({
        ...called,
        patientId: patient.id,
        status: VisitStatus.TEMPORARILY_ABSENT,
      });
    for (const code of ['ROOM_ACCESS_DENIED', 'VISIT_STATE_CONFLICT', 'TICKET_EXPIRED']) {
      await expect(clinic.reportPatientReturn('v', patient.id)).rejects.toMatchObject({
        response: { code },
      });
    }
    expect(visits.save).not.toHaveBeenCalled();
  });
});

describe('Clinic queue and patient calls', () => {
  const doctor = { id: 'doctor', role: Role.DOCTOR };
  const currentDepartment = { id: 'room', code: 'P.101', name: 'Clinic' } as Department;
  const waiting = {
    id: 'v',
    patientId: patient.id,
    currentDepartmentId: 'room',
    status: VisitStatus.CLINIC_WAITING,
    clinicArrivedAt: now,
  };
  const active = {
    id: 'ticket',
    visitId: 'v',
    scopeKey: 'P.101',
    status: Status.ACTIVE,
    callAttempts: 0,
    queuedAt: now,
  };
  const held = {
    ...waiting,
    currentDepartment,
    currentDoctorId: doctor.id,
    createdAt: now,
    status: VisitStatus.IN_EXAMINATION,
  };

  it('lists scheduled rooms once and retains only same-day unfinished work after a shift', async () => {
    const { clinic, visits, schedules } = setup();
    schedules.find.mockResolvedValueOnce([
      { doctorId: doctor.id, departmentId: 'room', department: currentDepartment },
    ]);
    visits.find.mockResolvedValue([
      held,
      { ...held, currentDepartment: { ...currentDepartment, code: 'P.102' } as Department },
      {
        ...held,
        createdAt: new Date('2026-10-14T02:00:00Z'),
        currentDepartment: { ...currentDepartment, code: 'P.103' } as Department,
      },
    ]);
    const rooms = await clinic.getDoctorRooms(doctor.id);
    expect(rooms).toEqual([
      expect.objectContaining({ code: 'P.101', acceptingNewPatients: true }),
      expect.objectContaining({ code: 'P.102', acceptingNewPatients: false, shiftType: null }),
    ]);
  });

  it('sorts consultations, priority and FIFO visits before absent patients and hides closed visits', async () => {
    const { clinic, visits, tickets } = setup();
    const row = (id: string, status: VisitStatus, priority = false, delay = 0) => ({
      ...active,
      visitId: id,
      queuedAt: new Date(now.getTime() + delay),
      visit: { ...waiting, id, status, isPriority: priority } as Visit,
    });
    tickets.find
      .mockResolvedValueOnce([
        row('absent', VisitStatus.TEMPORARILY_ABSENT),
        row('closed', VisitStatus.COMPLETED),
        row('first', VisitStatus.CLINIC_WAITING),
        row('second', VisitStatus.CLINIC_WAITING, false, 1000),
        row('priority', VisitStatus.CLINIC_WAITING, true, 2000),
      ])
      .mockResolvedValueOnce([{ ...active, callAttempts: 2 }]);
    visits.find.mockResolvedValue([held]);
    const result = await clinic.getQueue('P.101', doctor);
    expect(result.queue.map((x) => x.visitId)).toEqual([
      'v',
      'priority',
      'first',
      'second',
      'absent',
    ]);
    expect(result.queueLength).toBe(5);
    expect(result.queue[0].callAttempts).toBe(2);
  });

  it('keeps a doctor with an unfinished visit from taking new patients outside the shift', async () => {
    const { clinic, visits, tickets, schedules } = setup();
    schedules.find.mockResolvedValue([]);
    visits.find.mockResolvedValue([held]);
    const result = await clinic.getQueue('P.101', doctor);
    expect(result.acceptingNewPatients).toBe(false);
    expect(result.queue.map((x) => x.visitId)).toEqual(['v']);
    expect(tickets.find).toHaveBeenCalledTimes(1);
    visits.find.mockResolvedValue([]);
    await expect(clinic.getQueue('P.101', doctor)).rejects.toMatchObject({
      response: { code: 'ROOM_ACCESS_DENIED' },
    });
  });

  it('does not load tickets for a missing department', async () => {
    const { clinic, rooms, tickets } = setup();
    rooms.findOne.mockResolvedValue(null);
    await expect(clinic.getQueue('missing', doctor)).rejects.toMatchObject({ status: 404 });
    expect(tickets.find).not.toHaveBeenCalled();
  });

  it('calls an arrived patient and pauses the ticket on the third unanswered call', async () => {
    const { clinic, visitQuery, tickets, notifications, manager } = setup(true);
    const visit = { ...waiting } as Visit;
    const ticket = { ...active };
    visitQuery.getOne.mockResolvedValue(visit);
    tickets.findOne.mockResolvedValue(ticket);
    tickets.find.mockResolvedValue([{ ...ticket, visit }]);
    for (const status of [
      VisitStatus.CLINIC_CALLED,
      VisitStatus.CLINIC_CALLED,
      VisitStatus.TEMPORARILY_ABSENT,
    ]) {
      await expect(clinic.callPatient('v', doctor.id)).resolves.toMatchObject({ status });
    }
    expect(ticket).toMatchObject({ status: Status.PAUSED, callAttempts: 3 });
    expect(notifications.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'TEMPORARILY_ABSENT', userId: patient.id }),
      manager,
    );
  });

  it('prevents skipping a patient who arrived earlier and rejects calls to a busy room', async () => {
    const { clinic, visitQuery, tickets, notifications } = setup(true);
    visitQuery.getOne.mockResolvedValue({ ...waiting });
    tickets.findOne.mockResolvedValue({ ...active });
    const earlier = {
      ...waiting,
      id: 'first',
      clinicArrivedAt: new Date(now.getTime() - 60000),
    } as Visit;
    tickets.find
      .mockResolvedValueOnce([
        { ...active, visit: { ...waiting } as Visit },
        { ...active, visitId: 'first', visit: earlier },
      ])
      .mockResolvedValueOnce([
        {
          ...active,
          visitId: 'first',
          visit: { ...earlier, status: VisitStatus.CLINIC_CALLED } as Visit,
        },
      ]);
    for (const code of ['VISIT_STATE_CONFLICT', 'ROOM_BUSY']) {
      await expect(clinic.callPatient('v', doctor.id)).rejects.toMatchObject({
        response: { code },
      });
    }
    expect(tickets.save).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('rejects a closed visit, missing ticket and recall by another doctor', async () => {
    const { clinic, visitQuery, tickets } = setup();
    visitQuery.getOne
      .mockResolvedValueOnce({ ...waiting, status: VisitStatus.COMPLETED })
      .mockResolvedValueOnce({ ...waiting })
      .mockResolvedValueOnce({
        ...waiting,
        status: VisitStatus.CLINIC_CALLED,
        currentDoctorId: 'other',
      });
    tickets.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...active });
    for (const code of ['VISIT_STATE_CONFLICT', 'TICKET_EXPIRED', 'ROOM_ACCESS_DENIED']) {
      await expect(clinic.callPatient('v', doctor.id)).rejects.toMatchObject({
        response: { code },
      });
    }
    expect(tickets.save).not.toHaveBeenCalled();
  });
});
