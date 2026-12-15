import { MigrationInterface, QueryRunner } from 'typeorm';
export class ServicePointsAndNurseShifts1792440000000 implements MigrationInterface {
  name = 'ServicePointsAndNurseShifts1792440000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE service_points (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind varchar(16) NOT NULL,code varchar(2) NOT NULL,name varchar(120) NOT NULL,location varchar(255) NOT NULL DEFAULT '',status varchar(16) NOT NULL DEFAULT 'ACTIVE',created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT uq_service_point_kind_code UNIQUE(kind,code),CONSTRAINT ck_service_point_kind CHECK(kind IN ('RECEPTION','TRIAGE')),CONSTRAINT ck_service_point_code CHECK(code ~ '^(0[1-9]|[1-9][0-9])$'),CONSTRAINT ck_service_point_status CHECK(status IN ('ACTIVE','PAUSED','ARCHIVED')),CONSTRAINT ck_service_point_name CHECK(length(trim(name))>0));
INSERT INTO service_points(kind,code,name) SELECT DISTINCT 'RECEPTION',desk_code,'Quầy tiếp đón '||desk_code FROM reception_desk_shifts;
INSERT INTO service_points(kind,code,name) VALUES('TRIAGE','01','Bàn sàng lọc 01'),('TRIAGE','02','Bàn sàng lọc 02');
CREATE TABLE nurse_desk_shifts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),point_id uuid NOT NULL REFERENCES service_points(id) ON DELETE NO ACTION,nurse_id uuid NOT NULL REFERENCES users(id) ON DELETE NO ACTION,shift_date date NOT NULL,shift_type varchar(16) NOT NULL,accepting_calls boolean NOT NULL DEFAULT true,
 shift_starts_at timestamptz GENERATED ALWAYS AS ((shift_date+CASE shift_type WHEN 'MORNING' THEN time '07:00' ELSE time '13:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh') STORED,
 shift_ends_at timestamptz GENERATED ALWAYS AS ((shift_date+CASE shift_type WHEN 'MORNING' THEN time '11:30' ELSE time '17:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh') STORED,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),CONSTRAINT uq_nurse_point_shift UNIQUE(point_id,shift_date,shift_type),CONSTRAINT uq_nurse_staff_shift UNIQUE(nurse_id,shift_date,shift_type),CONSTRAINT ck_nurse_shift_type CHECK(shift_type IN ('MORNING','AFTERNOON')),CONSTRAINT ck_nurse_shift_order CHECK(shift_ends_at>shift_starts_at));
ALTER TABLE visits ADD COLUMN triage_desk_shift_id uuid REFERENCES nurse_desk_shifts(id) ON DELETE NO ACTION;
CREATE INDEX idx_visits_triage_desk ON visits(triage_desk_shift_id) WHERE triage_desk_shift_id IS NOT NULL;
CREATE FUNCTION protect_nurse_desk_assignment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 PERFORM pg_advisory_xact_lock(179222,1);
 IF NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.nurse_id AND role='NURSE' AND "isActive"=true) OR NOT EXISTS(SELECT 1 FROM service_points WHERE id=NEW.point_id AND kind='TRIAGE' AND status='ACTIVE') THEN RAISE EXCEPTION 'Invalid nurse or triage desk' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM visits WHERE triage_desk_shift_id=OLD.id) AND (NEW.nurse_id<>OLD.nurse_id OR NEW.point_id<>OLD.point_id OR NEW.shift_date<>OLD.shift_date OR NEW.shift_type<>OLD.shift_type) THEN RAISE EXCEPTION 'Used shift is immutable' USING ERRCODE='23514';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER protect_nurse_desk_assignment BEFORE INSERT OR UPDATE ON nurse_desk_shifts FOR EACH ROW EXECUTE FUNCTION protect_nurse_desk_assignment();
CREATE FUNCTION protect_nurse_desk_staff() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF (NEW.role IS DISTINCT FROM OLD.role OR NEW."isActive" IS DISTINCT FROM OLD."isActive") AND (NEW.role<>'NURSE' OR NOT NEW."isActive") THEN
 PERFORM pg_advisory_xact_lock(179222,1);
 IF EXISTS(SELECT 1 FROM nurse_desk_shifts s WHERE s.nurse_id=OLD.id AND (s.shift_ends_at>now() OR EXISTS(SELECT 1 FROM visits v WHERE v.triage_desk_shift_id=s.id AND v.status='TRIAGE_PENDING'))) THEN RAISE EXCEPTION 'Nurse has assigned shifts or unfinished patients' USING ERRCODE='23514';END IF;END IF;RETURN NEW;END $$;
CREATE TRIGGER protect_nurse_desk_staff BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION protect_nurse_desk_staff();
`);
  }
  async down(q: QueryRunner): Promise<void> {
    const [row] = await q.query('SELECT count(*)::int count FROM nurse_desk_shifts');
    if (row.count)
      throw new Error('Cannot remove service point history after nurse assignments exist.');
    await q.query(
      `DROP TRIGGER protect_nurse_desk_staff ON users;DROP FUNCTION protect_nurse_desk_staff();DROP TRIGGER protect_nurse_desk_assignment ON nurse_desk_shifts;DROP FUNCTION protect_nurse_desk_assignment();ALTER TABLE visits DROP COLUMN triage_desk_shift_id;DROP TABLE nurse_desk_shifts;DROP TABLE service_points;`,
    );
  }
}
