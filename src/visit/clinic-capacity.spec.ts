import 'reflect-metadata';
import { describe, it, expect, jest } from '@jest/globals';
import { EntityManager } from 'typeorm';
import { Department } from '../department/entities/department.entity';
import { RoomType } from '../department/enums/room-type.enum';
import { assertClinicCapacity } from './clinic-capacity';

function setup(quota = 2, count = 0, already = false) {
  const findOne = jest.fn(async () => ({ maxQuota: quota }));
  const query = jest.fn(async () => [{ count, already_admitted: already }]);
  const manager = { getRepository: () => ({ findOne }), query } as unknown as EntityManager;
  const room = {
    id: 'room',
    code: 'P.105',
    isActive: true,
    roomType: RoomType.CONSULTATION,
    maxQuotaPerSlot: 100,
  } as Department;
  const run = (time = '2026-12-04T02:00:00Z') =>
    assertClinicCapacity(manager, room, '2026-12-04', 'visit', new Date(time));
  return { run, findOne, query, room };
}
describe('clinic capacity per room/date/shift', () => {
  it('uses schedule quota even when room default is higher', async () => {
    await expect(setup(2, 2).run()).rejects.toThrow('đã đủ 2 lượt');
    await expect(setup(2, 1).run()).resolves.toMatchObject({ maxQuota: 2, usedQuota: 1 });
  });
  it('does not charge an existing admission twice', async () => {
    await expect(setup(2, 2, true).run()).resolves.toMatchObject({ usedQuota: 2 });
  });
  it.each([
    ['2026-12-04T00:00:00Z', 'MORNING', '2026-12-04T00:00:00.000Z', '2026-12-04T04:30:00.000Z'],
    ['2026-12-04T06:00:00Z', 'AFTERNOON', '2026-12-04T06:00:00.000Z', '2026-12-04T10:00:00.000Z'],
  ])('isolates the %s admission window', async (now, shift, start, end) => {
    const { run, query, findOne } = setup();
    await run(now);
    expect(findOne.mock.calls[0][0]).toMatchObject({ where: { shiftType: shift } });
    const [sql, args] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect((args[2] as Date).toISOString()).toBe(start);
    expect((args[3] as Date).toISOString()).toBe(end);
    expect(args[4]).toEqual(['CLINIC_ASSIGN', 'CLINIC_TRANSFER']);
    expect(sql).toContain('COUNT(DISTINCT visit_id)');
    expect(sql).toContain('created_at >=');
    expect(sql).not.toContain('status');
    expect(sql).not.toContain('queued_at');
  });
  it.each(['2026-12-04T04:30:00Z', '2026-12-04T10:00:00Z', '2026-12-03T02:00:00Z'])(
    'blocks outside current shift/date: %s',
    async (now) => {
      const { run, query } = setup();
      await expect(run(now)).rejects.toThrow('không trong ca');
      expect(query).not.toHaveBeenCalled();
    },
  );
  it.each([0, -1, 1.5, NaN])('fails closed for invalid schedule quota %s', async (quota) => {
    await expect(setup(quota).run()).rejects.toThrow('chưa hợp lệ');
  });
  it('blocks archived and non-consultation rooms', async () => {
    const test = setup();
    test.room.archivedAt = new Date();
    await expect(test.run()).rejects.toThrow('đang hoạt động');
    test.room.archivedAt = null;
    test.room.roomType = RoomType.LABORATORY;
    await expect(test.run()).rejects.toThrow('đang hoạt động');
  });
});
