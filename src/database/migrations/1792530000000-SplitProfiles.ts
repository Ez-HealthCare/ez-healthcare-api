import { MigrationInterface, QueryRunner } from 'typeorm';

export class SplitProfiles1792530000000 implements MigrationInterface {
  private async redirect(runner: QueryRunner, reverse = false) {
    // Retain the original constraint names for rollback.
    for (const [table, column] of [
      ['visits', 'patient_id'],
      ['visits', 'receptionist_id'],
      ['visits', 'current_doctor_id'],
      ['visits', 'triage_nurse_id'],
      ['doctor_schedules', 'doctor_id'],
      ['nurse_desk_shifts', 'nurse_id'],
      ['reception_desk_shifts', 'receptionist_id'],
      ['visit_steps', 'started_by_id'],
      ['visit_orders', 'doctor_id'],
      ['visit_vitals', 'nurse_id'],
      ['prescriptions', 'doctor_id'],
      ['paraclinical_results', 'technician_id'],
    ]) {
      const profile = column === 'patient_id' ? 'patients' : 'staff';
      const [fk] = await runner.query(
        `SELECT quote_ident(c.conname) AS name FROM pg_constraint c
         JOIN pg_attribute a ON a.attrelid=c.conrelid AND c.conkey=ARRAY[a.attnum]
         WHERE c.contype='f' AND c.conrelid=$1::regclass AND a.attname=$2 AND c.confrelid=$3::regclass`,
        [table, column, reverse ? profile : 'users'],
      );
      if (!fk) throw new Error(`Missing FK: ${table}.${column}`);
      await runner.query(`ALTER TABLE ${table} DROP CONSTRAINT ${fk.name},
        ADD CONSTRAINT ${fk.name} FOREIGN KEY (${column})
        REFERENCES ${reverse ? 'users(id)' : profile + '(user_id)'}`);
    }
  }

  async up(runner: QueryRunner) {
    await runner.query(`
      LOCK TABLE users IN ACCESS EXCLUSIVE MODE;
      DO $$ BEGIN
        IF EXISTS (SELECT FROM users WHERE (role='PATIENT') IS DISTINCT FROM (account_origin='PATIENT')
          OR (role<>'PATIENT' AND ("insuranceCardNumber" IS NOT NULL OR "isPregnant" OR cardinality(allergies)>0)))
        THEN RAISE EXCEPTION 'Review role or staff health data before splitting profiles'; END IF;
      END $$;
      CREATE TABLE patients (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        "insuranceCardNumber" varchar(30), allergies text[], "isPregnant" boolean NOT NULL DEFAULT false
      );
      CREATE TABLE staff (user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE);
      INSERT INTO patients SELECT id,"insuranceCardNumber",allergies,"isPregnant" FROM users WHERE role='PATIENT';
      INSERT INTO staff SELECT id FROM users WHERE role<>'PATIENT';
      DO $$ BEGIN
        IF EXISTS (SELECT FROM users u LEFT JOIN patients p ON p.user_id=u.id LEFT JOIN staff s ON s.user_id=u.id
          WHERE (u.role='PATIENT' AND (p.user_id IS NULL OR
            ROW(p."insuranceCardNumber",p.allergies,p."isPregnant") IS DISTINCT FROM
            ROW(u."insuranceCardNumber",u.allergies,u."isPregnant")))
          OR (u.role<>'PATIENT' AND s.user_id IS NULL)) THEN RAISE EXCEPTION 'Incomplete profiles'; END IF;
      END $$;
    `);
    await this.redirect(runner);
    await runner.query(`
      DROP TRIGGER protect_user_account_origin ON users;
      DROP FUNCTION protect_user_account_origin();
      ALTER TABLE users DROP COLUMN account_origin, DROP COLUMN "insuranceCardNumber",
        DROP COLUMN allergies, DROP COLUMN "isPregnant";
      CREATE FUNCTION enforce_user_group() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='INSERT' THEN
          IF NEW.role='PATIENT' THEN INSERT INTO patients(user_id) VALUES(NEW.id);
          ELSE INSERT INTO staff(user_id) VALUES(NEW.id); END IF;
          RETURN NEW;
        END IF;
        IF (NEW.role='PATIENT') IS DISTINCT FROM (OLD.role='PATIENT') THEN
          RAISE EXCEPTION 'Không được đổi nhóm bệnh nhân và nhân viên';
        END IF;
        IF OLD.role='ADMIN' AND OLD."isActive" AND (NEW.role<>'ADMIN' OR NOT NEW."isActive") THEN
          PERFORM pg_advisory_xact_lock(179222,1);
          IF NOT EXISTS (SELECT FROM users WHERE role='ADMIN' AND "isActive" AND id<>OLD.id)
          THEN RAISE EXCEPTION 'Phải giữ ít nhất một Admin đang hoạt động'; END IF;
        END IF;
        IF NEW.gender IS DISTINCT FROM 'FEMALE' AND EXISTS(SELECT FROM patients WHERE user_id=OLD.id AND "isPregnant")
        THEN RAISE EXCEPTION 'Cần cập nhật thai kỳ trước khi đổi giới tính'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER create_user_profile AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION enforce_user_group();
      CREATE TRIGGER protect_user_group BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION enforce_user_group();
      CREATE FUNCTION enforce_profile_owner() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE owner_role text; owner_gender text;
      BEGIN
        IF TG_OP='DELETE' THEN
          IF EXISTS(SELECT FROM users WHERE id=OLD.user_id) THEN RAISE EXCEPTION 'Cannot remove active profile'; END IF;
          RETURN OLD;
        END IF;
        IF TG_OP='UPDATE' AND OLD.user_id<>NEW.user_id THEN RAISE EXCEPTION 'Immutable profile owner'; END IF;
        SELECT role,gender INTO STRICT owner_role,owner_gender FROM users WHERE id=NEW.user_id FOR UPDATE;
        IF (TG_TABLE_NAME='patients') IS DISTINCT FROM (owner_role='PATIENT') THEN RAISE EXCEPTION 'Profile role mismatch'; END IF;
        IF TG_TABLE_NAME='patients' THEN
          IF NEW."isPregnant" AND owner_gender IS DISTINCT FROM 'FEMALE' THEN RAISE EXCEPTION 'Invalid pregnancy flag'; END IF;
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER protect_patient BEFORE INSERT OR UPDATE OR DELETE ON patients FOR EACH ROW EXECUTE FUNCTION enforce_profile_owner();
      CREATE TRIGGER protect_staff BEFORE INSERT OR UPDATE OR DELETE ON staff FOR EACH ROW EXECUTE FUNCTION enforce_profile_owner();
    `);
  }

