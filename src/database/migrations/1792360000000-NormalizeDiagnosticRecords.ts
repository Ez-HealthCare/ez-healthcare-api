import { MigrationInterface, QueryRunner } from 'typeorm';

const checks = [
  ['visit_steps', 'ck_visit_steps_sequence_positive', `"sequenceOrder" > 0`],
  [
    'visit_steps',
    'ck_visit_steps_not_self',
    `prerequisite_step_id IS NULL OR prerequisite_step_id <> id`,
  ],
  ['paraclinical_results', 'ck_paraclinical_service_present', `length(btrim("serviceName")) > 0`],
  [
    'paraclinical_results',
    'ck_paraclinical_values_object',
    `"quantitativeValues" IS NULL OR jsonb_typeof("quantitativeValues") = 'object'`,
  ],
  [
    'paraclinical_results',
    'ck_paraclinical_panic_details',
    `NOT "isPanicValue" OR length(btrim(COALESCE("panicAlertDetails", ''))) > 0`,
  ],
  [
    'paraclinical_results',
    'ck_paraclinical_approved_content',
    `"approvedAt" IS NULL OR length(btrim(COALESCE(findings, ''))) > 0 OR length(btrim(COALESCE("resultSummary", ''))) > 0 OR COALESCE("quantitativeValues" <> '{}'::jsonb, false)`,
  ],
] as const;
const indexes = [
  ['visit_orders', 'idx_visit_orders_visit_id', 'visit_id'],
  ['paraclinical_results', 'idx_paraclinical_step_id', 'step_id'],
] as const;

export class NormalizeDiagnosticRecords1792360000000 implements MigrationInterface {
  name = 'NormalizeDiagnosticRecords1792360000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Diagnostic normalization requires transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query(
      'LOCK TABLE visit_orders,visit_steps,paraclinical_results IN ACCESS EXCLUSIVE MODE',
    );
    for (const [table, name, expression] of checks) {
      const [invalid] = await runner.query(
        `SELECT count(*)::int count FROM ${table} WHERE NOT (${expression})`,
      );
      if (invalid.count)
        throw new Error(`Existing diagnostic records violate ${name}; no records changed.`);
    }
    const [invalidLinks] = await runner.query(`SELECT count(*)::int count FROM visit_steps s
      LEFT JOIN visit_orders o ON o.id=s.order_id
      LEFT JOIN visit_steps p ON p.id=s.prerequisite_step_id
      WHERE (s.order_id IS NOT NULL AND (o.id IS NULL OR o.visit_id<>s.visit_id))
         OR (s.prerequisite_step_id IS NOT NULL AND (p.id IS NULL OR p.visit_id<>s.visit_id))`);
    if (invalidLinks.count)
      throw new Error('Cross-visit diagnostic references require explicit correction.');
    const [cycles] = await runner.query(`WITH RECURSIVE chain AS (
      SELECT id,prerequisite_step_id,ARRAY[id] path,false cycle FROM visit_steps
      UNION ALL
      SELECT p.id,p.prerequisite_step_id,c.path||p.id,p.id=ANY(c.path)
      FROM chain c JOIN visit_steps p ON p.id=c.prerequisite_step_id WHERE NOT c.cycle
    ) SELECT count(*)::int count FROM chain WHERE cycle`);
    if (cycles.count)
      throw new Error('Diagnostic prerequisite cycles require explicit correction.');
    for (const [table, , column] of indexes) {
      const [unique] = await runner.query(
        `SELECT count(*)::int count FROM pg_index i
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname=$2
        WHERE i.indrelid=$1::regclass AND i.indisunique AND i.indisvalid
          AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnatts=1 AND i.indkey[0]=a.attnum`,
        [table, column],
      );
      if (!unique.count) throw new Error('Expected diagnostic unique index is missing.');
    }
    for (const [table, name, expression] of checks)
      await runner.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expression})`);
  }
  async down(runner: QueryRunner): Promise<void> {
    for (const [table, name] of [...checks].reverse())
      await runner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
  }
}
