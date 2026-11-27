import 'reflect-metadata';
import { DEPARTMENT_NAMES_VI, vietnameseDepartmentName } from './department-labels';
import { Department } from './entities/department.entity';
it('localizes all twelve standard rooms and preserves custom names', () => {
  expect(Object.keys(DEPARTMENT_NAMES_VI)).toHaveLength(12);
  for (const [oldName, translated] of Object.entries(DEPARTMENT_NAMES_VI)) {
    const room = Object.assign(new Department(), { name: oldName });
    room.localizeName();
    expect(room.name).toBe(translated);
  }
  expect(vietnameseDepartmentName('Phòng khám theo tên riêng')).toBe('Phòng khám theo tên riêng');
  expect(vietnameseDepartmentName('Custom clinic')).toBe('Custom clinic');
});
