import { MigrationInterface, QueryRunner } from 'typeorm';

const checks = [
  [
    'triage_rules',
    'ck_triage_code_canonical',
    `length(btrim("symptomCode")) > 0 AND "symptomCode" = upper(btrim("symptomCode"))`,
  ],
  ['triage_rules', 'ck_triage_name_present', `length(btrim("symptomName")) > 0`],
  ['triage_rules', 'ck_triage_priority_range', `"priorityWeight" BETWEEN 1 AND 10`],
  [
    'triage_rules',
    'ck_triage_tags_elements',
    `"contraindicationTags" IS NULL OR (array_position("contraindicationTags", NULL) IS NULL AND array_position("contraindicationTags", '') IS NULL)`,
  ],
  [
    'system_configs',
    'ck_system_config_key_present',
    `length(btrim("configKey")) > 0 AND "configKey" = btrim("configKey")`,
  ],
  ['system_configs', 'ck_system_config_value_present', `length(btrim("configValue")) > 0`],
  ['system_configs', 'ck_system_config_version_positive', `version > 0`],
] as const;
const indexes = [
  ['triage_rules', 'idx_triage_rules_symptom_code', 'symptomCode'],
  ['system_configs', 'idx_system_configs_key', 'configKey'],
] as const;
export class NormalizeRulesAndConfigs1792380000000 implements MigrationInterface {
  name = 'NormalizeRulesAndConfigs1792380000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Rules/config normalization requires transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE triage_rules,system_configs IN ACCESS EXCLUSIVE MODE');
    for (const [table, name, expression] of checks) {
      const [invalid] = await runner.query(
        `SELECT count(*)::int count FROM ${table} WHERE NOT (${expression})`,
      );
      if (invalid.count)
        throw new Error(`Existing values violate ${name}; no mappings/config values were changed.`);
    }
    for (const [table, index, column] of indexes) {
      const [unique] = await runner.query(
        `SELECT count(*)::int count FROM pg_index i
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname=$2
        WHERE i.indrelid=$1::regclass AND i.indisunique AND i.indisvalid
          AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnatts=1 AND i.indkey[0]=a.attnum`,
        [table, column],
      );
      const [actual] = await runner.query('SELECT pg_get_indexdef(to_regclass($1)) definition', [
        'public.' + index,
      ]);
      if (
        !unique.count ||
        actual.definition !== `CREATE INDEX ${index} ON public.${table} USING btree ("${column}")`
      )
        throw new Error('Unexpected rule/config indexes; inspect before removal.');
    }
    for (const [table, name, expression] of checks)
      await runner.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expression})`);
    for (const [, index] of indexes) await runner.query(`DROP INDEX public.${index}`);
  }
  async down(runner: QueryRunner): Promise<void> {
    for (const [table, index, column] of indexes)
      await runner.query(`CREATE INDEX ${index} ON ${table}("${column}")`);
    for (const [table, name] of [...checks].reverse())
      await runner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
  }
}
