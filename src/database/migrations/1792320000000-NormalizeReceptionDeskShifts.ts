import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeReceptionDeskShifts1792320000000 implements MigrationInterface {
  name = 'NormalizeReceptionDeskShifts1792320000000';
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Reception shift normalization requires a transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    const [invalid] = await runner.query(
      `SELECT (SELECT count(*) FROM reception_desk_shifts WHERE NOT (CASE WHEN btrim(desk_code) ~ '^[0-9]{1,2}$' THEN btrim(desk_code)::int BETWEEN 1 AND 99 ELSE false END) OR shift_type NOT IN ('MORNING','AFTERNOON')) + (SELECT count(*) FROM queue_tickets WHERE reception_desk_code IS NOT NULL AND NOT (CASE WHEN btrim(reception_desk_code) ~ '^[0-9]{1,2}$' THEN btrim(reception_desk_code)::int BETWEEN 1 AND 99 ELSE false END)) AS count`,
    );
    if (Number(invalid.count))
      throw new Error('Invalid existing desk codes/shift types need explicit correction.');
    const collisions = await runner.query(
      `SELECT business_date,shift_type,lpad(btrim(desk_code),2,'0') code FROM reception_desk_shifts GROUP BY business_date,shift_type,lpad(btrim(desk_code),2,'0') HAVING count(*)>1`,
    );
    const held = await runner.query(
      `SELECT lpad(btrim(reception_desk_code),2,'0') code FROM queue_tickets WHERE kind='HALL' AND status='CALLED' AND reception_desk_code IS NOT NULL GROUP BY lpad(btrim(reception_desk_code),2,'0') HAVING count(*)>1`,
    );
    if (collisions.length || held.length)
      throw new Error(
        'Canonical desk codes collide; resolve assignments/tickets before migration.',
      );
    await runner.query(
      'ALTER TABLE reception_desk_shifts DROP CONSTRAINT reception_desk_shifts_desk_code_check',
    );
    await runner.query(
      `UPDATE reception_desk_shifts SET desk_code=lpad(btrim(desk_code),2,'0') WHERE desk_code<>lpad(btrim(desk_code),2,'0')`,
    );
    await runner.query(
      `UPDATE queue_tickets SET reception_desk_code=lpad(btrim(reception_desk_code),2,'0') WHERE reception_desk_code IS NOT NULL AND reception_desk_code<>lpad(btrim(reception_desk_code),2,'0')`,
    );
    await runner.query(
      'ALTER TABLE reception_desk_shifts RENAME COLUMN business_date TO shift_date',
    );
    await runner.query(
      `ALTER TABLE reception_desk_shifts ADD COLUMN shift_starts_at timestamptz GENERATED ALWAYS AS ((shift_date + CASE shift_type WHEN 'MORNING' THEN time '07:00' WHEN 'AFTERNOON' THEN time '13:00' ELSE time '00:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh') STORED NOT NULL, ADD COLUMN shift_ends_at timestamptz GENERATED ALWAYS AS ((shift_date + CASE shift_type WHEN 'MORNING' THEN time '11:30' WHEN 'AFTERNOON' THEN time '17:00' ELSE time '00:00' END) AT TIME ZONE 'Asia/Ho_Chi_Minh') STORED NOT NULL`,
    );
    await runner.query(
      `ALTER TABLE reception_desk_shifts ADD CONSTRAINT ck_reception_shift_time_order CHECK(shift_ends_at > shift_starts_at)`,
    );
    await runner.query(
      `ALTER TABLE reception_desk_shifts ADD CONSTRAINT reception_desk_shifts_desk_code_check CHECK(desk_code ~ '^(0[1-9]|[1-9][0-9])$')`,
    );
    await runner.query(
      `ALTER TABLE queue_tickets ADD CONSTRAINT ck_queue_ticket_reception_code CHECK(reception_desk_code IS NULL OR reception_desk_code ~ '^(0[1-9]|[1-9][0-9])$')`,
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    const [unsupported] = await runner.query(
      `SELECT count(*)::int count FROM reception_desk_shifts WHERE desk_code NOT IN ('01','02')`,
    );
    if (unsupported.count)
      throw new Error('Cannot restore legacy 01/02-only schema while other desks exist.');
    await runner.query('ALTER TABLE queue_tickets DROP CONSTRAINT ck_queue_ticket_reception_code');
    await runner.query(
      'ALTER TABLE reception_desk_shifts DROP CONSTRAINT reception_desk_shifts_desk_code_check',
    );
    await runner.query(
      'ALTER TABLE reception_desk_shifts DROP CONSTRAINT ck_reception_shift_time_order, DROP COLUMN shift_starts_at, DROP COLUMN shift_ends_at',
    );
    await runner.query(
      'ALTER TABLE reception_desk_shifts RENAME COLUMN shift_date TO business_date',
    );
    await runner.query(
      `ALTER TABLE reception_desk_shifts ADD CONSTRAINT reception_desk_shifts_desk_code_check CHECK(desk_code IN ('01','02'))`,
    );
  }
}
