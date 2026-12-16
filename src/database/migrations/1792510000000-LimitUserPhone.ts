import { MigrationInterface, QueryRunner } from 'typeorm';

export class LimitUserPhone1792510000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query('ALTER TABLE users ALTER COLUMN phone TYPE varchar(10)');
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('ALTER TABLE users ALTER COLUMN phone TYPE varchar(30)');
  }
}
