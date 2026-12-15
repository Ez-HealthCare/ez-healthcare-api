import { MigrationInterface, QueryRunner } from 'typeorm';
import { AddAppointments1792090000000 } from './1792090000000-AddAppointments';
import { LinkAppointmentsToVisits1792100000000 } from './1792100000000-LinkAppointmentsToVisits';
import { AddReceptionRequests1792110000000 } from './1792110000000-AddReceptionRequests';

export class RemoveRetiredIntakeTables1792280000000 implements MigrationInterface {
  name = 'RemoveRetiredIntakeTables1792280000000';

  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error(
        'Retired-table removal requires a transaction and a verified external backup.',
      );
    await runner.query(`SET LOCAL lock_timeout = '3s'`);
    await runner.query(`SET LOCAL statement_timeout = '20s'`);
    // RESTRICT is intentional: unknown incoming foreign keys/views abort instead of cascading.
    await runner.query('DROP TABLE "public"."appointments" RESTRICT');
    await runner.query('DROP TABLE "public"."reception_requests" RESTRICT');
    await runner.query('DROP TYPE "public"."appointments_status_enum" RESTRICT');
    await runner.query('DROP TYPE "public"."reception_requests_status_enum" RESTRICT');
  }

  async down(runner: QueryRunner): Promise<void> {
    // Restores schema only. Restore original rows from the external backup before resuming old code.
    await new AddAppointments1792090000000().up(runner);
    await new LinkAppointmentsToVisits1792100000000().up(runner);
    await new AddReceptionRequests1792110000000().up(runner);
  }
}
