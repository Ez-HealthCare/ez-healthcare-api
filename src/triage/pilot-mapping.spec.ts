import { readFileSync } from 'node:fs';
import { PILOT_ROUTING_RULES, PILOT_ROUTING_SOURCES } from './pilot-mapping';
import { recommendSymptoms, assertAssignmentReason } from '../visit/symptom-workflow';
import { SEED_RULES } from '../common/constants/seed.constants';

interface PilotCase {
  id: string;
  codes: string[];
  expectedStatus: string;
  expectedDepartment: string | null;
  disabledRooms?: string[];
  archivedRooms?: string[];
  labRooms?: string[];
}
const cases: PilotCase[] = JSON.parse(
  readFileSync(new URL('../../test/fixtures/pilot-mapping-v1.json', import.meta.url), 'utf8'),
);
export function pilotRules() {
  return [
    ...PILOT_ROUTING_RULES.map((r) => ({
      ...r,
      isRedFlag: false,
      targetDepartment: {
        code: r.targetDeptCode,
        name: r.targetDeptCode,
        roomType: 'CONSULTATION',
        isActive: true,
        archivedAt: null as string | null,
      },
    })),
    ...['SYM_CHEST_PAIN_STAT', 'SYM_SEVERE_HYPOXIA'].map((symptomCode) => ({
      symptomCode,
      symptomName: symptomCode,
      priorityWeight: 10,
      isRedFlag: true,
      targetDepartment: {
        code: 'P.001',
        name: 'Cấp cứu',
        isActive: true,
        roomType: 'EMERGENCY',
        archivedAt: null as string | null,
      },
    })),
  ];
}
describe('pilot 4 diseases and 3 consultation specialties', () => {
  it.each(cases)('$id returns the declared routing outcome', (row) => {
    const rules = pilotRules().map((r) => ({
      ...r,
      targetDepartment: {
        ...r.targetDepartment,
        isActive: !row.disabledRooms?.includes(r.targetDepartment.code),
        archivedAt: row.archivedRooms?.includes(r.targetDepartment.code) ? '2026-12-01' : null,
        roomType: row.labRooms?.includes(r.targetDepartment.code)
          ? 'LABORATORY'
          : r.targetDepartment.roomType,
      },
    }));
    const result = recommendSymptoms(row.codes, rules);
    expect(result.status).toBe(row.expectedStatus);
    expect(result.recommendedDepartment?.code ?? null).toBe(row.expectedDepartment);
    if (row.expectedStatus === 'RECOMMENDED') {
      expect(result.evidence.length).toBeGreaterThan(0);
      for (const evidence of result.evidence)
        expect((evidence as { sourceIds?: string[] }).sourceIds?.length ?? 0).toBeGreaterThan(0);
    }
    if (row.expectedDepartment === null)
      expect(() => assertAssignmentReason('P.103', result)).toThrow();
  });
  it('keeps the four academic disease labels and three actual consultation destinations separate', () => {
    expect(new Set(PILOT_ROUTING_RULES.flatMap((r) => r.diseaseIds)).size).toBe(4);
    expect([...new Set(PILOT_ROUTING_RULES.map((r) => r.targetDeptCode))].sort()).toEqual([
      'P.103',
      'P.105',
      'P.106',
    ]);
    for (const rule of PILOT_ROUTING_RULES) {
      expect(SEED_RULES.find((r) => r.symptomCode === rule.symptomCode)?.targetDeptCode).toBe(
        rule.targetDeptCode,
      );
      for (const source of rule.sourceIds) expect(source in PILOT_ROUTING_SOURCES).toBe(true);
    }
  });
});

it('does not attribute a customized label or destination to the validated pilot source', () => {
  const rule = pilotRules()[0];
  for (const changed of [
    { ...rule, symptomName: 'Nội dung Admin đã thay đổi' },
    { ...rule, targetDepartment: { ...rule.targetDepartment, code: 'P.999' } },
  ]) {
    const result = recommendSymptoms([rule.symptomCode], [changed]);
    expect(result.evidence[0].sourceIds).toEqual([]);
    expect(result.evidence[0].mappingVersion).toBeNull();
  }
});
