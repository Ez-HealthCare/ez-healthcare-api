import { DiagnosticService } from '../department/entities/diagnostic-service.entity';
import 'reflect-metadata';
import { jest } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConflictException } from '@nestjs/common';
import { ParaclinicalService } from '../paraclinical/paraclinical.service';
import { ParaclinicalResult } from '../paraclinical/entities/paraclinical-result.entity';
import { User } from '../database/entities/user.entity';
import { Role } from '../user/enums/role.enum';
import { Visit } from './entities/visit.entity';
import { VisitStep } from './entities/visit-step.entity';
import { VisitOrder } from './entities/visit-order.entity';
import { Department } from '../department/entities/department.entity';
import { TriageRule } from '../triage/entities/triage-rule.entity';
import { TriageDagService } from '../triage/triage-dag.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { StepStatus } from './enums/step-status.enum';
import { VisitStatus } from './enums/visit-status.enum';

function labHarness(
  overrides: Record<string, unknown> = {},
  existing?: unknown,
  prerequisite?: unknown,
) {
  const visit = { id: 'visit', status: VisitStatus.PARACLINICAL_PENDING };
  const step = {
    id: 'step',
    visitId: 'visit',
    status: StepStatus.IN_PROGRESS,
    startedById: 'tech',
    startedAt: new Date(),
    isReExam: false,
    department: { name: 'Xét nghiệm', code: 'P.201', roomType: 'LABORATORY', isActive: true },
    ...overrides,
  };
  const results = {
    findOne: jest.fn(async () => existing),
    create: (data: unknown) => ({ ...(data as object) }),
    save: jest.fn(async (data: unknown) => ({ id: 'result', ...(data as object) })),
  };
  const steps: any = {
    findOneBy: jest.fn(async ({ id }: { id: string }) => (id === 'step' ? step : prerequisite)),
    findOne: jest.fn(async () => step),
    count: jest.fn(async () => 0),
    update: jest.fn(async () => ({ affected: 0 })),
    save: jest.fn(async () => step),
  };
  const builder: any = { setLock: () => builder, where: () => builder, getOne: async () => visit };
  const visits = { createQueryBuilder: () => builder, save: jest.fn(async () => visit) };
  const technicianBuilder: any = {
    where: () => technicianBuilder,
    getOne: async () => ({ id: 'tech', role: Role.LAB_TECHNICIAN, isActive: true }),
  };
  const manager = {
    query: async () => [],
    getRepository: (entity: unknown) =>
      entity === User
        ? { createQueryBuilder: () => technicianBuilder }
        : entity === Visit
          ? visits
          : entity === VisitStep
            ? steps
            : results,
  };
  steps.manager = { transaction: async (callback: any) => callback(manager) };
  const service = new ParaclinicalService(
    results as any,
    steps,
    visits as any,
    {} as any,
    { create: async () => undefined } as any,
    { log: async () => undefined } as any,
  );
  return { service, results, steps };
}

describe('diagnostic record safeguards', () => {
  it('rejects an empty order array at the API boundary', async () => {
    const errors = await validate(plainToInstance(CreateOrderDto, { orders: [] }));
    expect(errors.some((error) => error.property === 'orders')).toBe(true);
  });

  it.each([StepStatus.SKIPPED, StepStatus.COMPLETED])(
    'does not submit a %s step',
    async (status) => {
      const h = labHarness({ status });
      await expect(
        h.service.submitResult('step', { findings: 'Kết quả' }, 'tech'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(h.results.save).not.toHaveBeenCalled();
    },
  );

  it('does not overwrite a finalized result even if its step is still open', async () => {
    const h = labHarness({}, { id: 'result', approvedAt: new Date() });
    await expect(
      h.service.submitResult('step', { findings: 'Thay đổi' }, 'tech'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.results.save).not.toHaveBeenCalled();
  });

  it('rejects a prerequisite belonging to another visit', async () => {
    const h = labHarness({ prerequisiteStepId: 'other' }, undefined, {
      visitId: 'other-visit',
      status: StepStatus.COMPLETED,
    });
    await expect(
      h.service.submitResult('step', { findings: 'Kết quả' }, 'tech'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.results.save).not.toHaveBeenCalled();
  });

  it('keeps the service snapshot and waits for outstanding tests', async () => {
    const h = labHarness({ serviceCode: 'LAB_CBC', serviceName: 'Công thức máu' });
    h.steps.count.mockResolvedValue(1);
    const reply = await h.service.submitResult('step', { findings: 'Kết quả' }, 'tech');
    expect(reply.autoRecallTriggered).toBe(false);
    expect(h.results.save).toHaveBeenCalledWith(
      expect.objectContaining({ serviceName: 'Công thức máu', stepId: 'step' }),
    );
    expect(h.steps.update).toHaveBeenCalledWith(
      { visitId: 'visit', prerequisiteStepId: 'step', isReExam: false, status: StepStatus.PENDING },
      { status: StepStatus.WAITING },
    );
  });
  it('submits an open step and recalls the patient after the final result', async () => {
    const h = labHarness();
    const response = await h.service.submitResult('step', { findings: 'Kết quả' }, 'tech');
    expect(response.autoRecallTriggered).toBe(true);
    expect(h.results.save).toHaveBeenCalledTimes(1);
    expect(h.steps.save).toHaveBeenCalledTimes(1);
  });

  it('preserves performed steps when a doctor attempts to rebuild orders', async () => {
    const visit = {
      id: 'visit',
      currentDoctorId: 'doctor',
      status: VisitStatus.IN_EXAMINATION,
      vital: {},
      currentDepartment: { code: 'P.105' },
    };
    const visits = { findOne: jest.fn(async () => visit) };
    const steps = {
      find: async () => [{ id: 'old-step', status: StepStatus.COMPLETED }],
      delete: jest.fn(),
    };
    const resultsBuilder: any = {
      innerJoin: () => resultsBuilder,
      where: () => resultsBuilder,
      getCount: async () => 1,
    };
    const repositories = new Map<unknown, unknown>([
      [Visit, visits],
      [VisitStep, steps],
      [VisitOrder, {}],
      [
        Department,
        {
          find: async () => [
            { code: 'P.105', isActive: true },
            { code: 'P.201', isActive: true, roomType: 'LABORATORY' },
          ],
        },
      ],
      [TriageRule, { find: async () => [] }],
      [ParaclinicalResult, { createQueryBuilder: () => resultsBuilder }],
    ]);
    const catalogQuery = {
      innerJoinAndSelect: () => catalogQuery,
      where: () => catalogQuery,
      setLock: () => catalogQuery,
      getMany: async () => [],
    };
    repositories.set(DiagnosticService, { createQueryBuilder: () => catalogQuery });
    const manager = { getRepository: (entity: unknown) => repositories.get(entity) };
    const service = new TriageDagService(
      { manager: { transaction: async (callback: any) => callback(manager) } } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { create: async () => undefined } as never,
    );
    await expect(
      service.processClinicalOrders('visit', 'doctor', { orders: ['P.201'] }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(steps.delete).not.toHaveBeenCalled();
    expect(visits.findOne).toHaveBeenCalledWith({
      where: { id: 'visit' },
      lock: { mode: 'pessimistic_write' },
    });
  });
});
