import type { MigrationInterface, QueryRunner } from 'typeorm';
export class NotificationEvents1792490000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      `CREATE UNIQUE INDEX uq_notification_event ON notifications(user_id,visit_id,type,(metadata->>'eventKey')) WHERE metadata ? 'eventKey'`,
    );
  }
  async down(q: QueryRunner) {
    await q.query('DROP INDEX uq_notification_event');
  }
}
