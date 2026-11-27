import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVisitDeclarations1792200000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE visits ADD COLUMN patient_declaration jsonb,
      ADD COLUMN nurse_declaration jsonb,
      ADD COLUMN triage_nurse_id uuid REFERENCES users(id)`);
  }
  async down(runner: QueryRunner) {
    await runner.query(
      'ALTER TABLE visits DROP COLUMN triage_nurse_id, DROP COLUMN nurse_declaration, DROP COLUMN patient_declaration',
    );
  }
}
