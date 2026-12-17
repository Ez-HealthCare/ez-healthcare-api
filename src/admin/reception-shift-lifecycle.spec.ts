import 'reflect-metadata';
import { StaffProfile, Specialty } from '../database/entities/profile.entity';
import { it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource, Repository } from 'typeorm';
import { CreateReceptionShiftDto } from './dto/create-reception-shift.dto';
import { ReceptionShiftQueryDto } from './dto/reception-shift-query.dto';
import { createReceptionDeskShift, deleteReceptionDeskShift } from './reception-shift-lifecycle';
import { ReceptionDeskShift } from '../visit/entities/reception-desk-shift.entity';
import { User } from '../database/entities/user.entity';
import { AuditService } from '../common/audit.service';
import { Role } from '../user/enums/role.enum';

const base = {
  shiftDate: '2026-12-04',
  shiftType: 'MORNING',
  deskCode: '01',
  receptionistId: '00000000-0000-4000-8000-000000000001',
};
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-04T02:00:00Z'));
});
afterEach(() => jest.useRealTimers());
it.each([
  ['1', '01'],
  [' 9 ', '09'],
  ['01', '01'],
  ['10', '10'],
])('normalizes desk %s to %s', async (input, expected) => {
  const dto = plainToInstance(CreateReceptionShiftDto, { ...base, deskCode: input });
  expect(await validate(dto)).toEqual([]);
  expect(dto.deskCode).toBe(expected);
});
it.each(['00', '0', '11', '99', '100', 'A1', '-1', '', 1, null])(
  'rejects invalid desk %s',
  async (deskCode) => {
    expect(
      (await validate(plainToInstance(CreateReceptionShiftDto, { ...base, deskCode }))).some(
        (e) => e.property === 'deskCode',
      ),
    ).toBe(true);
  },
);
it.each(['2026-02-30', '2026-13-01', '2026-12-04T00:00:00Z', '04/12/2026', '2026-2-4'])(
  'rejects invalid shiftDate %s in body and query',
  async (shiftDate) => {
    expect(
      (await validate(plainToInstance(CreateReceptionShiftDto, { ...base, shiftDate }))).some(
        (e) => e.property === 'shiftDate',
      ),
    ).toBe(true);
    expect(
      (await validate(plainToInstance(ReceptionShiftQueryDto, { shiftDate }))).length,
    ).toBeGreaterThan(0);
  },
);
it('accepts a leap day, rejects null acceptingCalls, and does not accept the old body field instead of shiftDate', async () => {
  expect(
    await validate(plainToInstance(CreateReceptionShiftDto, { ...base, shiftDate: '2028-02-29' })),
  ).toEqual([]);
  expect(
    (
      await validate(plainToInstance(CreateReceptionShiftDto, { ...base, acceptingCalls: null }))
    ).some((e) => e.property === 'acceptingCalls'),
  ).toBe(true);
  expect(
    (
      await validate(
        plainToInstance(CreateReceptionShiftDto, {
          ...base,
          shiftDate: undefined,
          businessDate: '2026-12-04',
        }),
      )
    ).some((e) => e.property === 'shiftDate'),
  ).toBe(true);
});
it('maps shiftDate to shift_date and generated absolute timestamptz fields', async () => {
  const ds = new DataSource({
    type: 'postgres',
    database: 'metadata_only',
    entities: [ReceptionDeskShift, User, StaffProfile, Specialty],
    synchronize: false,
  });
  await (ds as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
  const metadata = ds.getMetadata(ReceptionDeskShift);
  expect(metadata.columns.find((c) => c.propertyName === 'shiftDate')?.databaseName).toBe(
    'shift_date',
  );
  for (const key of ['shiftStartsAt', 'shiftEndsAt']) {
    const column = metadata.columns.find((c) => c.propertyName === key);
    expect(column?.type).toBe('timestamptz');
    expect(column?.generatedType).toBe('STORED');
    expect(column?.asExpression).toContain('Asia/Ho_Chi_Minh');
  }
  expect(metadata.indices.filter((i) => i.isUnique)).toHaveLength(2);
  expect(
    metadata.foreignKeys.find(
      (f) => f.referencedTablePath === 'staff' && f.columnNames.includes('receptionist_id'),
    )?.referencedColumnNames,
  ).toEqual(['user_id']);
});
function setup(count = 0, shiftDate = '2026-12-04') {
  const shift = {
    id: 'shift',
    shiftDate,
    shiftType: 'MORNING',
    deskCode: '01',
    receptionistId: 'staff',
  };
  const shifts = {
    findOne: jest.fn(async () => shift),
    delete: jest.fn(async () => ({ affected: 1 })),
  };
  const manager = { query: jest.fn(async () => [{ count }]), getRepository: () => shifts };
  const repo = {
    manager: { transaction: async (fn: (m: unknown) => unknown) => fn(manager) },
  } as unknown as Repository<ReceptionDeskShift>;
  const log = jest.fn(async () => undefined);
  const audit = { log } as unknown as AuditService;
  return {
    shifts,
    manager,
    log,
    run: () => deleteReceptionDeskShift(repo, audit, 'shift', { id: 'admin', role: Role.ADMIN }),
  };
}
it('preserves assignments with any historical ticket reference', async () => {
  const s = setup(1);
  await expect(s.run()).rejects.toThrow('đã gọi hoặc xử lý');
  expect(s.shifts.delete).not.toHaveBeenCalled();
  expect(s.log).not.toHaveBeenCalled();
  expect(s.manager.query).toHaveBeenNthCalledWith(
    1,
    "SELECT pg_advisory_xact_lock(hashtext('reception-desk-queue'))",
  );
});
it('rejects past shifts; permits empty ongoing/future shifts with transaction audit', async () => {
  const old = setup(0, '2026-12-03');
  await expect(old.run()).rejects.toThrow('đã kết thúc');
  for (const date of ['2026-12-04', '2026-12-05']) {
    const s = setup(0, date);
    await s.run();
    expect(s.shifts.delete).toHaveBeenCalledWith('shift');
    expect(s.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELETE_RECEPTION_SHIFT' }),
      s.manager,
    );
  }
});
it('does not create a shift for an inactive/missing staff account', async () => {
  const query = jest.fn(async () => []);
  const findOne = jest.fn(async () => null);
  const manager = { query, getRepository: () => ({ findOne }) };
  const repo = {
    manager: { transaction: async (fn: (m: unknown) => unknown) => fn(manager) },
  } as unknown as Repository<ReceptionDeskShift>;
  await expect(
    createReceptionDeskShift(
      repo,
      { log: jest.fn() } as unknown as AuditService,
      plainToInstance(CreateReceptionShiftDto, base),
      { id: 'admin', role: Role.ADMIN },
    ),
  ).rejects.toThrow('đã bị khóa');
  expect(findOne).toHaveBeenCalledWith({
    where: { id: base.receptionistId, role: Role.RECEPTIONIST, isActive: true },
  });
});
