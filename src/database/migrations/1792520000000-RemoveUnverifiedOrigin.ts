import { MigrationInterface, QueryRunner } from 'typeorm';

export class RemoveUnverifiedOrigin1792520000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    // A single statement keeps the table lock and trigger changes atomic.
    await runner.query(`
      DO $migration$
      BEGIN
        LOCK TABLE users IN ACCESS EXCLUSIVE MODE;
        ALTER TABLE users DISABLE TRIGGER protect_user_account_origin;
        UPDATE users u SET account_origin = 'STAFF', updated_at = now()
        WHERE account_origin = 'UNVERIFIED'
          AND NOT EXISTS (SELECT 1 FROM visits WHERE patient_id = u.id)
          AND (
            (u.role = 'DOCTOR' AND EXISTS (SELECT 1 FROM doctor_schedules WHERE doctor_id = u.id))
            OR (u.role = 'RECEPTIONIST' AND EXISTS (
              SELECT 1 FROM reception_desk_shifts WHERE receptionist_id = u.id
            ))
            OR (u.role = 'NURSE' AND EXISTS (SELECT 1 FROM nurse_desk_shifts WHERE nurse_id = u.id))
          );
        ALTER TABLE users ENABLE TRIGGER protect_user_account_origin;
        IF EXISTS (SELECT 1 FROM users WHERE account_origin = 'UNVERIFIED') THEN
          RAISE EXCEPTION 'Unresolved account origins require manual review';
        END IF;
        ALTER TABLE users ALTER COLUMN account_origin DROP DEFAULT,
          DROP CONSTRAINT users_account_origin_check,
          ADD CONSTRAINT users_account_origin_check CHECK (account_origin IN ('PATIENT','STAFF'));
      END;
      $migration$;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    // Restore the previous domain without undoing verified staff classifications.
    await runner.query(`
      ALTER TABLE users ALTER COLUMN account_origin SET DEFAULT 'UNVERIFIED',
        DROP CONSTRAINT users_account_origin_check,
        ADD CONSTRAINT users_account_origin_check
          CHECK (account_origin IN ('PATIENT','STAFF','UNVERIFIED'));
    `);
  }
}
