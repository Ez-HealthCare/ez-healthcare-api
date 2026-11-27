import { describe, it, expect } from '@jest/globals';
import { vietnameseSymptomName } from './symptom-labels';
import { TriageRule } from './entities/triage-rule.entity';
describe('Vietnamese symptom labels', () => {
  it('translates legacy labels while preserving customized names', () => {
    expect(vietnameseSymptomName('Persistent Epigastric Pain')).toBe('Đau vùng thượng vị kéo dài');
    expect(vietnameseSymptomName('Đau bụng do người quản trị đặt')).toBe(
      'Đau bụng do người quản trị đặt',
    );
  });
  it('localizes loaded legacy rule entities without changing codes', () => {
    const rule = new TriageRule();
    rule.symptomCode = 'SYM_ABDOMINAL_PAIN';
    rule.symptomName = 'Persistent Epigastric Pain';
    rule.localizeLegacyName();
    expect(rule.symptomName).toBe('Đau vùng thượng vị kéo dài');
    expect(rule.symptomCode).toBe('SYM_ABDOMINAL_PAIN');
  });
});
