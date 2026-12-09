import { MigrationInterface, QueryRunner } from 'typeorm';

const checks = [
  ['ck_queue_ticket_sequence_positive', 'sequence > 0'],
  ['ck_queue_ticket_call_attempts_nonnegative', 'call_attempts >= 0'],
  ['ck_queue_ticket_scope_nonblank', 'length(btrim(scope_key)) > 0'],
  ['ck_queue_ticket_display_nonblank', 'length(btrim(display_number)) > 0'],
  ['ck_queue_ticket_idempotency_nonblank', 'length(btrim(idempotency_key)) > 0'],
  ['ck_queue_ticket_reissue_not_self', 'reissue_of_id IS NULL OR reissue_of_id <> id'],
] as const;

export class NormalizeQueueTickets1792330000000 implements MigrationInterface {
  name = 'NormalizeQueueTickets1792330000000';

  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Queue ticket normalization requires a transaction and backup.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    // Lock before preflight so writers cannot introduce invalid rows between checks and DDL.
    await runner.query('LOCK TABLE queue_tickets IN ACCESS EXCLUSIVE MODE');
    for (const [name, expression] of checks) {
      const [invalid] = await runner.query(
        `SELECT count(*)::int count FROM queue_tickets WHERE NOT (${expression})`,
      );
      if (invalid.count > 0)
        throw new Error(`Existing queue tickets violate ${name}; explicit correction required.`);
    }
    for (const [name, expression] of checks)
      await runner.query(`ALTER TABLE queue_tickets ADD CONSTRAINT ${name} CHECK (${expression})`);
  }

  async down(runner: QueryRunner): Promise<void> {
    for (const [name] of [...checks].reverse())
      await runner.query(`ALTER TABLE queue_tickets DROP CONSTRAINT ${name}`);
  }
}
