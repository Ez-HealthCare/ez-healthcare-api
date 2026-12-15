import { MigrationInterface, QueryRunner } from 'typeorm';
export class ServicePointLifecycle1792450000000 implements MigrationInterface {
  name = 'ServicePointLifecycle1792450000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
 ALTER TABLE service_points ADD COLUMN archived_at timestamptz;
 UPDATE service_points p SET archived_at=(SELECT max(a.created_at) FROM audit_logs a WHERE a.target_entity_id=p.id AND a.action='CHANGE_SERVICE_POINT_STATUS' AND a.metadata->>'to'='ARCHIVED') WHERE p.status='ARCHIVED';
 ALTER TABLE service_points ADD CONSTRAINT ck_service_point_archive_time CHECK(archived_at IS NULL OR (status='ARCHIVED' AND isfinite(archived_at)));
 CREATE FUNCTION protect_service_point_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status IS DISTINCT FROM OLD.status THEN
   IF NOT ((OLD.status='ACTIVE' AND NEW.status='PAUSED') OR (OLD.status='PAUSED' AND NEW.status IN ('ACTIVE','ARCHIVED')) OR (OLD.status='ARCHIVED' AND NEW.status='PAUSED')) THEN RAISE EXCEPTION 'Pause before archiving; restore to paused before reopening' USING ERRCODE='23514';END IF;
   IF NEW.status='ARCHIVED' THEN NEW.archived_at=coalesce(NEW.archived_at,clock_timestamp());ELSE NEW.archived_at=NULL;END IF;
 ELSE
   IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN RAISE EXCEPTION 'Archive timestamp follows status changes' USING ERRCODE='23514';END IF;
   IF OLD.status='ARCHIVED' AND (NEW.name IS DISTINCT FROM OLD.name OR NEW.location IS DISTINCT FROM OLD.location OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.code IS DISTINCT FROM OLD.code) THEN RAISE EXCEPTION 'Restore archived point before editing' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;END $$;
 CREATE TRIGGER protect_service_point_lifecycle BEFORE UPDATE ON service_points FOR EACH ROW EXECUTE FUNCTION protect_service_point_lifecycle();
 `);
  }
  async down(q: QueryRunner): Promise<void> {
    const [row] = await q.query(
      'SELECT count(*)::int count FROM service_points WHERE archived_at IS NOT NULL',
    );
    if (row.count) throw new Error('Không xóa thời điểm lưu trữ đã ghi nhận.');
    await q.query(
      'DROP TRIGGER protect_service_point_lifecycle ON service_points;DROP FUNCTION protect_service_point_lifecycle();ALTER TABLE service_points DROP CONSTRAINT ck_service_point_archive_time,DROP COLUMN archived_at',
    );
  }
}
