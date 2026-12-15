import type { MigrationInterface, QueryRunner } from 'typeorm';

export class DiagnosticCatalog1792480000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE diagnostic_services (
 id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
 code varchar(64) NOT NULL UNIQUE CHECK (code ~ '^LAB_[A-Z0-9][A-Z0-9_]{0,59}$'),
 name varchar(255) NOT NULL CHECK (length(btrim(name)) > 0),
 department_id uuid NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
 is_active boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
 )`);
    await q.query(
      'CREATE UNIQUE INDEX uq_diagnostic_room_name ON diagnostic_services(department_id,lower(btrim(name)))',
    );
    await q.query(`INSERT INTO diagnostic_services(code,name,department_id)
 SELECT s.code,s.name,d.id FROM (VALUES
 ('LAB_CBC','Công thức máu','P.201'),
 ('LAB_ABO','Định nhóm máu ABO','P.201'),
 ('LAB_URINE','Tổng phân tích nước tiểu','P.203'),
 ('LAB_US_ABD','Siêu âm bụng','P.104'),
 ('LAB_XR_CHEST','X-quang ngực','P.302')
 ) AS s(code,name,room) JOIN departments d ON d.code=s.room AND d."roomType"='LABORATORY'`);
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE diagnostic_services');
  }
}
