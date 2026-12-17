import type { MigrationInterface, QueryRunner } from 'typeorm';

export class StaffRoles1792560000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      LOCK TABLE users, staff, patients, departments, doctor_schedules IN ACCESS EXCLUSIVE MODE;
      DO $$ BEGIN
        IF EXISTS(SELECT FROM users u LEFT JOIN patients p ON p.user_id=u.id LEFT JOIN staff s ON s.user_id=u.id
          WHERE (u.role='PATIENT') <> (p.user_id IS NOT NULL) OR (u.role='PATIENT') <> (s.user_id IS NULL))
          THEN RAISE EXCEPTION 'Invalid patient or staff profile ownership'; END IF;
        IF EXISTS(SELECT FROM staff s JOIN users u ON u.id=s.user_id WHERE
          (u.role='DOCTOR' AND u."isActive" AND s.specialty_id IS NULL)
          OR (u.role<>'DOCTOR' AND s.specialty_id IS NOT NULL))
          OR EXISTS(SELECT FROM departments WHERE ("roomType"='CONSULTATION') <> (specialty_id IS NOT NULL))
          THEN RAISE EXCEPTION 'Map staff.specialty_id for doctors and departments.specialty_id for consultation rooms, then rerun migrations'; END IF;
        IF EXISTS(SELECT FROM doctor_schedules ds JOIN staff s ON s.user_id=ds.doctor_id
          JOIN departments d ON d.id=ds.department_id
          WHERE ds."shiftDate" >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
            AND (s.specialty_id IS NULL OR d.specialty_id IS DISTINCT FROM s.specialty_id))
          THEN RAISE EXCEPTION 'Review incompatible current or future doctor schedules'; END IF;
      END $$;

      CREATE TYPE staff_role_enum AS ENUM ('DOCTOR','RECEPTIONIST','NURSE','ADMIN','LAB_TECHNICIAN','EMERGENCY_STAFF');
      ALTER TABLE staff ADD COLUMN role staff_role_enum;
      UPDATE staff s SET role=u.role::text::staff_role_enum FROM users u WHERE u.id=s.user_id;
      ALTER TABLE staff ALTER COLUMN role SET NOT NULL,
        ADD CONSTRAINT staff_doctor_specialty CHECK (role='DOCTOR' OR specialty_id IS NULL);
      ALTER TABLE departments ADD CONSTRAINT consultation_specialty
        CHECK (("roomType"='CONSULTATION') = (specialty_id IS NOT NULL));

      DROP TRIGGER create_user_profile ON users;
      DROP TRIGGER protect_user_group ON users;
      DROP TRIGGER protect_patient ON patients;
      DROP TRIGGER protect_staff ON staff;
      DROP TRIGGER protect_nurse_desk_staff ON users;

      ALTER TABLE users DROP COLUMN role;

      CREATE VIEW account_roles AS
        SELECT u.id, u."isActive", u."mustChangePassword",
          CASE WHEN p.user_id IS NOT NULL THEN 'PATIENT' ELSE s.role::text END AS role
        FROM users u LEFT JOIN patients p ON p.user_id=u.id LEFT JOIN staff s ON s.user_id=u.id
        WHERE (p.user_id IS NULL) <> (s.user_id IS NULL);

      CREATE FUNCTION require_user_profile() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS(SELECT FROM users WHERE id=NEW.id) AND NOT EXISTS(SELECT FROM account_roles WHERE id=NEW.id)
          THEN RAISE EXCEPTION 'Exactly one profile is required' USING ERRCODE='23514'; END IF;
        RETURN NULL;
      END $$;
      CREATE CONSTRAINT TRIGGER require_user_profile AFTER INSERT ON users
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_user_profile();

      CREATE FUNCTION protect_profile_membership() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE owner_gender text;
      BEGIN
        IF TG_OP='DELETE' THEN
          IF EXISTS(SELECT FROM users WHERE id=OLD.user_id) THEN RAISE EXCEPTION 'Cannot remove active profile'; END IF;
          RETURN OLD;
        END IF;
        IF TG_OP='UPDATE' AND OLD.user_id<>NEW.user_id THEN RAISE EXCEPTION 'Immutable profile owner'; END IF;
        SELECT gender INTO STRICT owner_gender FROM users WHERE id=NEW.user_id FOR UPDATE;
        IF TG_TABLE_NAME='patients' THEN
          IF EXISTS(SELECT FROM staff WHERE user_id=NEW.user_id) THEN RAISE EXCEPTION 'Profile role mismatch'; END IF;
          IF NEW."isPregnant" AND owner_gender IS DISTINCT FROM 'FEMALE' THEN RAISE EXCEPTION 'Invalid pregnancy flag'; END IF;
        ELSIF EXISTS(SELECT FROM patients WHERE user_id=NEW.user_id) THEN RAISE EXCEPTION 'Profile role mismatch';
        ELSIF NEW.role='DOCTOR' AND NEW.specialty_id IS NULL AND EXISTS(
          SELECT FROM users WHERE id=NEW.user_id AND "isActive")
          THEN RAISE EXCEPTION 'Bác sĩ đang hoạt động cần chuyên khoa' USING ERRCODE='23514';
        ELSIF TG_OP='UPDATE' AND OLD.staff_code IS DISTINCT FROM NEW.staff_code THEN RAISE EXCEPTION 'Immutable staff code';
        END IF;
        RETURN NEW;
      END $$;

      CREATE TRIGGER protect_staff BEFORE INSERT OR UPDATE OR DELETE ON staff FOR EACH ROW EXECUTE FUNCTION protect_profile_membership();
      CREATE TRIGGER protect_patient BEFORE INSERT OR UPDATE OR DELETE ON patients FOR EACH ROW EXECUTE FUNCTION protect_profile_membership();

      CREATE FUNCTION protect_account_work() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE uid uuid; previous_role text; old_active boolean; changed boolean;
      BEGIN
        IF TG_TABLE_NAME='users' THEN
          uid:=OLD.id;
          IF TG_OP='UPDATE' THEN
            IF NEW.gender IS DISTINCT FROM 'FEMALE' AND EXISTS(SELECT FROM patients WHERE user_id=uid AND "isPregnant")
              THEN RAISE EXCEPTION 'Cần cập nhật thai kỳ trước khi đổi giới tính'; END IF;
            IF NEW."isActive" AND NOT OLD."isActive" AND EXISTS(
              SELECT FROM staff s LEFT JOIN specialties sp ON sp.id=s.specialty_id
              WHERE s.user_id=uid AND s.role='DOCTOR' AND sp."isActive" IS NOT TRUE)
              THEN RAISE EXCEPTION 'Gán chuyên khoa trước khi mở khóa bác sĩ' USING ERRCODE='23514'; END IF;
            IF NEW."isActive" OR NOT OLD."isActive" THEN RETURN NEW; END IF;
          END IF;
          old_active:=OLD."isActive";
          SELECT role INTO previous_role FROM staff WHERE user_id=uid;
          changed:=true;
        ELSE
          IF OLD.role=NEW.role AND OLD.specialty_id IS NOT DISTINCT FROM NEW.specialty_id THEN RETURN NEW; END IF;
          uid:=OLD.user_id;
          SELECT "isActive" INTO old_active FROM users WHERE id=uid;
          previous_role:=OLD.role;
          changed:=OLD.role<>NEW.role;
        END IF;
        PERFORM pg_advisory_xact_lock(179222,1);
        IF previous_role='ADMIN' AND old_active AND NOT EXISTS(
          SELECT FROM account_roles WHERE id<>uid AND role='ADMIN' AND "isActive")
          THEN RAISE EXCEPTION 'Phải giữ ít nhất một Admin đang hoạt động'; END IF;
        IF previous_role='NURSE' AND EXISTS(SELECT FROM nurse_desk_shifts s WHERE s.nurse_id=uid AND
          (s.shift_ends_at>now() OR EXISTS(SELECT FROM visits v WHERE v.triage_desk_shift_id=s.id AND v.status='TRIAGE_PENDING')))
          THEN RAISE EXCEPTION 'Nurse has assigned shifts or unfinished patients'; END IF;
        IF previous_role='DOCTOR' AND (EXISTS(SELECT FROM doctor_schedules WHERE doctor_id=uid AND
          "shiftDate">=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
          OR EXISTS(SELECT FROM visits WHERE current_doctor_id=uid AND status NOT IN ('COMPLETED','CANCELLED')))
          THEN RAISE EXCEPTION 'Bác sĩ còn lịch hoặc lượt khám chưa bàn giao'; END IF;
        IF changed AND TG_OP='UPDATE' THEN
          UPDATE auth_sessions SET "revokedAt"=now() WHERE "userId"=uid AND "revokedAt" IS NULL;
        END IF;
        IF TG_OP='DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER protect_user_group BEFORE UPDATE OF gender,"isActive" OR DELETE ON users
        FOR EACH ROW EXECUTE FUNCTION protect_account_work();
      CREATE TRIGGER protect_staff_work BEFORE UPDATE OF role,specialty_id ON staff
        FOR EACH ROW EXECUTE FUNCTION protect_account_work();

      CREATE FUNCTION protect_specialty() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_TABLE_NAME='departments' AND TG_OP='UPDATE' THEN
          PERFORM pg_advisory_xact_lock(179222,1);
          IF NEW.specialty_id IS DISTINCT FROM OLD.specialty_id AND (
            EXISTS(SELECT FROM doctor_schedules WHERE department_id=OLD.id AND "shiftDate">=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
            OR EXISTS(SELECT FROM visits WHERE current_department_id=OLD.id AND status NOT IN ('COMPLETED','CANCELLED')))
            THEN RAISE EXCEPTION 'Phòng còn lịch hoặc lượt khám chưa kết thúc'; END IF;
        END IF;
        IF NEW.specialty_id IS NOT NULL AND NOT EXISTS(SELECT FROM specialties WHERE id=NEW.specialty_id AND "isActive")
          THEN RAISE EXCEPTION 'Chuyên khoa không hoạt động'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER protect_room_specialty BEFORE INSERT OR UPDATE OF specialty_id ON departments
        FOR EACH ROW EXECUTE FUNCTION protect_specialty();
      CREATE TRIGGER protect_doctor_specialty BEFORE INSERT OR UPDATE OF role,specialty_id ON staff
        FOR EACH ROW EXECUTE FUNCTION protect_specialty();
      CREATE FUNCTION check_doctor_specialty() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock(179222,1);
        IF NOT EXISTS(SELECT FROM staff s JOIN specialties sp ON sp.id=s.specialty_id AND sp."isActive"
          JOIN departments d ON d.specialty_id=sp.id WHERE d.id=NEW.department_id AND s.user_id=NEW.doctor_id)
          THEN RAISE EXCEPTION 'Chuyên khoa của bác sĩ không khớp phòng khám' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER check_doctor_specialty BEFORE INSERT OR UPDATE OF doctor_id,department_id ON doctor_schedules
        FOR EACH ROW EXECUTE FUNCTION check_doctor_specialty();
    `);

    await this.switchGuards(q);
  }

  private async switchGuards(q: QueryRunner, rollback = false) {
    const legacy = 'FROM users WHERE ';
    const activated = 'FROM account_roles WHERE NOT "mustChangePassword" AND ';
    const [from, to] = rollback ? [activated, legacy] : [legacy, activated];
    // Preserve the assignment, visit and lab guards, including their existing locks.
    for (const name of [
      'protect_staff_assignment_role',
      'protect_visit_staff_role',
      'protect_lab_execution_owner',
      'protect_nurse_desk_assignment',
    ]) {
      const [{ definition }] = await q.query(
        'SELECT pg_get_functiondef($1::regprocedure) AS definition',
        [name + '()'],
      );
      if (!definition.includes(from)) throw new Error('Unexpected guard: ' + name);
      await q.query(definition.replaceAll(from, to));
    }
  }

  async down(q: QueryRunner) {
    // Keep staff codes and specialty assignments in the preparatory migration.
    await q.query(`
      LOCK TABLE users, staff, patients, departments, doctor_schedules IN ACCESS EXCLUSIVE MODE;
      ALTER TABLE users ADD COLUMN role users_role_enum NOT NULL DEFAULT 'PATIENT';
      UPDATE users u SET role=s.role::text::users_role_enum FROM staff s WHERE s.user_id=u.id;
      DROP TRIGGER check_doctor_specialty ON doctor_schedules;
      DROP FUNCTION check_doctor_specialty();
      DROP TRIGGER protect_room_specialty ON departments;
      DROP TRIGGER protect_doctor_specialty ON staff;
      DROP FUNCTION protect_specialty();
      DROP TRIGGER protect_user_group ON users;
      DROP TRIGGER protect_staff_work ON staff;
      DROP FUNCTION protect_account_work();
      DROP TRIGGER protect_patient ON patients;
      DROP TRIGGER protect_staff ON staff;
      DROP FUNCTION protect_profile_membership();
      DROP TRIGGER require_user_profile ON users;
      DROP FUNCTION require_user_profile();
    `);
    await this.switchGuards(q, true);
    await q.query(`
      DROP VIEW account_roles;
      ALTER TABLE departments DROP CONSTRAINT consultation_specialty;
      ALTER TABLE staff DROP COLUMN role;
      DROP TYPE staff_role_enum;
      CREATE TRIGGER create_user_profile AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION enforce_user_group();
      CREATE TRIGGER protect_user_group BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION enforce_user_group();
      CREATE TRIGGER protect_nurse_desk_staff BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION protect_nurse_desk_staff();
      CREATE TRIGGER protect_patient BEFORE INSERT OR UPDATE OR DELETE ON patients FOR EACH ROW EXECUTE FUNCTION enforce_profile_owner();
      CREATE TRIGGER protect_staff BEFORE INSERT OR UPDATE OR DELETE ON staff FOR EACH ROW EXECUTE FUNCTION enforce_profile_owner();
    `);
  }
}
