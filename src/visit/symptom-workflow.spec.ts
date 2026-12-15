import 'reflect-metadata';
import {
  assertAssignmentReason,
  assertPatientDeclarationEditable,
  recommendSymptoms,
  validateDeclaration,
} from './symptom-workflow';
import { VisitStatus } from './enums/visit-status.enum';
import { VisitSymptomsService } from './visit-symptoms.service';
import { Visit } from './entities/visit.entity';
import { Role } from '../user/enums/role.enum';

const active = { code: 'P.204', name: 'Hô hấp', isActive: true, roomType: 'CONSULTATION' };
const rule = {
  id: 'rule',
  symptomCode: 'COUGH',
  symptomName: 'Ho',
  priorityWeight: 2,
  isRedFlag: false,
  targetDepartment: active,
};

it('does not invent a default recommendation for empty, unknown or inactive rules', () => {
  for (const rules of [[], [{ ...rule, targetDepartment: { ...active, isActive: false } }]]) {
    expect(recommendSymptoms(['COUGH'], rules)).toMatchObject({
      status: 'INSUFFICIENT_DATA',
      recommendedDepartment: null,
      evidence: [],
    });
  }
  expect(recommendSymptoms([], [rule]).recommendedDepartment).toBeNull();
});
it('returns traceable evidence, removes duplicate candidates and prioritizes review flags', () => {
  const result = recommendSymptoms(
    ['COUGH', 'RISK'],
    [rule, { ...rule, symptomCode: 'RISK', isRedFlag: true }],
  );
  expect(result.status).toBe('REVIEW_REQUIRED');
  expect(result.candidates).toHaveLength(1);
  expect(result.evidence[0].symptomCode).toBe('RISK');
});
it('requires an explanation for manual assignment, including insufficient data', () => {
  expect(() => assertAssignmentReason('P.105', recommendSymptoms(['COUGH'], [rule]))).toThrow();
  expect(() => assertAssignmentReason('P.105', recommendSymptoms([], []), '   ')).toThrow();
  expect(() =>
    assertAssignmentReason('P.105', recommendSymptoms([], []), 'Tái khám theo hồ sơ'),
  ).not.toThrow();
  expect(() => assertAssignmentReason('P.204', recommendSymptoms(['COUGH'], [rule]))).not.toThrow();
});
it('allows incomplete drafts and no-symptom follow-ups but rejects contradictory completion', () => {
  expect(() => validateDeclaration({ completed: false })).not.toThrow();
  expect(() =>
    validateDeclaration({ completed: true, chiefComplaint: 'Tái khám', noCurrentSymptoms: true }),
  ).not.toThrow();
  expect(() => validateDeclaration({ completed: true, chiefComplaint: 'Khám' })).toThrow();
  expect(() => validateDeclaration({ symptomCodes: ['COUGH'], noCurrentSymptoms: true })).toThrow();
});
it('locks patient editing at triage start, enforces ownership and terminal-state protection', () => {
  const visit = { patientId: 'patient', status: VisitStatus.HALL_WAITING };
  expect(() => assertPatientDeclarationEditable(visit, 'other')).toThrow();
  expect(() => assertPatientDeclarationEditable(visit, 'patient')).not.toThrow();
  expect(() =>
    assertPatientDeclarationEditable({ ...visit, triageStartedAt: new Date() }, 'patient'),
  ).toThrow();
  expect(() =>
    assertPatientDeclarationEditable({ ...visit, status: VisitStatus.CANCELLED }, 'patient'),
  ).toThrow();
});

function setup() {
  const visit = Object.assign(new Visit(), {
    id: 'visit',
    createdAt: new Date(),
    patientId: 'patient',
    triageNurseId: 'nurse',
    status: VisitStatus.HALL_WAITING,
  });
  let chain: Promise<unknown> = Promise.resolve();
  const manager = {
    query: async () => [{ id: 'nurse' }],
    getRepository: (entity: unknown) =>
      entity === Visit ? { save: async () => visit } : { find: async () => [rule] },
  };
  const queue = {
    lockVisit: async () => visit,
    transaction: <T>(action: (manager: unknown) => Promise<T>) => {
      const next = chain.then(() => action(manager));
      chain = next.catch(() => undefined);
      return next;
    },
  };
  const service = new VisitSymptomsService(queue as never, { log: async () => ({}) } as never);
  return { visit, queue, service };
}
it('persists drafts by Visit without altering the original when Nurse adds information', async () => {
  const { service, visit } = setup();
  await service.save(
    'visit',
    { revision: 0, chiefComplaint: 'Ho nhẹ', symptomCodes: ['COUGH'] },
    { id: 'patient', role: Role.PATIENT },
  );
  const original = JSON.stringify(visit.patientDeclaration);
  visit.status = VisitStatus.TRIAGE_PENDING;
  visit.triageStartedAt = new Date();
  await service.save(
    'visit',
    { revision: 0, chiefComplaint: 'Ho kéo dài', symptomCodes: ['COUGH'] },
    { id: 'nurse', role: Role.NURSE },
  );
  expect(JSON.stringify(visit.patientDeclaration)).toBe(original);
  expect(visit.nurseDeclaration?.recordedBy).toBe('nurse');
  expect((await service.recommendation('visit', { id: 'nurse', role: Role.NURSE })).source).toBe(
    'NURSE',
  );
});
it('rejects the second of two same-revision saves instead of silently overwriting', async () => {
  const { service } = setup();
  const actor = { id: 'patient', role: Role.PATIENT };
  const results = await Promise.allSettled([
    service.save('visit', { revision: 0, chiefComplaint: 'A' }, actor),
    service.save('visit', { revision: 0, chiefComplaint: 'B' }, actor),
  ]);
  expect(results.map((item) => item.status)).toEqual(['fulfilled', 'rejected']);
});
it('rejects a Patient save serialized after Nurse started triage', async () => {
  const { queue, visit, service } = setup();
  await queue.transaction(async () => {
    visit.triageStartedAt = new Date();
  });
  await expect(
    service.save('visit', { revision: 0 }, { id: 'patient', role: Role.PATIENT }),
  ).rejects.toThrow();
});

it('never recommends a laboratory as the initial consultation clinic', () => {
  const labRule = {
    ...rule,
    priorityWeight: 10,
    targetDepartment: { ...active, code: 'P.LAB', roomType: 'LABORATORY' },
  };
  const labOnly = recommendSymptoms(['COUGH'], [labRule]);
  expect(labOnly.recommendedDepartment).toBeNull();
  expect(labOnly.status).toBe('INSUFFICIENT_DATA');
  expect(recommendSymptoms(['COUGH'], [labRule, rule]).recommendedDepartment?.code).toBe(
    active.code,
  );
  expect(() => assertAssignmentReason('P.LAB', labOnly)).toThrow();
});
it('preserves emergency review without recommending an ordinary lab destination', () => {
  const emergency = {
    ...rule,
    isRedFlag: true,
    targetDepartment: { ...active, code: 'P.001', roomType: 'EMERGENCY' },
  };
  expect(recommendSymptoms(['COUGH'], [emergency])).toMatchObject({
    status: 'REVIEW_REQUIRED',
    isRedFlag: true,
    recommendedDepartment: { code: 'P.001' },
  });
  const labFlag = { ...emergency, targetDepartment: { ...active, roomType: 'LABORATORY' } };
  expect(recommendSymptoms(['COUGH'], [labFlag])).toMatchObject({
    status: 'REVIEW_REQUIRED',
    isRedFlag: true,
    recommendedDepartment: null,
  });
});
