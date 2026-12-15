import { readFileSync } from 'node:fs';
import { analyzePilotKeywords, KEYWORD_RULES, normalizeKeywordText } from './pilot-keywords';

const cases: Array<{
  id: string;
  text: string;
  status: string;
  department: string | null;
  noCurrentSymptoms: boolean;
}> = JSON.parse(
  readFileSync(
    new URL('../../test/fixtures/pilot-keywords-v1-cases.json', import.meta.url),
    'utf8',
  ),
);
describe('versioned Vietnamese keyword preview', () => {
  const aliases = KEYWORD_RULES.flatMap((rule) => rule.aliases.map((alias) => ({ rule, alias })));
  it.each(aliases)('recognizes $alias with its own finding', ({ rule, alias }) => {
    const result = analyzePilotKeywords({ chiefComplaint: alias });
    expect(result.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ruleId: rule.id, finding: rule.finding, assertion: 'AFFIRMED' }),
      ]),
    );
  });
  it.each(aliases)('does not suggest from negated $alias', ({ alias }) => {
    const result = analyzePilotKeywords({ chiefComplaint: `không ${alias}` });
    expect(result.suggestedDepartmentCode).toBeNull();
    expect(result.evidence.every((item) => item.assertion !== 'AFFIRMED')).toBe(true);
  });
  it.each(cases)('$id: $text', (row) => {
    const result = analyzePilotKeywords({
      chiefComplaint: row.text,
      noCurrentSymptoms: row.noCurrentSymptoms,
    });
    expect(result.status).toBe(row.status);
    expect(result.suggestedDepartmentCode).toBe(row.department);
  });
  it('preserves source wording and does not invent composite symptom codes', () => {
    const result = analyzePilotKeywords({ chiefComplaint: 'Ho có đòm' });
    expect(result.evidence[0]).toMatchObject({
      finding: 'PRODUCTIVE_COUGH',
      originalClause: 'Ho có đòm',
    });
    expect(result).not.toHaveProperty('symptomCodes');
    expect(JSON.stringify(result)).not.toContain('SYM_COUGH_CHEST');
  });
  it('reads note independently without leaking negation between fields', () => {
    const result = analyzePilotKeywords({ chiefComplaint: 'không ho', patientNote: 'tiểu buốt' });
    expect(result.suggestedDepartmentCode).toBe('P.106');
    expect(result.evidence.find((e) => e.field === 'patientNote')?.assertion).toBe('AFFIRMED');
  });
  it('keeps dictionary IDs unique and normalized aliases owned by one rule', () => {
    expect(new Set(KEYWORD_RULES.map((rule) => rule.id)).size).toBe(KEYWORD_RULES.length);
    const owners = new Map<string, string>();
    for (const rule of KEYWORD_RULES)
      for (const alias of rule.aliases) {
        const normalized = normalizeKeywordText(alias);
        expect(owners.get(normalized) ?? rule.id).toBe(rule.id);
        owners.set(normalized, rule.id);
      }
  });
  it('keeps the machine-readable review dictionary synchronized', () => {
    const dictionary = JSON.parse(
      readFileSync(new URL('../../test/fixtures/pilot-keywords-v1.json', import.meta.url), 'utf8'),
    );
    expect(dictionary.rules).toEqual(KEYWORD_RULES);
  });
  it.each([
    'không phải hồ sơ bệnh nhân thật',
    'khong phai ho so benh nhan that',
    'họ tên',
    'hộ khẩu',
  ])('does not treat administrative wording as cough: %s', (note) => {
    const result = analyzePilotKeywords({ chiefComplaint: 'Ho có đờm', patientNote: note });
    expect(result.reviewReasons).not.toContain('CONTRADICTORY_FINDING');
    expect(result.evidence.filter((item) => item.field === 'patientNote')).toEqual([]);
  });
  it('keeps genuine negated cough alongside administrative wording', () => {
    const result = analyzePilotKeywords({
      chiefComplaint: 'Ho có đờm',
      patientNote: 'Hồ sơ giả lập; không ho',
    });
    expect(result.reviewReasons).toContain('CONTRADICTORY_FINDING');
    expect(result.evidence).toEqual(
      expect.arrayContaining([expect.objectContaining({ alias: 'ho', assertion: 'NEGATED' })]),
    );
  });
});
