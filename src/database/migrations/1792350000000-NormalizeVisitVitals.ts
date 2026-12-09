import { MigrationInterface, QueryRunner } from 'typeorm';

const checks = [
  ['ck_visit_vitals_systolic', `"bloodPressureSystolic" BETWEEN 40 AND 260`],
  ['ck_visit_vitals_diastolic', `"bloodPressureDiastolic" BETWEEN 30 AND 160`],
  ['ck_visit_vitals_heart_rate', `"heartRate" BETWEEN 30 AND 240`],
  ['ck_visit_vitals_temperature', `temperature BETWEEN 34 AND 43`],
  ['ck_visit_vitals_spo2', `spo2 BETWEEN 50 AND 100`],
  ['ck_visit_vitals_respiratory_rate', `"respiratoryRate" BETWEEN 8 AND 60`],
  ['ck_visit_vitals_weight', `weight_kg IS NULL OR weight_kg BETWEEN 0.5 AND 500`],
  ['ck_visit_vitals_height', `height_cm IS NULL OR height_cm BETWEEN 20 AND 280`],
  ['ck_visit_vitals_news_score', `news2_score >= 0`],
  ['ck_visit_vitals_news_risk', `news2_risk IN ('LOW','LOW_MEDIUM','MEDIUM','HIGH')`],
] as const;

export class NormalizeVisitVitals1792350000000 implements MigrationInterface {
  name = 'NormalizeVisitVitals1792350000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Vital normalization requires a transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE visit_vitals IN ACCESS EXCLUSIVE MODE');
    for (const [name, expression] of checks) {
      const [invalid] = await runner.query(
        `SELECT count(*)::int count FROM visit_vitals WHERE NOT (${expression})`,
      );
      if (invalid.count > 0)
        throw new Error(`Existing vitals violate ${name}; no clinical values were changed.`);
    }
    const [unique] = await runner.query(`
      SELECT count(*)::int count FROM pg_index i
      JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='visit_id'
      WHERE i.indrelid='visit_vitals'::regclass AND i.indisunique AND i.indisvalid
        AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnatts=1 AND i.indkey[0]=a.attnum
    `);
    if (!unique.count) throw new Error('Expected unique visit_id index is missing.');
    const [index] = await runner.query(`
      SELECT pg_get_indexdef(to_regclass('public.idx_visit_vitals_visit_id')) definition
    `);
    if (
      index.definition !==
      'CREATE INDEX idx_visit_vitals_visit_id ON public.visit_vitals USING btree (visit_id)'
    )
      throw new Error('Unexpected vital visit index definition; inspect before dropping.');
    for (const [name, expression] of checks)
      await runner.query(`ALTER TABLE visit_vitals ADD CONSTRAINT ${name} CHECK (${expression})`);
    await runner.query('DROP INDEX public.idx_visit_vitals_visit_id');
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('CREATE INDEX idx_visit_vitals_visit_id ON visit_vitals(visit_id)');
    for (const [name] of [...checks].reverse())
      await runner.query(`ALTER TABLE visit_vitals DROP CONSTRAINT ${name}`);
  }
}
