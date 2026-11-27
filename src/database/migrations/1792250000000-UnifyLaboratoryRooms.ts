import { MigrationInterface, QueryRunner } from 'typeorm';

export class UnifyLaboratoryRooms1792250000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    // Preserve every room identifier, name, archive state and historical relation.
    await runner.query(
      `UPDATE departments SET "roomType" = 'LABORATORY' WHERE "roomType"::text IN ('IMAGING', 'PARACLINICAL')`,
    );
    await runner.query(
      `ALTER TABLE departments ADD CONSTRAINT departments_canonical_room_type CHECK ("roomType"::text IN ('RECEPTION', 'TRIAGE', 'CONSULTATION', 'LABORATORY', 'EMERGENCY'))`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE departments DROP CONSTRAINT departments_canonical_room_type`);
    // A merged category cannot be split reliably. Restore a backup to recover original types.
  }
}
