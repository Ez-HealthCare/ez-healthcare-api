import { MigrationInterface, QueryRunner } from 'typeorm';

const checks = [
  ['ck_queue_counter_last_issued_nonnegative', 'last_issued >= 0'],
  ['ck_queue_counter_scope_nonblank', 'length(btrim(scope_key)) > 0'],
  ['ck_queue_counter_hall_scope', "kind <> 'HALL' OR scope_key = 'FACILITY'"],
] as const;

export class NormalizeQueueCounters1792340000000 implements MigrationInterface {
  name = 'NormalizeQueueCounters1792340000000';

  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Queue counter normalization requires a transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE queue_counters, queue_tickets IN ACCESS EXCLUSIVE MODE');
    for (const [name, expression] of checks) {
      const [invalid] = await runner.query(
        `SELECT count(*)::int count FROM queue_counters WHERE NOT (${expression})`,
      );
      if (invalid.count > 0)
        throw new Error(`Existing counters violate ${name}; explicit correction required.`);
    }
    const [lagging] = await runner.query(`
      SELECT count(*)::int count FROM (
        SELECT kind, scope_key, business_date, MAX(sequence) max_sequence
        FROM queue_tickets GROUP BY kind, scope_key, business_date
      ) t LEFT JOIN queue_counters c USING (kind, scope_key, business_date)
      WHERE c.id IS NULL OR c.last_issued < t.max_sequence
    `);
    if (lagging.count > 0)
      throw new Error(
        'Missing or lagging counters require explicit reconciliation; no data changed.',
      );
    for (const [name, expression] of checks)
      await runner.query(`ALTER TABLE queue_counters ADD CONSTRAINT ${name} CHECK (${expression})`);
  }

  async down(runner: QueryRunner): Promise<void> {
    for (const [name] of [...checks].reverse())
      await runner.query(`ALTER TABLE queue_counters DROP CONSTRAINT ${name}`);
  }
}
