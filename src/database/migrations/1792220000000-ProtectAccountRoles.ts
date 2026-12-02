import { MigrationInterface, QueryRunner } from 'typeorm';
export class ProtectAccountRoles1792220000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`ALTER TABLE users ADD COLUMN account_origin varchar(16) NOT NULL DEFAULT 'UNVERIFIED' CHECK (account_origin IN ('PATIENT','STAFF','UNVERIFIED'));
UPDATE users SET account_origin='PATIENT' WHERE role='PATIENT' OR EXISTS(SELECT 1 FROM visits v WHERE v.patient_id=users.id);
UPDATE users u SET account_origin='STAFF' WHERE u.account_origin='UNVERIFIED' AND (
 EXISTS (SELECT 1 FROM audit_logs a WHERE a.target_entity_id=u.id AND a.action='CREATE_STAFF_USER' AND a.metadata->>'role' <> 'PATIENT')
 OR (EXISTS(SELECT 1 FROM (VALUES ('admin@ezhealthcare.com','ADMIN'),('dr.smith@ezhealthcare.com','DOCTOR'),('dr.sarah@ezhealthcare.com','DOCTOR'),('nurse.emily@ezhealthcare.com','NURSE'),('reception.clara@ezhealthcare.com','RECEPTIONIST'),('reception.linh@ezhealthcare.com','RECEPTIONIST'),('lab.tech@ezhealthcare.com','LAB_TECHNICIAN'),('er.staff@ezhealthcare.com','EMERGENCY_STAFF')) AS seeded(email,role) WHERE seeded.email=u.email AND seeded.role=u.role::text)
 AND NOT EXISTS(SELECT 1 FROM audit_logs a WHERE a.target_entity_id=u.id AND a.action='UPDATE_STAFF_USER' AND a.metadata->'updates' ? 'role')));

-- Local rollout provenance: staff preserved in the verified pre-reset backup on 2026-11-25.
-- Only these exact ID/email/role triples qualify; this is not a guess based on a current role.
UPDATE users u SET account_origin='STAFF' FROM (VALUES ('1da891ff-086e-431c-8d6d-aac5a9f20f7a'::uuid,'admin@ezhealthcare.com','ADMIN'),('0224ec6b-4f6c-47b5-906f-4e58bae7aa67'::uuid,'dr.smith@ezhealthcare.com','DOCTOR'),('15e46237-1674-4d4c-8045-e35c822ce059'::uuid,'dr.sarah@ezhealthcare.com','DOCTOR'),('185fddbc-aa01-4389-bb9e-75e72c064a2f'::uuid,'nurse.emily@ezhealthcare.com','NURSE'),('8e7eacfd-22f5-44f8-b996-811e286f371d'::uuid,'reception.clara@ezhealthcare.com','RECEPTIONIST'),('825840e2-ff60-476d-abbe-7f6e01a12f73'::uuid,'lab.tech@ezhealthcare.com','LAB_TECHNICIAN'),('206cac6f-c348-44d1-a872-6228b91752b0'::uuid,'er.staff@ezhealthcare.com','EMERGENCY_STAFF'),('bc1104c1-4e2c-4fd7-a3d1-9aebec1a0a20'::uuid,'dr.timmach.demo@ezhealthcare.com','DOCTOR'),('dd448855-f261-4270-b0e9-99a52f4826a9'::uuid,'doctor.noitongquat@ezhealthcare.com','DOCTOR'),('e978e924-02b6-499c-8d12-45799191448c'::uuid,'dr.timmach.p103@ezhealthcare.com','DOCTOR'),('f0739f3a-738d-4504-9d7c-84fa23d8ccbb'::uuid,'dr.hohap.p105@ezhealthcare.com','DOCTOR'),('e4be9d14-5d66-42b4-a9f8-3722229c1644'::uuid,'dr.thantietnieu.p106@ezhealthcare.com','DOCTOR'),('0d6f0bde-fdf4-43de-99e4-319bca5db267'::uuid,'reception.linh@ezhealthcare.com','RECEPTIONIST'),('8ff208ee-d720-4f40-968d-505be4b42e53'::uuid,'phase123.reception@example.test','RECEPTIONIST'),('408d2b99-7479-4c2e-b274-af2b394025a0'::uuid,'phase123.nurse@example.test','NURSE')) AS verified(id,email,role)
WHERE u.account_origin='UNVERIFIED' AND u.id=verified.id AND u.email=verified.email AND u.role::text=verified.role;
-- Original Patient fixtures verified against the reset script and account ledger.
UPDATE users u SET account_origin='PATIENT' FROM (VALUES ('a3c6706f-4b3a-4554-876f-be78b6e4683e'::uuid,'patient.e2e.cls@example.test'),('c9ab411f-71e8-421b-9201-0e0b090b5b5e'::uuid,'patient.e2e.elderly@example.test'),('4579fe2e-dbd0-4e1d-a490-1401c74a3586'::uuid,'patient.e2e.followup@example.test'),('71d67d60-215b-40c0-9bac-850ce3ab1a9a'::uuid,'patient.e2e.new@example.test'),('ba696736-e699-4749-9ea2-d38ca1002f9d'::uuid,'patient.e2e.normal@example.test'),('d0c069f3-8264-4c38-a9d9-fdee54b4c8ce'::uuid,'patient.e2e.pregnant@example.test')) AS original(id,email)
WHERE u.id=original.id AND u.email=original.email;
WITH candidates AS (
 SELECT u.id,u.role AS previous_role FROM users u JOIN (VALUES ('a3c6706f-4b3a-4554-876f-be78b6e4683e'::uuid,'patient.e2e.cls@example.test'),('c9ab411f-71e8-421b-9201-0e0b090b5b5e'::uuid,'patient.e2e.elderly@example.test'),('4579fe2e-dbd0-4e1d-a490-1401c74a3586'::uuid,'patient.e2e.followup@example.test'),('71d67d60-215b-40c0-9bac-850ce3ab1a9a'::uuid,'patient.e2e.new@example.test'),('ba696736-e699-4749-9ea2-d38ca1002f9d'::uuid,'patient.e2e.normal@example.test'),('d0c069f3-8264-4c38-a9d9-fdee54b4c8ce'::uuid,'patient.e2e.pregnant@example.test')) AS original(id,email) ON u.id=original.id AND u.email=original.email
 WHERE u.role<>'PATIENT' AND NOT EXISTS(SELECT 1 FROM doctor_schedules s WHERE s.doctor_id=u.id)
 AND NOT EXISTS(SELECT 1 FROM reception_desk_shifts s WHERE s.receptionist_id=u.id)
 AND NOT EXISTS(SELECT 1 FROM visits v WHERE v.current_doctor_id=u.id AND v.status NOT IN ('COMPLETED','CANCELLED'))
), restored AS (
 UPDATE users u SET role='PATIENT' FROM candidates c WHERE u.id=c.id RETURNING u.id,c.previous_role
), revoked AS (
 UPDATE auth_sessions SET "revokedAt"=now() WHERE "userId" IN (SELECT id FROM restored) AND "revokedAt" IS NULL
)
INSERT INTO audit_logs(action,actor_role,target_entity_type,target_entity_id,metadata)
SELECT 'RESTORE_PATIENT_ROLE','SYSTEM','User',id,jsonb_build_object('before',jsonb_build_object('role',previous_role),'after',jsonb_build_object('role','PATIENT'),'reason','Khôi phục Patient theo bằng chứng seed trước khi áp dụng khóa vai trò; không có lịch hoặc ca cần bàn giao') FROM restored;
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
CREATE FUNCTION protect_staff_assignment_role() RETURNS trigger LANGUAGE plpgsql AS $guard$
DECLARE staff_id uuid; required_role text;
BEGIN
 PERFORM pg_advisory_xact_lock(179222,1);
 IF TG_TABLE_NAME='doctor_schedules' THEN staff_id:=NEW.doctor_id; required_role:='DOCTOR';
 ELSIF TG_TABLE_NAME='reception_desk_shifts' THEN staff_id:=NEW.receptionist_id; required_role:='RECEPTIONIST';
 ELSIF TG_TABLE_NAME='paraclinical_results' THEN staff_id:=NEW.technician_id; required_role:='LAB_TECHNICIAN';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM users WHERE id=staff_id AND role::text=required_role AND "isActive") THEN
  RAISE EXCEPTION 'Nhân viên không còn vai trò phù hợp hoặc đã bị khóa';
 END IF;
 RETURN NEW;
END; $guard$;
CREATE TRIGGER protect_doctor_assignment BEFORE INSERT OR UPDATE ON doctor_schedules FOR EACH ROW EXECUTE FUNCTION protect_staff_assignment_role();
CREATE TRIGGER protect_reception_assignment BEFORE INSERT OR UPDATE ON reception_desk_shifts FOR EACH ROW EXECUTE FUNCTION protect_staff_assignment_role();
CREATE TRIGGER protect_lab_assignment BEFORE INSERT OR UPDATE ON paraclinical_results FOR EACH ROW EXECUTE FUNCTION protect_staff_assignment_role();
CREATE FUNCTION protect_visit_staff_role() RETURNS trigger LANGUAGE plpgsql AS $visit$
BEGIN
 IF (NEW.current_doctor_id IS NULL AND NEW.triage_nurse_id IS NULL) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.current_doctor_id IS NOT DISTINCT FROM OLD.current_doctor_id AND NEW.triage_nurse_id IS NOT DISTINCT FROM OLD.triage_nurse_id THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(179222,1);
 IF TG_OP='INSERT' OR NEW.current_doctor_id IS DISTINCT FROM OLD.current_doctor_id THEN
  IF NEW.current_doctor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.current_doctor_id AND role='DOCTOR' AND "isActive") THEN RAISE EXCEPTION 'Bác sĩ không còn quyền nhận lượt khám'; END IF;
 END IF;
 IF TG_OP='INSERT' OR NEW.triage_nurse_id IS DISTINCT FROM OLD.triage_nurse_id THEN
  IF NEW.triage_nurse_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.triage_nurse_id AND role='NURSE' AND "isActive") THEN RAISE EXCEPTION 'Điều dưỡng không còn quyền nhận sàng lọc'; END IF;
 END IF;
 RETURN NEW;
END; $visit$;
CREATE TRIGGER protect_visit_staff BEFORE INSERT OR UPDATE ON visits FOR EACH ROW EXECUTE FUNCTION protect_visit_staff_role();
`);
  }
  async down(runner: QueryRunner) {
    await runner.query(
      'DROP TRIGGER protect_visit_staff ON visits; DROP FUNCTION protect_visit_staff_role(); DROP TRIGGER protect_doctor_assignment ON doctor_schedules; DROP TRIGGER protect_reception_assignment ON reception_desk_shifts; DROP TRIGGER protect_lab_assignment ON paraclinical_results; DROP FUNCTION protect_staff_assignment_role(); DROP TRIGGER protect_user_account_origin ON users; DROP FUNCTION protect_user_account_origin(); ALTER TABLE users DROP COLUMN account_origin',
    );
  }
}
