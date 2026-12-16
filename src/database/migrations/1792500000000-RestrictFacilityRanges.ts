import { MigrationInterface, QueryRunner } from 'typeorm';

export class RestrictFacilityRanges1792500000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE users ALTER COLUMN "nationalId" TYPE varchar(12);
      ALTER TABLE departments DROP CONSTRAINT ck_departments_floor_range,
        ADD CONSTRAINT ck_departments_floor_range CHECK (floor BETWEEN 0 AND 5);
      ALTER TABLE service_points DROP CONSTRAINT ck_service_point_code,
        ADD CONSTRAINT ck_service_point_code CHECK (code ~ '^(0[1-9]|10)$');
      ALTER TABLE reception_desk_shifts DROP CONSTRAINT reception_desk_shifts_desk_code_check,
        ADD CONSTRAINT reception_desk_shifts_desk_code_check CHECK (desk_code ~ '^(0[1-9]|10)$');
    `);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE users ALTER COLUMN "nationalId" TYPE varchar(20);
      ALTER TABLE departments DROP CONSTRAINT ck_departments_floor_range,
        ADD CONSTRAINT ck_departments_floor_range CHECK (floor BETWEEN 0 AND 20);
      ALTER TABLE service_points DROP CONSTRAINT ck_service_point_code,
        ADD CONSTRAINT ck_service_point_code CHECK (code ~ '^(0[1-9]|[1-9][0-9])$');
      ALTER TABLE reception_desk_shifts DROP CONSTRAINT reception_desk_shifts_desk_code_check,
        ADD CONSTRAINT reception_desk_shifts_desk_code_check CHECK (desk_code ~ '^(0[1-9]|[1-9][0-9])$');
    `);
  }
}
