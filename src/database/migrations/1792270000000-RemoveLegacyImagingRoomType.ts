import { MigrationInterface, QueryRunner } from 'typeorm';

/** Remove an unused legacy enum value after the LABORATORY data unification. */
export class RemoveLegacyImagingRoomType1792270000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive) {
      throw new Error('Enum replacement requires an active transaction.');
    }
    await runner.query(`SET LOCAL lock_timeout = '3s'`);
    await runner.query(`SET LOCAL statement_timeout = '20s'`);
    await runner.query(`LOCK TABLE public.departments IN ACCESS EXCLUSIVE MODE`);
    const expected = ['RECEPTION', 'TRIAGE', 'CONSULTATION', 'LABORATORY', 'EMERGENCY'];
    const rows: { enumlabel: string }[] = await runner.query(`
      SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
      JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname='public' AND t.typname='departments_roomtype_enum'
      ORDER BY e.enumsortorder
    `);
    const labels = rows.map((row) => row.enumlabel);
    if (JSON.stringify(labels) === JSON.stringify(expected)) return;
    if (
      JSON.stringify(labels) !==
      JSON.stringify(['RECEPTION', 'TRIAGE', 'CONSULTATION', 'LABORATORY', 'IMAGING', 'EMERGENCY'])
    ) {
      throw new Error('Unexpected room-type enum values; review before replacement.');
    }
    const columns: { schema: string; table_name: string; column_name: string }[] =
      await runner.query(`
        SELECT n.nspname AS schema,c.relname AS table_name,a.attname AS column_name
        FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE a.attnum>0 AND NOT a.attisdropped AND a.atttypid IN (
          SELECT t.oid FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
          WHERE n.nspname='public' AND t.typname IN
            ('departments_roomtype_enum','_departments_roomtype_enum')
        )
      `);
    if (
      columns.length !== 1 ||
      columns[0].schema !== 'public' ||
      columns[0].table_name !== 'departments' ||
      columns[0].column_name !== 'roomType'
    ) {
      throw new Error('Other columns depend on the enum; review before replacement.');
    }
    const invalid: { count: number }[] = await runner.query(`
      SELECT count(*)::int AS count FROM public.departments
      WHERE "roomType"::text NOT IN
        ('RECEPTION','TRIAGE','CONSULTATION','LABORATORY','EMERGENCY')
    `);
    if (invalid[0].count !== 0) {
      throw new Error('Unify legacy room data to LABORATORY before removing enum values.');
    }
    // Never use DROP ... CASCADE: unanticipated dependencies must abort the transaction.
    await runner.query(`CREATE TYPE public.departments_roomtype_enum_clean AS ENUM
      ('RECEPTION','TRIAGE','CONSULTATION','LABORATORY','EMERGENCY')`);
    await runner.query(`ALTER TABLE public.departments
      DROP CONSTRAINT IF EXISTS departments_canonical_room_type`);
    await runner.query(`ALTER TABLE public.departments ALTER COLUMN "roomType" DROP DEFAULT`);
    await runner.query(`ALTER TABLE public.departments ALTER COLUMN "roomType"
      TYPE public.departments_roomtype_enum_clean
      USING "roomType"::text::public.departments_roomtype_enum_clean`);
    await runner.query(`DROP TYPE public.departments_roomtype_enum`);
    await runner.query(`ALTER TYPE public.departments_roomtype_enum_clean
      RENAME TO departments_roomtype_enum`);
    await runner.query(`ALTER TABLE public.departments ALTER COLUMN "roomType"
      SET DEFAULT 'CONSULTATION'::public.departments_roomtype_enum`);
    await runner.query(`ALTER TABLE public.departments ADD CONSTRAINT
      departments_canonical_room_type CHECK ("roomType"::text IN
        ('RECEPTION','TRIAGE','CONSULTATION','LABORATORY','EMERGENCY'))`);
  }

  async down(runner: QueryRunner): Promise<void> {
    // Restore the old allowed enum labels only; never reclassify unified rooms.
    await runner.query(`ALTER TYPE public.departments_roomtype_enum
      ADD VALUE IF NOT EXISTS 'IMAGING' BEFORE 'EMERGENCY'`);
  }
}
