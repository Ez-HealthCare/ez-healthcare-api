import type { MigrationInterface, QueryRunner } from 'typeorm';
export class DiagnosticServiceSnapshot1792470000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE visit_steps ADD COLUMN service_code varchar(64), ADD COLUMN service_name varchar(255), ADD CONSTRAINT ck_step_service_pair CHECK ((service_code IS NULL AND service_name IS NULL) OR (NOT "isReExam" AND service_code IS NOT NULL AND service_name IS NOT NULL AND length(btrim(service_code)) > 0 AND length(btrim(service_name)) > 0))`,
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE visit_steps DROP CONSTRAINT ck_step_service_pair, DROP COLUMN service_name, DROP COLUMN service_code`,
    );
  }
}
