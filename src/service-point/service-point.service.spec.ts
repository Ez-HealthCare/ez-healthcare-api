import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { validateSync } from 'class-validator';
import type { DataSource } from 'typeorm';
import type { AuditService } from '../common/audit.service';
import { Role } from '../user/enums/role.enum';
import { PointInput, NurseShiftInput } from './dto';
import { ServicePointService } from './service-point.service';
import { ServicePointController, NurseDeskController } from './service-point.controller';

const admin = { user: { id: 'admin', role: Role.ADMIN } };
const nurse = { user: { id: 'nurse', role: Role.NURSE } };
const point = {
  id: 'desk',
  kind: 'TRIAGE',
  code: '01',
  name: 'Bàn 01',
  location: 'Tầng 1',
  status: 'ACTIVE',
} as const;
const shift = {
  pointId: point.id,
  nurseId: nurse.user.id,
  shiftDate: '2026-12-21',
  shiftType: 'MORNING',
};
const idle = { visits: 0, tickets: 0 };

// Each result corresponds to one business query. The transaction locks return no rows.
function setup(...results: unknown[][]) {
  const query = jest.fn(async (sql: string) => {
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) return [];
    const rows = results.shift();
    if (!rows) throw new Error('Unexpected query: ' + sql);
    return rows;
  });
  const manager = { query };
  const db = { query, transaction: (run: (m: typeof manager) => unknown) => run(manager) };
  const log = jest.fn();
  const service = new ServicePointService(
    db as unknown as DataSource,
    { log } as unknown as AuditService,
  );
  return {
    api: new ServicePointController(service),
    desk: new NurseDeskController(service),
    query,
    log,
  };
}

