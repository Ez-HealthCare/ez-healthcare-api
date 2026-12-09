import assert from 'node:assert/strict';
import { DataSource } from 'typeorm';
import { PilotConsultationMapping1792260000000 } from '../dist/database/migrations/1792260000000-PilotConsultationMapping.js';
import { recommendSymptoms } from '../dist/visit/symptom-workflow.js';
import { PILOT_ROUTING_RULES } from '../dist/triage/pilot-mapping.js';
const port = Number(process.env.PILOT_QA_PORT);
assert(
  Number.isInteger(port) && port > 1024,
  'Set PILOT_QA_PORT to the isolated Docker database port',
);
const db = new DataSource({
  type: 'postgres',
  host: '127.0.0.1',
  port,
  username: 'pilot_qa',
  password: 'pilot_qa_only',
  database: 'pilot_mapping_qa',
  entities: [],
  synchronize: false,
  logging: false,
});
const checks = [];
await db.initialize();
const runner = db.createQueryRunner();
await runner.connect();
async function tx(fn) {
  await runner.startTransaction();
  try {
    const r = await fn();
    await runner.commitTransaction();
    return r;
  } catch (e) {
    await runner.rollbackTransaction();
    throw e;
  }
}
const migration = new PilotConsultationMapping1792260000000();
try {
  const [{ count }] = await db.query(
    "SELECT count(*)::int count FROM information_schema.tables WHERE table_schema='public'",
  );
  assert.equal(count, 0, 'This runner only initializes a fresh disposable database');
  await db.query(`CREATE TABLE departments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),code varchar UNIQUE,"roomType" varchar,"isActive" boolean DEFAULT true,archived_at timestamptz);
 CREATE TABLE triage_rules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),"symptomCode" varchar(50) UNIQUE,"symptomName" varchar(255),target_department_id uuid REFERENCES departments(id),"isRedFlag" boolean DEFAULT false,"priorityWeight" int DEFAULT 1,"contraindicationTags" text[]);
 CREATE TABLE audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz DEFAULT now(),action varchar(50),actor_role varchar(50),target_entity_type varchar(50),target_entity_id uuid,metadata jsonb);
 INSERT INTO departments(code,"roomType") VALUES ('P.103','CONSULTATION'),('P.105','CONSULTATION'),('P.106','CONSULTATION'),('P.102','CONSULTATION'),('P.203','LABORATORY'),('P.302','LABORATORY');
 INSERT INTO triage_rules("symptomCode","symptomName",target_department_id,"priorityWeight","contraindicationTags") SELECT 'SYM_COUGH_CHEST','Ho có đờm kèm tức ngực',id,1,ARRAY['PREGNANCY'] FROM departments WHERE code='P.302';
 INSERT INTO triage_rules("symptomCode","symptomName",target_department_id,"priorityWeight") SELECT 'SYM_DYSURIA','Tiểu buốt và tiểu nhiều lần',id,1 FROM departments WHERE code='P.203';`);
  const before = await db.query('SELECT * FROM triage_rules ORDER BY "symptomCode"');
  await tx(() => migration.up(runner));
  const mapped = await db.query(
    `SELECT r.*,json_build_object('code',d.code,'name',d.code,'roomType',d."roomType",'isActive',d."isActive",'archivedAt',d.archived_at) AS "targetDepartment" FROM triage_rules r JOIN departments d ON d.id=r.target_department_id ORDER BY r."symptomCode"`,
  );
  assert.equal(mapped.length, 6);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM audit_logs WHERE action='MIGRATE_PILOT_MAPPING_V1'",
      )
    )[0].n,
    6,
  );
  for (const rule of PILOT_ROUTING_RULES)
    assert.equal(
      mapped.find((r) => r.symptomCode === rule.symptomCode).targetDepartment.code,
      rule.targetDeptCode,
    );
  for (const row of before)
    assert.equal(mapped.find((r) => r.symptomCode === row.symptomCode).id, row.id);
  checks.push(
    'up preserves legacy IDs, creates four rules, remaps two known seed rules and records six before/after audits',
  );
  for (const code of ['SYM_COUGH_CHEST', 'SYM_PROLONGED_COUGH', 'SYM_BP_RECHECK', 'SYM_FLANK_PAIN'])
    assert.equal(recommendSymptoms([code], mapped).status, 'RECOMMENDED');
  checks.push(
    'actual SQL rows feed the production recommendation engine for all four pilot diseases',
  );
  await tx(() => migration.up(runner));
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM audit_logs WHERE action='MIGRATE_PILOT_MAPPING_V1'",
      )
    )[0].n,
    6,
  );
  checks.push('up replay is idempotent and does not duplicate audit effects');
  await db.query('UPDATE triage_rules SET "priorityWeight"=9 WHERE "symptomCode"=$1', [
    'SYM_BP_RECHECK',
  ]);
  await assert.rejects(
    tx(() => migration.down(runner)),
    /changed after rollout/,
  );
  assert.equal((await db.query('SELECT count(*)::int n FROM triage_rules'))[0].n, 6);
  checks.push('rollback refuses to overwrite a later Admin edit, transaction remains intact');
  await db.query('UPDATE triage_rules SET "priorityWeight"=1 WHERE "symptomCode"=$1', [
    'SYM_BP_RECHECK',
  ]);
  await tx(() => migration.down(runner));
  const restored = await db.query('SELECT * FROM triage_rules ORDER BY "symptomCode"');
  assert.equal(restored.length, 2);
  for (let i = 0; i < 2; i++)
    for (const key of [
      'id',
      'symptomCode',
      'symptomName',
      'target_department_id',
      'priorityWeight',
    ])
      assert.deepEqual(restored[i][key], before[i][key]);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM audit_logs WHERE action='ROLLBACK_PILOT_MAPPING_V1'",
      )
    )[0].n,
    6,
  );
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM audit_logs WHERE action='MIGRATE_PILOT_MAPPING_V1'",
      )
    )[0].n,
    6,
  );
  checks.push('down restores original fields and retains rollout plus compensating audit records');
  await db.query(
    `INSERT INTO triage_rules("symptomCode","symptomName",target_department_id,"priorityWeight") SELECT 'SYM_BP_RECHECK','Quy tắc nội bộ do Admin tùy chỉnh',id,7 FROM departments WHERE code='P.102'`,
  );
  await tx(() => migration.up(runner));
  const [custom] = await db.query(
    'SELECT "symptomName","priorityWeight" FROM triage_rules WHERE "symptomCode"=$1',
    ['SYM_BP_RECHECK'],
  );
  assert.equal(custom.priorityWeight, 7);
  assert.equal(custom.symptomName, 'Quy tắc nội bộ do Admin tùy chỉnh');
  await tx(() => migration.down(runner));
  assert.equal((await db.query('SELECT count(*)::int n FROM triage_rules'))[0].n, 3);
  checks.push('pre-existing custom rule is skipped and survives both rollout and rollback');
  await runner.startTransaction();
  await runner.query("DELETE FROM departments WHERE code='P.106'");
  await assert.rejects(migration.up(runner), /requires P.103/);
  await runner.rollbackTransaction();
  assert.equal((await db.query('SELECT count(*)::int n FROM departments'))[0].n, 6);
  checks.push('missing required clinic aborts rather than creating a room or partial mapping');
  await runner.startTransaction();
  await runner.query('DELETE FROM triage_rules');
  await runner.query('DELETE FROM departments');
  await migration.up(runner);
  await runner.rollbackTransaction();
  checks.push('empty schema migration is safe before canonical seed on a fresh installation');
  process.stdout.write(
    JSON.stringify({ database: 'pilot_mapping_qa', checksPassed: checks.length, checks }, null, 2) +
      '\n',
  );
} finally {
  await runner.release();
  await db.destroy();
}
