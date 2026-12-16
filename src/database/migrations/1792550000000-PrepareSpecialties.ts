import type { MigrationInterface, QueryRunner } from 'typeorm';

// Commit this stage separately so existing hospitals can reconcile specialties
// before the next migration enforces the new constraints.
export class PrepareSpecialties1792550000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE specialties (
        id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        code varchar(20) NOT NULL UNIQUE CHECK (code = btrim(code) AND code <> ''),
        name varchar(255) NOT NULL CHECK (btrim(name) <> ''),
        "isActive" boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      INSERT INTO specialties(code,name) VALUES
        ('NTQ','Nội tổng quát'),('TM','Tim mạch'),('HH','Hô hấp'),
        ('TNT','Thận - Tiết niệu'),('LK','Lão khoa'),('NGTQ','Ngoại tổng quát');
      ALTER TABLE departments ADD COLUMN specialty_id uuid REFERENCES specialties(id);
      ALTER TABLE staff ADD COLUMN specialty_id uuid REFERENCES specialties(id);
      CREATE SEQUENCE staff_code_seq MAXVALUE 9999999999;
      ALTER TABLE staff ADD COLUMN staff_code varchar(20) NOT NULL UNIQUE
        DEFAULT ('NV' || to_char(nextval('staff_code_seq'), 'FM0000000000'));
      ALTER SEQUENCE staff_code_seq OWNED BY staff.staff_code;
      UPDATE departments d SET specialty_id=s.id
      FROM specialties s JOIN (VALUES
        ('P.102','NTQ'),('P.103','TM'),('P.105','HH'),('P.106','TNT'),('P.107','LK'),('P.108','NGTQ')
      ) m(room,specialty) ON m.specialty=s.code
      WHERE d.code=m.room AND d."roomType"='CONSULTATION'
        AND lower(d.name) = lower('Phòng khám ' || s.name);
    `);
  }

  async down(q: QueryRunner) {
    await q.query(`
      DO $$ BEGIN
        IF EXISTS(SELECT FROM staff)
          OR EXISTS(SELECT FROM departments WHERE specialty_id IS NOT NULL)
          OR EXISTS(SELECT FROM specialties WHERE code NOT IN ('NTQ','TM','HH','TNT','LK','NGTQ'))
        THEN RAISE EXCEPTION 'Export and reconcile specialty mappings before rollback'; END IF;
      END $$;
      ALTER TABLE staff DROP COLUMN specialty_id, DROP COLUMN staff_code;
      ALTER TABLE departments DROP COLUMN specialty_id;
      DROP TABLE specialties;
    `);
  }
}
