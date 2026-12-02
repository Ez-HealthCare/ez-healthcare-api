/** Translate known legacy seed labels only; preserve locally configured clinical wording. */
const LEGACY_SYMPTOM_NAMES: Record<string, string> = {
  'High Fever > 38.5°C with Chills': 'Sốt cao trên 38,5°C kèm rét run',
  'Persistent Epigastric Pain': 'Đau vùng thượng vị kéo dài',
  'Productive Cough with Chest Tightness': 'Ho có đờm kèm tức ngực',
  'Painful Urination and Urinary Frequency': 'Tiểu buốt và tiểu nhiều lần',
  'Acute Crushing Chest Pain, Suspected Myocardial Infarction':
    'Đau ngực dữ dội cấp tính, nghi nhồi máu cơ tim',
  'Acute Respiratory Failure with SpO2 < 90%': 'Suy hô hấp cấp với SpO₂ dưới 90%',
};
export function vietnameseSymptomName(name: string): string {
  return LEGACY_SYMPTOM_NAMES[name] ?? name;
}
