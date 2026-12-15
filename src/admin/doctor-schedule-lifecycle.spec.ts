import 'reflect-metadata';
import { beforeEach, afterEach, it, expect, jest } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Repository } from 'typeorm';
import { CreateScheduleDto } from './dto/create-schedule.dto';
import { deleteDoctorSchedule } from './doctor-schedule-lifecycle';
import { DoctorSchedule } from '../department/entities/doctor-schedule.entity';
import { AuditService } from '../common/audit.service';
import { Role } from '../user/enums/role.enum';

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-04T02:00:00Z'));
});
afterEach(() => jest.useRealTimers());
it.each(['2026-02-30', '2026-13-01', '04/12/2026', '2026-12-04T00:00:00Z', '2026-2-4', ''])(
  'rejects invalid/non-business-date string %s',
  async (shiftDate) => {
    const errors = await validate(
      plainToInstance(CreateScheduleDto, {
        doctorId: '00000000-0000-4000-8000-000000000001',
        departmentCode: 'P.105',
        shiftDate,
        shiftType: 'MORNING',
      }),
    );
    expect(errors.some((e) => e.property === 'shiftDate')).toBe(true);
  },
);
it('accepts leap dates and omitted limits; rejects null/zero/fractional limits', async () => {
  const base = {
    doctorId: '00000000-0000-4000-8000-000000000001',
    departmentCode: ' P.105 ',
    shiftDate: '2028-02-29',
    shiftType: 'MORNING',
  };
  const dto = plainToInstance(CreateScheduleDto, base);
  expect(await validate(dto)).toEqual([]);
  expect(dto.departmentCode).toBe('P.105');
  for (const value of [null, 0, -1, 1.5])
    for (const key of ['maxQuota', 'slotDurationMin'])
      expect(
        (await validate(plainToInstance(CreateScheduleDto, { ...base, [key]: value }))).some(
          (e) => e.property === key,
        ),
      ).toBe(true);
});
function setup(admissions = 0, work = 0, shiftDate = '2026-12-04') {
  const schedule = {
    id: 'schedule',
    departmentId: 'room',
    doctorId: 'doctor',
    shiftDate,
    shiftType: 'MORNING',
  };
  const schedules = {
    findOne: jest.fn(async () => schedule),
    delete: jest.fn(async () => ({ affected: 1 })),
  };
  const rooms = { findOne: jest.fn(async () => ({ id: 'room', code: 'P.105' })) };
  const query = jest.fn(async (sql: string) => [
    { count: sql.includes('FROM visits') ? work : admissions, already_admitted: false },
  ]);
  const manager = {
    getRepository: (entity: unknown) => (entity === DoctorSchedule ? schedules : rooms),
    query,
  };
  const repository = {
    manager: { transaction: async (callback: (m: unknown) => unknown) => callback(manager) },
  } as unknown as Repository<DoctorSchedule>;
  const log = jest.fn(async () => undefined);
  const audit = { log } as unknown as AuditService;
  const run = () =>
    deleteDoctorSchedule(repository, audit, 'schedule', { id: 'admin', role: Role.ADMIN });
  return { run, schedules, rooms, query, log, manager };
}
it('blocks cancellation of a shift with admissions and never writes success audit', async () => {
  const s = setup(1);
  await expect(s.run()).rejects.toThrow('đã tiếp nhận');
  expect(s.schedules.delete).not.toHaveBeenCalled();
  expect(s.log).not.toHaveBeenCalled();
  expect(s.rooms.findOne).toHaveBeenCalledWith(
    expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
  );
  expect(s.schedules.findOne).toHaveBeenLastCalledWith(
    expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
  );
});
it('blocks patients carried over from earlier shift/CLS even when current admissions are zero', async () => {
  const s = setup(0, 1);
  await expect(s.run()).rejects.toThrow('còn bệnh nhân');
  expect(s.schedules.delete).not.toHaveBeenCalled();
});
it('allows empty ongoing and future shifts, auditing in the same transaction', async () => {
  for (const date of ['2026-12-04', '2026-12-05']) {
    const s = setup(0, 0, date);
    await s.run();
    expect(s.schedules.delete).toHaveBeenCalledWith('schedule');
    expect(s.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELETE_SCHEDULE' }),
      s.manager,
    );
  }
});
it('blocks past shifts before deletion', async () => {
  const s = setup(0, 0, '2026-12-03');
  await expect(s.run()).rejects.toThrow('đã kết thúc');
  expect(s.schedules.delete).not.toHaveBeenCalled();
});
