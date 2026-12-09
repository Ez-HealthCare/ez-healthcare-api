import { MigrationInterface, QueryRunner } from 'typeorm';

const checks = [
  ['prescriptions', 'ck_prescriptions_code_present', `length(btrim("icd10Code")) > 0`],
  ['prescriptions', 'ck_prescriptions_name_present', `length(btrim("icd10Name")) > 0`],
  [
    'prescriptions',
    'ck_prescriptions_signature_present',
    `"digitalSignature" IS NULL OR length(btrim("digitalSignature")) > 0`,
  ],
  [
    'prescriptions',
    'ck_prescriptions_revisit_finite',
    `"revisitDate" IS NULL OR isfinite("revisitDate")`,
  ],
  ['prescription_items', 'ck_prescription_items_medication', `length(btrim("medicationName")) > 0`],
  ['prescription_items', 'ck_prescription_items_dosage', `length(btrim(dosage)) > 0`],
  ['prescription_items', 'ck_prescription_items_route', `length(btrim(route)) > 0`],
  ['prescription_items', 'ck_prescription_items_frequency', `length(btrim(frequency)) > 0`],
  ['prescription_items', 'ck_prescription_items_duration', `"durationDays" > 0`],
  ['prescription_items', 'ck_prescription_items_quantity', `quantity > 0`],
] as const;

export class NormalizePrescriptions1792370000000 implements MigrationInterface {
  name = 'NormalizePrescriptions1792370000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Prescription normalization requires transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE prescriptions,prescription_items IN ACCESS EXCLUSIVE MODE');
    for (const [table, name, expression] of checks) {
      const [invalid] = await runner.query(
        `SELECT count(*)::int count FROM ${table} WHERE NOT (${expression})`,
      );
      if (invalid.count)
        throw new Error(`Existing prescriptions violate ${name}; no medical data changed.`);
    }
    const [unique] = await runner.query(`SELECT count(*)::int count FROM pg_index i
      JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='visit_id'
      WHERE i.indrelid='prescriptions'::regclass AND i.indisunique AND i.indisvalid
        AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnatts=1 AND i.indkey[0]=a.attnum`);
    if (!unique.count) throw new Error('Expected unique prescription per visit is missing.');
    const [index] = await runner.query(
      `SELECT to_regclass('public.idx_prescription_items_prescription_id') existing`,
    );
    if (index.existing)
      throw new Error('Prescription item index already exists; inspect schema before applying.');
    for (const [table, name, expression] of checks)
      await runner.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expression})`);
    await runner.query(
      'CREATE INDEX idx_prescription_items_prescription_id ON prescription_items(prescription_id)',
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP INDEX public.idx_prescription_items_prescription_id');
    for (const [table, name] of [...checks].reverse())
      await runner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
  }
}
