import { MigrationInterface, QueryRunner } from 'typeorm';
export class VietnameseSymptomNames1792230000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    for (const [oldName, newName] of [
      ['High Fever > 38.5°C with Chills', 'Sốt cao trên 38,5°C kèm rét run'],
      ['Persistent Epigastric Pain', 'Đau vùng thượng vị kéo dài'],
      ['Productive Cough with Chest Tightness', 'Ho có đờm kèm tức ngực'],
      ['Painful Urination and Urinary Frequency', 'Tiểu buốt và tiểu nhiều lần'],
      [
        'Acute Crushing Chest Pain, Suspected Myocardial Infarction',
        'Đau ngực dữ dội cấp tính, nghi nhồi máu cơ tim',
      ],
      ['Acute Respiratory Failure with SpO2 < 90%', 'Suy hô hấp cấp với SpO₂ dưới 90%'],
    ]) {
      await runner.query('UPDATE triage_rules SET "symptomName"=$1 WHERE "symptomName"=$2', [
        newName,
        oldName,
      ]);
    }
  }
  async down() {
    /* Keep Vietnamese names: reverting labels could overwrite subsequent edits. */
  }
}
