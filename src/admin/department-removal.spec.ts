import { restoreDepartment } from './department-lifecycle';
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import {
  changeDepartment,
  currentBusinessShift,
  departmentClosureCheck,
} from './department-lifecycle';
afterEach(() => {
  jest.useRealTimers();
});
function fixture(overrides: any = {}, work: any = {}, schedules: any[] = []) {
  const room = { id: 'room', code: 'P.999', isActive: true, ...overrides };
  const repo = {
    findOne: jest.fn<any>().mockResolvedValue(room),
    save: jest.fn<any>().mockImplementation(async (r: any) => r),
  };
  const manager = {
    getRepository: () => repo,
    query: jest
      .fn<any>()
      .mockResolvedValueOnce([{ visits: 0, steps: 0, tickets: 0, ...work }])
      .mockResolvedValueOnce(schedules),
  };
  const repository = { manager: { transaction: async (run: any) => run(manager) } } as any;
  const audit = { log: jest.fn<any>().mockResolvedValue({}) } as any;
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-11-26T11:00:00Z'));
  return {
    room,
    repo,
    manager,
    audit,
    repository,
    run: (updates: any = { isActive: false }, archive = false) =>
      changeDepartment(repository, audit, 'room', updates, { id: 'admin', role: 'ADMIN' }, archive),
  };
}
describe('department lifecycle', () => {
  it.each([
    ['2026-11-26T00:00:00Z', 'MORNING'],
    ['2026-11-26T04:30:00Z', null],
    ['2026-11-26T06:00:00Z', 'AFTERNOON'],
    ['2026-11-26T10:00:00Z', null],
  ])('uses Vietnam shift boundary %s', (date, shift) =>
    expect(currentBusinessShift(new Date(date)).current).toBe(shift),
  );
  it('pauses a free room after hours with atomic audit', async () => {
    const f = fixture();
    await f.run();
    expect(f.repo.save).toHaveBeenCalled();
    expect(f.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'PAUSE_DEPARTMENT' }),
      f.manager,
    );
  });
  it.each(['visits', 'steps', 'tickets'])('blocks outstanding %s', async (key) => {
    const f = fixture({}, { [key]: 1 });
    await expect(f.run()).rejects.toThrow();
    expect(f.repo.save).not.toHaveBeenCalled();
  });
  it('blocks future assignments including outside current week', async () => {
    const f = fixture({}, {}, [{ date: '2027-05-01' }]);
    await expect(f.run()).rejects.toThrow();
  });
  it('blocks current shift even without assignments or patients', async () => {
    const f = fixture();
    jest.setSystemTime(new Date('2026-11-26T01:00:00Z'));
    await expect(f.run()).rejects.toThrow();
  });
  it('requires pause before archive', async () => {
    const f = fixture();
    await expect(f.run({}, true)).rejects.toThrow('Cần tạm dừng');
  });
  it('archives a paused room while retaining its identity', async () => {
    const f = fixture({ isActive: false });
    await f.run({}, true);
    expect(f.room.id).toBe('room');
    expect(f.room.archivedAt).toBeInstanceOf(Date);
    expect(f.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ARCHIVE_DEPARTMENT' }),
      f.manager,
    );
  });
  it.each(['P.001', 'P.101'])('protects system room %s', async (code) => {
    const f = fixture({ code });
    await expect(f.run()).rejects.toThrow();
  });
  it('does not reopen archived rooms', async () => {
    const f = fixture({ isActive: false, archivedAt: new Date() });
    await expect(f.run({ isActive: true })).rejects.toThrow('Phòng đã lưu trữ');
  });
});

describe('restore archived department', () => {
  it('restores into paused state using the same identity and transaction audit', async () => {
    const f = fixture({ archivedAt: new Date('2026-11-20'), isActive: false });
    const saved = await restoreDepartment(f.repository, f.audit, 'room', {
      id: 'admin',
      role: 'ADMIN',
    });
    expect(saved.id).toBe('room');
    expect(saved.archivedAt).toBeNull();
    expect(saved.isActive).toBe(false);
    expect(f.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'RESTORE_DEPARTMENT',
        metadata: expect.objectContaining({
          isActive: false,
          previousArchivedAt: expect.any(Date),
        }),
      }),
      f.manager,
    );
  });
  it('rejects a room that is not archived', async () => {
    const f = fixture();
    await expect(
      restoreDepartment(f.repository, f.audit, 'room', { id: 'admin', role: 'ADMIN' }),
    ).rejects.toThrow('không ở trạng thái lưu trữ');
    expect(f.repo.save).not.toHaveBeenCalled();
  });
  it('rejects a stale or missing room', async () => {
    const f = fixture();
    f.repo.findOne.mockResolvedValue(null);
    await expect(
      restoreDepartment(f.repository, f.audit, 'missing', { id: 'admin', role: 'ADMIN' }),
    ).rejects.toThrow('Không tìm thấy');
  });
  it('propagates audit failure so its transaction rolls back', async () => {
    const f = fixture({ archivedAt: new Date(), isActive: false });
    f.audit.log.mockRejectedValue(new Error('audit failed'));
    await expect(
      restoreDepartment(f.repository, f.audit, 'room', { id: 'admin', role: 'ADMIN' }),
    ).rejects.toThrow('audit failed');
  });
});
