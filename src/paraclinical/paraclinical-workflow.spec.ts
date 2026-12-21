import 'reflect-metadata';
import { jest } from '@jest/globals';
import { Repository } from 'typeorm';
import { Role } from '../user/enums/role.enum';
import { StepStatus } from '../visit/enums/step-status.enum';
import { VisitStep } from '../visit/entities/visit-step.entity';
import { ParaclinicalResult } from './entities/paraclinical-result.entity';
import { ParaclinicalService } from './paraclinical.service';
import { ParaclinicalController } from './paraclinical.controller';

const tech = { id: 'tech', role: Role.LAB_TECHNICIAN };
const step = {
  id: 'step',
  visitId: 'visit',
  status: StepStatus.WAITING,
  department: { code: 'P.201', isActive: true, archivedAt: null },
};

function setup(...rows: object[]) {
  const query = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn(async () => rows),
  };
  const results = { findOne: jest.fn<() => Promise<object | null>>().mockResolvedValue(null) };
  const deps: ConstructorParameters<typeof ParaclinicalService> = [
    results as unknown as Repository<ParaclinicalResult>,
    { createQueryBuilder: () => query } as unknown as Repository<VisitStep>,
    {} as Repository<import('../visit/entities/visit.entity').Visit>,
    {} as Repository<import('../department/entities/department.entity').Department>,
    {} as import('../notification/notification.service').NotificationService,
    {} as import('../common/audit.service').AuditService,
  ];
  const controller = new ParaclinicalController(new ParaclinicalService(...deps));
  return { controller, query, results };
}

describe('Paraclinical worklist', () => {
  it('allows a prerequisite only when completed in the same visit', async () => {
    const dependent = { ...step, prerequisiteStepId: 'prior' };
    const completed = { visitId: 'visit', status: StepStatus.COMPLETED };
    const { controller, query } = setup(
      { ...dependent, prerequisiteStep: completed },
      { ...dependent, prerequisiteStep: { ...completed, visitId: 'other' } },
      { ...dependent, prerequisiteStep: { ...completed, status: StepStatus.IN_PROGRESS } },
      dependent,
    );
    const items = await controller.getWorklist('P.201', false, { user: tech });
    expect(query.andWhere).toHaveBeenCalledWith('dept.code = :departmentCode', {
      departmentCode: 'P.201',
    });
    expect(items.map((item) => item.canStart)).toEqual([true, false, false, false]);
    expect(items.every((item) => !item.canSubmitResult)).toBe(true);
  });
  it('restricts submission to the technician holding the in-progress step', async () => {
    const started = { ...step, status: StepStatus.IN_PROGRESS, startedById: tech.id };
    const { controller } = setup(started, { ...started, startedById: 'other' }, step);
    const items = await controller.getWorklist(undefined, false, { user: tech });
    expect(items.map((item) => item.canSubmitResult)).toEqual([true, false, false]);
    expect(items.map((item) => item.canStart)).toEqual([false, false, true]);
    expect(items[1].blockedReason).toBeTruthy();
  });
  it('keeps inactive and archived rooms unavailable', async () => {
    const { controller } = setup(
      { ...step, department: { ...step.department, isActive: false } },
      { ...step, department: { ...step.department, archivedAt: new Date() } },
    );
    for (const item of await controller.getWorklist(undefined, false, { user: tech })) {
      expect(item).toMatchObject({ canStart: false, canSubmitResult: false });
      expect(item.blockedReason).toBeTruthy();
    }
  });
  it.each([Role.ADMIN, Role.DOCTOR])('provides a read-only worklist for %s', async (role) => {
    const { controller } = setup(step);
    const items = await controller.getWorklist(undefined, false, { user: { role, id: 'viewer' } });
    expect(items[0]).toMatchObject({ canStart: false, canSubmitResult: false });
  });
  it('limits completed history and disables both actions', async () => {
    const { controller, query } = setup({ ...step, status: StepStatus.COMPLETED });
    const items = await controller.getWorklist(undefined, true, { user: tech });
    expect(query.take).toHaveBeenCalledWith(200);
    expect(query.orderBy).toHaveBeenCalledWith('step.updated_at', 'DESC');
    expect(items[0]).toMatchObject({
      canStart: false,
      canSubmitResult: false,
      blockedReason: null,
    });
  });
});

describe('Paraclinical result access', () => {
  const patient = { id: 'patient', role: Role.PATIENT };
  const result = {
    id: 'result',
    stepId: 'step',
    step: { visit: { patientId: patient.id }, status: StepStatus.COMPLETED },
    technician: { id: tech.id, name: 'Test', email: 'internal@example.com' },
  };
  it('only returns the public technician fields and omits visit internals', async () => {
    const { controller, results } = setup();
    results.findOne.mockResolvedValue(result);
    const response = await controller.getResult('step', { user: patient });
    expect(response.technician).toEqual({ id: tech.id, name: 'Test' });
    expect(response).toMatchObject({
      stepId: 'step',
      resultId: 'result',
      stepStatus: StepStatus.COMPLETED,
    });
    expect(response).not.toHaveProperty('step');
  });
  it('distinguishes an absent result from a result belonging to another patient', async () => {
    const { controller, results } = setup();
    await expect(controller.getResult('step', { user: patient })).rejects.toMatchObject({
      status: 404,
    });
    results.findOne.mockResolvedValue(result);
    await expect(
      controller.getResult('step', { user: { ...patient, id: 'other' } }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