  async down(runner: QueryRunner) {
    await runner.query(`
      LOCK TABLE users, patients, staff IN ACCESS EXCLUSIVE MODE;
      DROP TRIGGER create_user_profile ON users;
      DROP TRIGGER protect_user_group ON users;
      DROP FUNCTION enforce_user_group();
      ALTER TABLE users ADD COLUMN account_origin varchar(16),
        ADD COLUMN "insuranceCardNumber" varchar(30), ADD COLUMN allergies text[],
        ADD COLUMN "isPregnant" boolean NOT NULL DEFAULT false;
      UPDATE users SET account_origin=CASE WHEN role='PATIENT' THEN 'PATIENT' ELSE 'STAFF' END;
      UPDATE users u SET "insuranceCardNumber"=p."insuranceCardNumber", allergies=p.allergies,
        "isPregnant"=p."isPregnant" FROM patients p WHERE p.user_id=u.id;
      ALTER TABLE users ALTER COLUMN account_origin SET NOT NULL,
        ADD CONSTRAINT users_account_origin_check CHECK(account_origin IN ('PATIENT','STAFF')),
        ADD CONSTRAINT ck_users_pregnancy_gender CHECK(NOT "isPregnant" OR gender IS NOT DISTINCT FROM 'FEMALE');
      CREATE FUNCTION protect_user_account_origin() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 IF TG_OP='INSERT' THEN NEW.account_origin := CASE WHEN NEW.role::text='PATIENT' THEN 'PATIENT' ELSE 'STAFF' END; RETURN NEW; END IF;
 IF NEW.account_origin IS DISTINCT FROM OLD.account_origin THEN RAISE EXCEPTION 'Nguồn gốc tài khoản là cố định'; END IF;
 IF NEW.role IS DISTINCT FROM OLD.role THEN
  IF OLD.account_origin <> 'STAFF' OR OLD.role::text='PATIENT' OR NEW.role::text='PATIENT' THEN RAISE EXCEPTION 'Không được đổi vai trò Patient hoặc tài khoản chưa đối soát'; END IF;
 END IF;
 IF OLD.role::text='ADMIN' AND OLD."isActive" AND (NEW.role::text<>'ADMIN' OR NOT NEW."isActive") THEN
  PERFORM pg_advisory_xact_lock(179222,1);
  IF NOT EXISTS(SELECT 1 FROM users WHERE role='ADMIN' AND "isActive" AND id<>OLD.id) THEN RAISE EXCEPTION 'Phải giữ ít nhất một Admin đang hoạt động'; END IF;
 END IF;
 RETURN NEW;
END; $fn$;
CREATE TRIGGER protect_user_account_origin BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION protect_user_account_origin();

    `);
    await this.redirect(runner, true);
    await runner.query('DROP TABLE patients, staff; DROP FUNCTION enforce_profile_owner()');
  }
}
