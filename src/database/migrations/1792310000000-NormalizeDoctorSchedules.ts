import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeDoctorSchedules1792310000000 implements MigrationInterface {
  name = 'NormalizeDoctorSchedules1792310000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Schedule normalization requires a transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    const [invalid] = await runner.query(
      `SELECT count(*)::int count FROM doctor_schedules WHERE "slotDurationMin"<=0 OR "maxQuota"<=0 OR "allocatedCount"<>0`,
    );
    if (invalid.count)
      throw new Error('Correct invalid limits or audit nonzero stored counters before removal.');
    await runner.query(
      `ALTER TABLE doctor_schedules ADD CONSTRAINT ck_doctor_schedule_duration_positive CHECK("slotDurationMin">0), ADD CONSTRAINT ck_doctor_schedule_quota_positive CHECK("maxQuota">0)`,
    );
    // RESTRICT aborts if an unknown view/constraint depends on the obsolete counter.
    await runner.query('ALTER TABLE doctor_schedules DROP COLUMN "allocatedCount" RESTRICT');
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      'ALTER TABLE doctor_schedules ADD COLUMN "allocatedCount" int NOT NULL DEFAULT 0',
    );
    await runner.query(
      'ALTER TABLE doctor_schedules DROP CONSTRAINT ck_doctor_schedule_duration_positive, DROP CONSTRAINT ck_doctor_schedule_quota_positive',
    );
  }
}
