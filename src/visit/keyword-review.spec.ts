import { recommendVisitSymptoms, assertKeywordReview } from './keyword-review';
import { PILOT_ROUTING_RULES } from '../triage/pilot-mapping';
import { validateDeclaration, type SymptomDeclaration } from './symptom-workflow';

const rules = PILOT_ROUTING_RULES.map((rule) => ({
  ...rule,
  isRedFlag: false,
  targetDepartment: {
    code: rule.targetDeptCode,
    name: rule.targetDeptCode,
    roomType: 'CONSULTATION',
    isActive: true,
    archivedAt: null as Date | null,
  },
}));
function declaration(
  chiefComplaint: string,
  overrides: Partial<SymptomDeclaration> = {},
): SymptomDeclaration {
  return {
    chiefComplaint,
    symptomCodes: [],
    noCurrentSymptoms: false,
    revision: 1,
    completed: true,
    savedAt: '2026-12-03T01:00:00.000Z',
    recordedBy: 'test',
    ...overrides,
  };
}
const visit = { id: 'visit-a', patientDeclaration: declaration('Ho có đòm, rát cổ') };
it('returns keyword candidates with original text, without synthesizing composite codes', () => {
  const result = recommendVisitSymptoms(visit, rules);
  expect(result.keywordReview.candidates.map((room) => room.code)).toEqual(['P.105']);
  expect(result.keywordReview.evidence).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        originalClause: 'Ho có đòm',
        finding: 'PRODUCTIVE_COUGH',
        source: 'PATIENT',
        revision: 1,
      }),
    ]),
  );
  expect(result.recommendedDepartment).toBeNull();
  expect(result.evidence).toEqual([]);
});
it('requires confirmation and the exact snapshot token', () => {
  const result = recommendVisitSymptoms(visit, rules);
  expect(() => assertKeywordReview(result, {})).toThrow(/tích xác nhận/);
  expect(() =>
    assertKeywordReview(result, { keywordReviewConfirmed: true, keywordReviewToken: 'old' }),
  ).toThrow(/đã thay đổi/);
  expect(() =>
    assertKeywordReview(result, {
      keywordReviewConfirmed: true,
      keywordReviewToken: result.keywordReview.token,
    }),
  ).not.toThrow();
});
it('invalidates acknowledgement for declaration, visit or Admin configuration changes', () => {
  const old = recommendVisitSymptoms(visit, rules).keywordReview.token;
  for (const result of [
    recommendVisitSymptoms({ ...visit, id: 'visit-b' }, rules),
    recommendVisitSymptoms(
      { ...visit, patientDeclaration: declaration('Ho có đòm, rát cổ', { revision: 2 }) },
      rules,
    ),
    recommendVisitSymptoms(
      visit,
      rules.map((rule) => ({ ...rule, priorityWeight: rule.priorityWeight + 1 })),
    ),
    recommendVisitSymptoms({ ...visit, nurseDeclaration: declaration('Tiểu buốt') }, rules),
  ])
    expect(() =>
      assertKeywordReview(result, { keywordReviewConfirmed: true, keywordReviewToken: old }),
    ).toThrow(/đã thay đổi/);
});
it('keeps tokens stable for equivalent database row order', () => {
  expect(recommendVisitSymptoms(visit, rules).keywordReview.token).toBe(
    recommendVisitSymptoms(visit, [...rules].reverse()).keywordReview.token,
  );
});
it('resolves keyword destinations through Admin rules, not hardcoded P.105', () => {
  const custom = rules.map((rule) => ({
    ...rule,
    targetDepartment: { ...rule.targetDepartment, code: 'P.999', name: 'Phòng mới' },
  }));
  expect(
    recommendVisitSymptoms(visit, custom).keywordReview.candidates.map((room) => room.code),
  ).toEqual(['P.999']);
});
it.each(['inactive', 'archived', 'lab'])('does not propose %s rooms', (mode) => {
  const invalid = rules.map((rule) => ({
    ...rule,
    targetDepartment: {
      ...rule.targetDepartment,
      isActive: mode !== 'inactive',
      archivedAt: mode === 'archived' ? new Date() : null,
      roomType: mode === 'lab' ? 'LABORATORY' : 'CONSULTATION',
    },
  }));
  const result = recommendVisitSymptoms(visit, invalid);
  expect(result.keywordReview.candidates).toEqual([]);
  expect(result.keywordReview.reviewReasons).toContain('MAPPING_UNAVAILABLE');
});
it('does not silently prefer verified codes over contradictory text specialties', () => {
  const result = recommendVisitSymptoms(
    { ...visit, nurseDeclaration: declaration('Tiểu buốt', { symptomCodes: ['SYM_DYSURIA'] }) },
    rules,
  );
  expect(result.status).toBe('REVIEW_REQUIRED');
  expect(result.recommendedDepartment).toBeNull();
  expect(result.keywordReview.evidence.some((item) => item.source === 'PATIENT')).toBe(true);
  expect(result.keywordReview.evidence.some((item) => item.source === 'NURSE')).toBe(true);
});
it('can retain a structured recommendation when keyword evidence agrees', () => {
  const result = recommendVisitSymptoms(
    { id: 'v', nurseDeclaration: declaration('Tiểu buốt', { symptomCodes: ['SYM_DYSURIA'] }) },
    rules,
  );
  expect(result.recommendedDepartment?.code).toBe('P.106');
  expect(result.keywordReview.required).toBe(true);
});
it('keeps negated findings visible, without suggesting their room', () => {
  const result = recommendVisitSymptoms(
    { id: 'v', nurseDeclaration: declaration('Không ho; tiểu buốt') },
    rules,
  );
  expect(result.keywordReview.candidates.map((room) => room.code)).toEqual(['P.106']);
  expect(result.keywordReview.evidence.some((item) => item.assertion === 'NEGATED')).toBe(true);
});
it('does not require keyword acknowledgement for a declaration without recognized text', () => {
  const result = recommendVisitSymptoms(
    { id: 'v', nurseDeclaration: declaration('Khám định kỳ', { noCurrentSymptoms: true }) },
    rules,
  );
  expect(result.keywordReview.required).toBe(false);
  expect(() => assertKeywordReview(result, {})).not.toThrow();
});
it('permits verified Nurse text without requiring a false composite symptom code', () => {
  const input = declaration('Ho nhiều', { freeTextSymptomsVerified: true });
  expect(() => validateDeclaration(input, true)).not.toThrow();
  expect(() => validateDeclaration({ ...input, freeTextSymptomsVerified: false }, true)).toThrow();
  expect(() => validateDeclaration(input)).toThrow(); // Patient declarations retain the existing contract.
  expect(() => validateDeclaration({ ...input, chiefComplaint: ' ' }, true)).toThrow();
});

it('flags negation that contradicts a selected structured symptom code', () => {
  const result = recommendVisitSymptoms(
    { id: 'v', nurseDeclaration: declaration('Không ho', { symptomCodes: ['SYM_COUGH_CHEST'] }) },
    rules,
  );
  expect(result.status).toBe('REVIEW_REQUIRED');
  expect(result.keywordReview.reviewReasons).toContain('CONTRADICTORY_FINDING');
  expect(result.recommendedDepartment).toBeNull();
});