describe('Service points and nurse shifts', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-20T11:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each(['00', '1', '11', '99'])('rejects code %s at the DTO boundary', (code) => {
    expect(
      validateSync(Object.assign(new PointInput(), point, { code })).map((e) => e.property),
    ).toEqual(['code']);
  });
  it('checks calendar dates before a shift reaches the service', () => {
    const dto = Object.assign(new NurseShiftInput(), shift, {
      shiftDate: '2026-02-29',
      nurseId: '8d773ef4-29f3-4a7e-b42c-4e8f913a8370',
      pointId: '094abc9e-acbf-4207-8e9f-bbe885730733',
    });
    expect(validateSync(dto).map((e) => e.property)).toEqual(['shiftDate']);
  });
  it('trims fields and audits the new point under the authenticated actor', async () => {
    const { api, query, log } = setup([], [point]);
    await expect(
      api.create({ ...point, name: ' Bàn 01 ', location: ' Tầng 1 ' }, admin),
    ).resolves.toEqual(point);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining('INSERT INTO service_points'), [
      'TRIAGE',
      '01',
      'Bàn 01',
      'Tầng 1',
    ]);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'admin',
        targetEntityId: 'desk',
        action: 'CREATE_SERVICE_POINT',
      }),
      expect.anything(),
    );
  });
  it('preserves previous location in the audit trail on edit', async () => {
    const { api, log } = setup([point], [], [{ ...point, location: 'Tầng 2' }]);
    await api.update(point.id, { ...point, location: 'Tầng 2' }, admin);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          previous: { name: point.name, location: point.location },
          current: { name: point.name, location: 'Tầng 2' },
        }),
      }),
      expect.anything(),
    );
  });
  it.each([{ code: '02' }, { kind: 'RECEPTION' as const }, { location: '  ' }, { name: ' ' }])(
    'refuses invalid edit %j',
    async (patch) => {
      const { api, log } = setup([point]);
      await expect(api.update(point.id, { ...point, ...patch }, admin)).rejects.toMatchObject({
        status: patch.code || patch.kind ? 409 : 400,
      });
      expect(log).not.toHaveBeenCalled();
    },
  );
  it('rejects a duplicate point or edits of an archived point', async () => {
    await expect(setup([point]).api.create(point, admin)).rejects.toThrow(/đã tồn tại/);
    await expect(
      setup([{ ...point, status: 'ARCHIVED' }]).api.update(point.id, point, admin),
    ).rejects.toThrow(/lưu trữ/);
    await expect(setup([]).api.closureCheck('missing')).rejects.toThrow(NotFoundException);
  });
  it.each([
    ['ACTIVE', 'PAUSED', 'PAUSE'],
    ['PAUSED', 'ARCHIVED', 'ARCHIVE'],
    ['ARCHIVED', 'PAUSED', 'RESTORE'],
    ['PAUSED', 'ACTIVE', 'RESUME'],
  ] as const)(
    'applies %s to %s only via its lifecycle transition',
    async (from, status, action) => {
      const requiresCheck = from !== 'ARCHIVED' && status !== 'ACTIVE';
      const { api, query, log } = setup(
        [{ ...point, status: from }],
        ...(requiresCheck ? [[idle], []] : []),
        [{ ...point, status }],
      );
      await expect(
        api.status(point.id, { status, expectedStatus: from }, admin),
      ).resolves.toMatchObject({ status });
      expect(query).toHaveBeenLastCalledWith(expect.stringContaining('UPDATE service_points'), [
        point.id,
        status,
        status === 'ARCHIVED' ? expect.any(Date) : null,
      ]);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ action: action + '_SERVICE_POINT' }),
        expect.anything(),
      );
    },
  );
  it('rejects skipping paused state and stale status changes', async () => {
    await expect(setup([point]).api.status('desk', { status: 'ARCHIVED' }, admin)).rejects.toThrow(
      /tạm dừng/,
    );
    await expect(
      setup([{ ...point, status: 'ARCHIVED' }]).api.status('desk', { status: 'ACTIVE' }, admin),
    ).rejects.toThrow(/Khôi phục/);
    await expect(
      setup([point]).api.status('desk', { expectedStatus: 'ARCHIVED', status: 'PAUSED' }, admin),
    ).rejects.toThrow(/phiên khác/);
  });
  it('checks the current shift, workloads and upcoming assignments again at confirmation', async () => {
    jest.setSystemTime(new Date('2026-12-20T01:00Z'));
    const { api } = setup([point], [{ ...idle, visits: 1 }], [shift]);
    const check = await api.closureCheck(point.id);
    expect(check.canPause).toBe(false);
    expect(check.blockers).toHaveLength(3);
    const { api: reception, log } = setup(
      [{ ...point, kind: 'RECEPTION' }],
      [{ ...idle, tickets: 2 }],
      [],
    );
    await expect(reception.status(point.id, { status: 'PAUSED' }, admin)).rejects.toThrow(
      /2 lượt tiếp đón/,
    );
    expect(log).not.toHaveBeenCalled();
  });
  it('rejects a past shift, inactive desk, unactivated nurse or double booking', async () => {
    await expect(
      setup().api.createShift({ ...shift, shiftDate: '2026-12-20' }, admin),
    ).rejects.toThrow(/kết thúc/);
    await expect(setup([], [nurse.user]).api.createShift(shift, admin)).rejects.toThrow(
      /bàn hoạt động/,
    );
    await expect(
      setup([point], [{ mustChangePassword: true }]).api.createShift(shift, admin),
    ).rejects.toThrow(/mật khẩu/);
    await expect(
      setup([point], [nurse.user], [shift]).api.createShift(shift, admin),
    ).rejects.toThrow(/đã có phân công/);
  });
  it('assigns a free nurse and desk, then cancels only an unused future shift', async () => {
    const saved = { ...shift, id: 's', shift_ends_at: '2026-12-21T04:30Z' };
    const { api, log, query } = setup([point], [nurse.user], [], [saved], [saved], [], []);
    await expect(api.createShift(shift, admin)).resolves.toEqual(saved);
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining('INSERT INTO nurse_desk_shifts'),
      ['desk', 'nurse', shift.shiftDate, 'MORNING'],
    );
    await expect(api.deleteShift('s', admin)).resolves.toEqual({ id: 's' });
    expect(log).toHaveBeenCalledTimes(2);
    await expect(setup([saved], [{ id: 'visit' }]).api.deleteShift('s', admin)).rejects.toThrow(
      ConflictException,
    );
    await expect(
      setup([{ shift_ends_at: '2026-12-20T04:30Z' }], []).api.deleteShift('s', admin),
    ).rejects.toThrow(ConflictException);
  });
  it('changes availability only for the current shift', async () => {
    const { desk, query } = setup([], [], [{ id: 's' }], []);
    await expect(desk.desk(nurse)).resolves.toBeNull();
    await expect(desk.availability({ acceptingCalls: true }, nurse)).rejects.toThrow(
      ConflictException,
    );
    await expect(desk.availability({ acceptingCalls: false }, nurse)).resolves.toEqual({
      acceptingCalls: false,
    });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining('UPDATE nurse_desk_shifts'), [
      's',
      false,
    ]);
  });
});
