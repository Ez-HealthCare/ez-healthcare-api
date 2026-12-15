import { DiagnosticService } from '../department/entities/diagnostic-service.entity';
import 'reflect-metadata';
import { test, expect } from '@jest/globals';
import { TriageDagService } from './triage-dag.service';
import { Visit } from '../visit/entities/visit.entity';
import { VisitOrder } from '../visit/entities/visit-order.entity';
import { VisitStep } from '../visit/entities/visit-step.entity';
import { Department } from '../department/entities/department.entity';
import { TriageRule } from './entities/triage-rule.entity';
import { toVisitDossier } from '../common/dto/response.dto';

test('supplementary orders append new steps and preserve prior results/clinical notes', async () => {
  const old = {
    id: 'old-result-step',
    visitId: 'visit',
    sequenceOrder: 1,
    isReExam: false,
    status: 'COMPLETED',
  };
  const recall = {
    id: 'recall',
    visitId: 'visit',
    sequenceOrder: 2,
    isReExam: true,
    status: 'IN_PROGRESS',
  };
  const visit = {
    id: 'visit',
    currentDoctorId: 'doctor',
    status: 'IN_EXAMINATION',
    vital: { id: 'vital' },
    currentDepartment: { code: 'P.105' },
  };
  const order = {
    id: 'order',
    doctorNotes: 'Bệnh sử: nội dung đã lưu',
    workingDiagnosis: 'Chẩn đoán sơ bộ',
  };
  const saved: Array<Record<string, unknown>> = [];
  let deletes = 0;
  const repositories = new Map<unknown, unknown>();
  const catalogQuery = {
    innerJoinAndSelect: () => catalogQuery,
    where: () => catalogQuery,
    setLock: () => catalogQuery,
    getMany: async () => [
      { code: 'LAB_CBC', name: 'Công thức máu', department: { code: 'P.201' }, isActive: true },
      { code: 'LAB_ABO', name: 'Định nhóm máu ABO', department: { code: 'P.201' }, isActive: true },
    ],
  };
  repositories.set(DiagnosticService, { createQueryBuilder: () => catalogQuery });
  const manager = { getRepository: (entity: unknown) => repositories.get(entity) };
  const visits = {
    findOne: async () => visit,
    save: async (v: unknown) => v,
    manager: { transaction: async (fn: (m: unknown) => Promise<unknown>) => fn(manager) },
  };
  const orders = {
    findOne: async () => order,
    save: async (v: unknown) => v,
    create: (v: unknown) => v,
  };
  const steps = {
    find: async () => [old, recall],
    delete: async () => {
      deletes++;
    },
    create: (v: Record<string, unknown>) => v,
    save: async (v: Record<string, unknown>) => {
      v.id ??= 'new-' + saved.length;
      saved.push({ ...v });
      return v;
    },
  };
  repositories.set(Visit, visits);
  repositories.set(VisitOrder, orders);
  repositories.set(VisitStep, steps);
  repositories.set(Department, {
    find: async () => [
      { id: 'clinic', code: 'P.105', isActive: true },
      { id: 'lab', code: 'P.201', roomType: 'LABORATORY', isActive: true },
    ],
  });
  repositories.set(TriageRule, { find: async () => [] });
  const service = new TriageDagService(
    visits as never,
    orders as never,
    steps as never,
    {} as never,
    {} as never,
    { create: async () => undefined } as never,
  );
  await service.processClinicalOrders('visit', 'doctor', {
    orders: ['LAB_CBC', 'LAB_ABO', 'LAB_CBC'],
    doctorNotes: 'Nhận định bổ sung',
  });
  expect(deletes).toBe(0);
  expect(saved.filter((s) => s.departmentId === 'lab').map((s) => s.serviceName)).toEqual([
    'Công thức máu',
    'Định nhóm máu ABO',
  ]);
  expect(saved.some((s) => s.isReExam && s.sequenceOrder === 5)).toBe(true);
  expect(old.status).toBe('COMPLETED');
  expect(old.id).toBe('old-result-step');
  expect(order.doctorNotes).toContain('Bệnh sử: nội dung đã lưu');
  expect(order.doctorNotes).toContain('Nhận định bổ sung');
  expect(saved.some((v) => v.sequenceOrder === 3)).toBe(true);
  expect(saved.some((v) => v.sequenceOrder === 4)).toBe(true);
  expect(visit.status).toBe('PARACLINICAL_PENDING');
});
test('dossier exposes persisted clinical notes for re-examination after reload', () => {
  const result = toVisitDossier(
    { id: 'v', order: { workingDiagnosis: 'Dx', doctorNotes: 'Ghi chép đã lưu' } },
    null,
  );
  expect(result.order).toEqual({ workingDiagnosis: 'Dx', doctorNotes: 'Ghi chép đã lưu' });
});
