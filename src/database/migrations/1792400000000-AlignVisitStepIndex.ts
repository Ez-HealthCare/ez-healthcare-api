import { MigrationInterface, QueryRunner } from 'typeorm';

export class AlignVisitStepIndex1792400000000 implements MigrationInterface {
  name = 'AlignVisitStepIndex1792400000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Index alignment requires transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    const [existing] = await runner.query(
      `SELECT to_regclass('public.idx_visit_steps_visit_id') existing`,
    );
    if (existing.existing)
      throw new Error('Visit step index already exists; inspect schema before applying.');
    await runner.query('CREATE INDEX idx_visit_steps_visit_id ON visit_steps(visit_id)');
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP INDEX public.idx_visit_steps_visit_id');
  }
}
