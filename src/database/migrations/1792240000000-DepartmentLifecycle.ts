import { MigrationInterface, QueryRunner } from 'typeorm';
export class DepartmentLifecycle1792240000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE departments ADD COLUMN archived_at timestamptz;
      ALTER TABLE departments ADD CONSTRAINT department_archive_inactive CHECK (archived_at IS NULL OR "isActive"=false);
      CREATE FUNCTION require_operating_department(room_id uuid) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE enabled boolean;
      BEGIN
        IF room_id IS NULL THEN RETURN; END IF;
        SELECT ("isActive" AND archived_at IS NULL) INTO enabled FROM departments WHERE id=room_id FOR SHARE;
        IF enabled IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'Phòng đang tạm dừng hoặc đã lưu trữ; không nhận công việc mới.' USING ERRCODE='23514', CONSTRAINT='department_available';
        END IF;
      END $$;
      CREATE FUNCTION guard_operating_department() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_TABLE_NAME='visits' THEN
          IF TG_OP='INSERT' THEN
            PERFORM require_operating_department(NEW.initial_department_id);
            PERFORM require_operating_department(NEW.current_department_id);
          ELSE
            IF NEW.initial_department_id IS DISTINCT FROM OLD.initial_department_id THEN PERFORM require_operating_department(NEW.initial_department_id); END IF;
            IF NEW.current_department_id IS DISTINCT FROM OLD.current_department_id THEN PERFORM require_operating_department(NEW.current_department_id); END IF;
          END IF;
        ELSE
          IF TG_OP='INSERT' THEN PERFORM require_operating_department(NEW.department_id);
          ELSIF NEW.department_id IS DISTINCT FROM OLD.department_id THEN PERFORM require_operating_department(NEW.department_id); END IF;
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER department_schedule_guard BEFORE INSERT OR UPDATE ON doctor_schedules FOR EACH ROW EXECUTE FUNCTION guard_operating_department();
      CREATE TRIGGER department_step_guard BEFORE INSERT OR UPDATE ON visit_steps FOR EACH ROW EXECUTE FUNCTION guard_operating_department();
      CREATE TRIGGER department_visit_guard BEFORE INSERT OR UPDATE ON visits FOR EACH ROW EXECUTE FUNCTION guard_operating_department();`);
  }
  async down(runner: QueryRunner) {
    await runner.query(`DROP TRIGGER department_schedule_guard ON doctor_schedules;
      DROP TRIGGER department_step_guard ON visit_steps; DROP TRIGGER department_visit_guard ON visits;
      DROP FUNCTION guard_operating_department(); DROP FUNCTION require_operating_department(uuid);
      ALTER TABLE departments DROP CONSTRAINT department_archive_inactive; ALTER TABLE departments DROP COLUMN archived_at;`);
  }
}
