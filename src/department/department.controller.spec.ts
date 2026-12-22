import { NotFoundException } from '@nestjs/common';
import { jest } from '@jest/globals';
import type { Repository } from 'typeorm';
import type { TriageRule } from '../triage/entities/triage-rule.entity';
import { DepartmentController } from './department.controller';
import { DepartmentService } from './department.service';
import type { Department } from './entities/department.entity';
import { DiagnosticService } from './entities/diagnostic-service.entity';

function setup() {
  const lab = { id: 'lab', code: 'P.201', roomType: 'LABORATORY' };
  const diagnostics = {
    find: jest.fn(async () =>
      ['lab', 'other', 'archived', 'clinic'].map((departmentId) => ({
        code: departmentId.toUpperCase(),
        name: 'Service',
        departmentId,
      })),
    ),
  };
  const rooms = {
    find: jest.fn(async () => [
      lab,
      { ...lab, id: 'archived', archivedAt: new Date() },
      { id: 'clinic', roomType: 'CONSULTATION' },
    ]),
    findOne: jest.fn<() => Promise<typeof lab | null>>().mockResolvedValue(lab),
    manager: { getRepository: jest.fn(() => diagnostics) },
  };
  const rules = { find: jest.fn(async () => [{ targetDepartment: lab }]) };
  const service = new DepartmentService(
    rooms as unknown as Repository<Department>,
    rules as unknown as Repository<TriageRule>,
  );
  return { controller: new DepartmentController(service), rooms, rules, diagnostics, lab };
}

describe('DepartmentController with DepartmentService', () => {
  it('lists active rooms in floor order and exposes only matching services of open labs', async () => {
    const { controller, rooms, diagnostics } = setup();
    const result = await controller.findAll();
    expect(rooms.find).toHaveBeenCalledWith({
      where: { isActive: true },
      order: { floor: 'ASC', code: 'ASC' },
    });
    expect(rooms.manager.getRepository).toHaveBeenCalledWith(DiagnosticService);
    expect(diagnostics.find).toHaveBeenCalledWith({
      where: { isActive: true },
      order: { name: 'ASC' },
    });
    expect(result.map((r) => r.diagnosticServices)).toEqual([
      [{ code: 'LAB', name: 'Service' }],
      [],
      [],
    ]);
  });

  it('resolves a room by its code and reports unknown codes', async () => {
    const { controller, rooms, lab } = setup();
    await expect(controller.findByCode(lab.code)).resolves.toEqual(lab);
    expect(rooms.findOne).toHaveBeenCalledWith({ where: { code: lab.code } });
    rooms.findOne.mockResolvedValueOnce(null);
    await expect(controller.findByCode('missing')).rejects.toThrow(NotFoundException);
  });

  it('requests triage rules with their destination in descending priority order', async () => {
    const { controller, rules, lab } = setup();
    await expect(controller.getTriageRules()).resolves.toEqual([{ targetDepartment: lab }]);
    expect(rules.find).toHaveBeenCalledWith({
      relations: { targetDepartment: true },
      order: { priorityWeight: 'DESC' },
    });
  });
});
