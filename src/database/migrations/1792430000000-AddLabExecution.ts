import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLabExecution1792430000000 implements MigrationInterface {
  name = 'AddLabExecution1792430000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE visit_steps
      ADD COLUMN started_at timestamptz,
      ADD COLUMN started_by_id uuid,
      ADD CONSTRAINT fk_visit_steps_started_by FOREIGN KEY (started_by_id) REFERENCES users(id) ON DELETE NO ACTION,
      ADD CONSTRAINT ck_visit_steps_execution_pair CHECK ((started_at IS NULL) = (started_by_id IS NULL)),
      ADD CONSTRAINT ck_visit_steps_started_finite CHECK (started_at IS NULL OR isfinite(started_at))`);
    // Do not invent timestamps or owners for historical work.
    await queryRunner.query(`CREATE FUNCTION protect_lab_execution_owner() RETURNS trigger LANGUAGE plpgsql AS $guard$
    BEGIN
      IF NEW.started_by_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.started_by_id IS DISTINCT FROM OLD.started_by_id OR NEW.started_at IS DISTINCT FROM OLD.started_at) THEN
        IF TG_OP='UPDATE' AND OLD.started_by_id IS NOT NULL THEN RAISE EXCEPTION 'Không được thay người hoặc thời điểm đã bắt đầu xét nghiệm'; END IF;
        IF NEW."isReExam" OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.started_by_id AND role='LAB_TECHNICIAN' AND "isActive") THEN RAISE EXCEPTION 'Người thực hiện phải là kỹ thuật viên xét nghiệm đang hoạt động'; END IF;
      END IF;
      IF TG_OP='UPDATE' AND OLD.started_by_id IS NOT NULL AND (NEW.started_by_id IS NULL OR NEW.started_at IS NULL) THEN RAISE EXCEPTION 'Không được xóa mốc bắt đầu xét nghiệm'; END IF;
      RETURN NEW;
    END $guard$;
    CREATE TRIGGER protect_lab_execution_owner BEFORE INSERT OR UPDATE ON visit_steps FOR EACH ROW EXECUTE FUNCTION protect_lab_execution_owner()`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [used] = await queryRunner.query(
      `SELECT count(*)::int count FROM visit_steps WHERE started_at IS NOT NULL`,
    );
    if (used.count > 0)
      throw new Error('Không rollback khi đã có mốc thực hiện Lab; cần sao lưu và xử lý riêng.');
    await queryRunner.query(`DROP TRIGGER protect_lab_execution_owner ON visit_steps; DROP FUNCTION protect_lab_execution_owner();
      ALTER TABLE visit_steps DROP CONSTRAINT ck_visit_steps_started_finite, DROP CONSTRAINT ck_visit_steps_execution_pair,
      DROP CONSTRAINT fk_visit_steps_started_by, DROP COLUMN started_by_id, DROP COLUMN started_at`);
  }
}
