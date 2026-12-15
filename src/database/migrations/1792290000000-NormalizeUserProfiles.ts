import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeUserProfiles1792290000000 implements MigrationInterface {
  name = 'NormalizeUserProfiles1792290000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Profile normalization requires a transaction.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    // Stop for unknown values. Never invent a name or infer gender from pregnancy/name.
    const [invalid] = await runner.query(
      `SELECT count(*)::int count FROM users WHERE name IS NULL OR length(btrim(name))=0 OR (gender IS NOT NULL AND upper(btrim(gender)) NOT IN ('MALE','FEMALE','NAM','NỮ'))`,
    );
    if (invalid.count)
      throw new Error('Some profiles need explicit name/gender correction before migration.');
    // Check both candidate indexes against their UNIQUE constraint-owned replacement.
    for (const [index, column] of [
      ['idx_users_email', 'email'],
      ['idx_users_national_id', 'nationalId'],
    ]) {
      const replacements = await runner.query(
        `SELECT i.indexrelid::regclass::text name FROM pg_index i JOIN pg_constraint c ON c.conindid=i.indexrelid JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_am am ON am.oid=(SELECT relam FROM pg_class WHERE oid=i.indexrelid) JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=i.indkey[0] WHERE n.nspname='public' AND t.relname='users' AND c.contype='u' AND i.indisunique AND i.indisvalid AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree' AND a.attname=$1`,
        [column],
      );
      const candidates = await runner.query(
        `SELECT pg_get_indexdef(i.indexrelid) definition FROM pg_index i WHERE i.indexrelid=to_regclass($1) AND i.indrelid='public.users'::regclass AND NOT i.indisunique AND i.indisvalid AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conindid=i.indexrelid) AND (SELECT attname FROM pg_attribute WHERE attrelid=i.indrelid AND attnum=i.indkey[0])=$2`,
        ['public.' + index, column],
      );
      if (!replacements.length || candidates.length !== 1)
        throw new Error('Index equivalence check failed: ' + index);
    }
    await runner.query(
      `UPDATE users SET gender=CASE WHEN upper(btrim(gender)) IN ('MALE','NAM') THEN 'MALE' WHEN upper(btrim(gender)) IN ('FEMALE','NỮ') THEN 'FEMALE' ELSE NULL END WHERE gender IS NOT NULL AND gender IS DISTINCT FROM CASE WHEN upper(btrim(gender)) IN ('MALE','NAM') THEN 'MALE' WHEN upper(btrim(gender)) IN ('FEMALE','NỮ') THEN 'FEMALE' ELSE NULL END`,
    );
    await runner.query(
      `ALTER TABLE users ALTER COLUMN name SET NOT NULL, ADD CONSTRAINT ck_users_name_present CHECK(length(btrim(name))>0), ADD CONSTRAINT ck_users_gender_canonical CHECK(gender IS NULL OR gender IN ('MALE','FEMALE')), ADD CONSTRAINT ck_users_pregnancy_gender CHECK(NOT "isPregnant" OR (gender IS NOT NULL AND gender='FEMALE'))`,
    );
    await runner.query(`ALTER TABLE visits ADD COLUMN clinical_snapshot jsonb`);
    await runner.query(
      `ALTER TABLE visits ADD CONSTRAINT ck_visits_clinical_snapshot CHECK(clinical_snapshot IS NULL OR (jsonb_typeof(clinical_snapshot)='object' AND clinical_snapshot ?& ARRAY['version','capturedAt','source','allergies','isPregnant'] AND clinical_snapshot->>'version'='1' AND clinical_snapshot->>'source' IN ('PATIENT_PROFILE','NURSE_REVIEW') AND jsonb_typeof(clinical_snapshot->'capturedAt')='string' AND length(clinical_snapshot->>'capturedAt')>0 AND jsonb_typeof(clinical_snapshot->'allergies') IN ('array','null') AND jsonb_typeof(clinical_snapshot->'isPregnant') IN ('boolean','null')))`,
    );
    // No historical backfill: today's user profile cannot establish past clinical facts.
    await runner.query(`DROP INDEX public.idx_users_email`);
    await runner.query(`DROP INDEX public.idx_users_national_id`);
  }
  async down(runner: QueryRunner): Promise<void> {
    const [snapshot] = await runner.query(
      'SELECT count(*)::int count FROM visits WHERE clinical_snapshot IS NOT NULL',
    );
    if (snapshot.count) throw new Error('Back up visit snapshots before reverting this migration.');
    await runner.query('CREATE INDEX idx_users_email ON public.users(email)');
    await runner.query('CREATE INDEX idx_users_national_id ON public.users("nationalId")');
    await runner.query('ALTER TABLE visits DROP COLUMN clinical_snapshot');
    await runner.query(
      'ALTER TABLE users DROP CONSTRAINT ck_users_name_present, DROP CONSTRAINT ck_users_gender_canonical, DROP CONSTRAINT ck_users_pregnancy_gender, ALTER COLUMN name DROP NOT NULL',
    );
  }
}
