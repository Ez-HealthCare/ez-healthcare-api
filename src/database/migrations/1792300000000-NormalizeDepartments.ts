import { MigrationInterface, QueryRunner } from 'typeorm';

const LEGACY_NAMES: Record<string, string> = {
  'Main Reception & Check-in Hall': 'Khu tiếp nhận và đăng ký khám',
  'General Internal Medicine Clinic': 'Phòng khám Nội tổng quát',
  'Cardiology Consultation Clinic': 'Phòng khám Tim mạch',
  'Abdominal Ultrasound Imaging': 'Phòng siêu âm bụng',
  'Pulmonology Consultation Clinic': 'Phòng khám Hô hấp',
  'Nephrology & Urology Clinic': 'Phòng khám Thận - Tiết niệu',
  'Geriatrics Consultation Clinic': 'Phòng khám Lão khoa',
  'General Surgery Consultation Clinic': 'Phòng khám Ngoại tổng quát',
  'Hematology & Blood Laboratory': 'Phòng xét nghiệm Huyết học',
  'Urinalysis Laboratory': 'Phòng xét nghiệm nước tiểu',
  'Chest X-Ray Imaging Suite': 'Phòng chụp X-quang ngực',
  'Emergency Resuscitation Unit (STAT)': 'Phòng hồi sức cấp cứu',
};

export class NormalizeDepartments1792300000000 implements MigrationInterface {
  name = 'NormalizeDepartments1792300000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Department normalization requires a transaction.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    const [invalid] = await runner.query(
      `SELECT count(*)::int count FROM departments WHERE code IS NULL OR length(btrim(code))=0 OR code<>btrim(code) OR name IS NULL OR length(btrim(name))=0 OR floor IS NULL OR floor<0 OR floor>20 OR "avgServiceTimeMin" IS NULL OR "avgServiceTimeMin"<=0 OR "maxQuotaPerSlot" IS NULL OR "maxQuotaPerSlot"<=0 OR (archived_at IS NOT NULL AND "isActive")`,
    );
    if (invalid.count)
      throw new Error('Existing departments need explicit correction before adding constraints.');
    const replacements = await runner.query(
      `SELECT i.indexrelid::regclass::text FROM pg_index i JOIN pg_constraint c ON c.conindid=i.indexrelid JOIN pg_class t ON t.oid=i.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=i.indkey[0] JOIN pg_class ix ON ix.oid=i.indexrelid JOIN pg_am am ON am.oid=ix.relam WHERE n.nspname='public' AND t.relname='departments' AND c.contype='u' AND i.indisunique AND i.indisvalid AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree' AND a.attname='code'`,
    );
    const candidates = await runner.query(
      `SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN pg_class ix ON ix.oid=i.indexrelid JOIN pg_am am ON am.oid=ix.relam WHERE i.indexrelid=to_regclass('public.idx_departments_code') AND i.indrelid='public.departments'::regclass AND NOT i.indisunique AND i.indisvalid AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree' AND NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conindid=i.indexrelid) AND (SELECT attname FROM pg_attribute WHERE attrelid=i.indrelid AND attnum=i.indkey[0])='code'`,
    );
    if (!replacements.length || candidates.length !== 1)
      throw new Error('Department code index equivalence check failed.');
    for (const [oldName, newName] of Object.entries(LEGACY_NAMES))
      await runner.query('UPDATE departments SET name=$1 WHERE name=$2', [newName, oldName]);
    await runner.query(`ALTER TABLE departments ALTER COLUMN floor SET DEFAULT 0`);
    await runner.query(
      `ALTER TABLE departments ADD CONSTRAINT ck_departments_code_present CHECK (length(btrim("code")) > 0 AND "code" = btrim("code")), ADD CONSTRAINT ck_departments_name_present CHECK (length(btrim("name")) > 0), ADD CONSTRAINT ck_departments_floor_range CHECK ("floor" BETWEEN 0 AND 20), ADD CONSTRAINT ck_departments_service_positive CHECK ("avgServiceTimeMin" > 0), ADD CONSTRAINT ck_departments_quota_positive CHECK ("maxQuotaPerSlot" > 0)`,
    );
    await runner.query('DROP INDEX public.idx_departments_code');
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('CREATE INDEX idx_departments_code ON public.departments(code)');
    await runner.query(`ALTER TABLE departments ALTER COLUMN floor SET DEFAULT 1`);
    await runner.query(
      `ALTER TABLE departments DROP CONSTRAINT ck_departments_code_present, DROP CONSTRAINT ck_departments_name_present, DROP CONSTRAINT ck_departments_floor_range, DROP CONSTRAINT ck_departments_service_positive, DROP CONSTRAINT ck_departments_quota_positive`,
    );
    // Vietnamese labels remain canonical. Restore exact old values from backup only if required.
  }
}
