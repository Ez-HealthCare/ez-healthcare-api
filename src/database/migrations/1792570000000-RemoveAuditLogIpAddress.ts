import { MigrationInterface, QueryRunner } from 'typeorm';

export class RemoveAuditLogIpAddress1792570000000 implements MigrationInterface {
  name = 'RemoveAuditLogIpAddress1792570000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "audit_logs" DROP COLUMN IF EXISTS "ip_address"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "ip_address" inet`);
  }
}
