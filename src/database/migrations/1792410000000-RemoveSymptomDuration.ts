import type { MigrationInterface, QueryRunner } from 'typeorm';

const archiveAction = 'ARCHIVE_SYMPTOM_DURATION_V1';
const activeArchive = `NOT EXISTS (
  SELECT 1 FROM public.audit_logs restored
  WHERE restored.action='RESTORED_SYMPTOM_DURATION_V1'
    AND restored.metadata->>'archiveId'=a.id::text
)`;

export class RemoveSymptomDuration1792410000000 implements MigrationInterface {
  name = 'RemoveSymptomDuration1792410000000';

  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Symptom duration removal requires a transaction.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE public.visits IN ACCESS EXCLUSIVE MODE');
    // Preserve legacy content before removing the redundant field from active records.
    await runner.query(`
      INSERT INTO public.audit_logs(action,actor_role,target_entity_type,target_entity_id,metadata)
      SELECT '${archiveAction}','SYSTEM','Visit',id,
        jsonb_build_object(
          'migration', '${this.name}',
          'visitDuration', "symptomDuration",
          'patientHadDuration', coalesce(patient_declaration ? 'symptomDuration',false),
          'patientDuration', patient_declaration->'symptomDuration',
          'patientRevision', patient_declaration->'revision',
          'nurseHadDuration', coalesce(nurse_declaration ? 'symptomDuration',false),
          'nurseDuration', nurse_declaration->'symptomDuration',
          'nurseRevision', nurse_declaration->'revision'
        )
      FROM public.visits
      WHERE "symptomDuration" IS NOT NULL
        OR coalesce(patient_declaration ? 'symptomDuration',false)
        OR coalesce(nurse_declaration ? 'symptomDuration',false)
    `);
    await runner.query(`
      UPDATE public.visits
      SET patient_declaration=CASE WHEN jsonb_typeof(patient_declaration)='object'
            THEN patient_declaration-'symptomDuration' ELSE patient_declaration END,
          nurse_declaration=CASE WHEN jsonb_typeof(nurse_declaration)='object'
            THEN nurse_declaration-'symptomDuration' ELSE nurse_declaration END
      WHERE coalesce(patient_declaration ? 'symptomDuration',false)
        OR coalesce(nurse_declaration ? 'symptomDuration',false)
    `);
    await runner.query('ALTER TABLE public.visits DROP COLUMN "symptomDuration" RESTRICT');
  }

  async down(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Symptom duration restoration requires a transaction.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE public.visits IN ACCESS EXCLUSIVE MODE');
    const [changed] = await runner.query(`
      SELECT count(*)::int AS count FROM public.visits v
      JOIN public.audit_logs a ON a.target_entity_id=v.id
      WHERE a.action='${archiveAction}' AND a.metadata->>'migration'='${this.name}'
        AND ${activeArchive}
        AND (coalesce(v.patient_declaration->'revision','null'::jsonb) IS DISTINCT FROM a.metadata->'patientRevision'
          OR coalesce(v.nurse_declaration->'revision','null'::jsonb) IS DISTINCT FROM a.metadata->'nurseRevision')
    `);
    if (changed.count)
      throw new Error(
        'Declarations changed after migration; restore from reviewed backup instead.',
      );
    await runner.query('ALTER TABLE public.visits ADD COLUMN "symptomDuration" varchar(100)');
    await runner.query(`
      UPDATE public.visits v SET
        "symptomDuration"=a.metadata->>'visitDuration',
        patient_declaration=CASE WHEN (a.metadata->>'patientHadDuration')::boolean
          THEN v.patient_declaration || jsonb_build_object('symptomDuration',a.metadata->'patientDuration')
          ELSE v.patient_declaration END,
        nurse_declaration=CASE WHEN (a.metadata->>'nurseHadDuration')::boolean
          THEN v.nurse_declaration || jsonb_build_object('symptomDuration',a.metadata->'nurseDuration')
          ELSE v.nurse_declaration END
      FROM public.audit_logs a WHERE a.target_entity_id=v.id
        AND a.action='${archiveAction}' AND a.metadata->>'migration'='${this.name}'
        AND ${activeArchive}
    `);
    // Append restoration evidence; never rewrite existing audit history.
    await runner.query(`INSERT INTO public.audit_logs(action,actor_role,target_entity_type,target_entity_id,metadata)
      SELECT 'RESTORED_SYMPTOM_DURATION_V1','SYSTEM','Visit',a.target_entity_id,
        jsonb_build_object('migration','${this.name}','archiveId',a.id::text)
      FROM public.audit_logs a
      WHERE a.action='${archiveAction}' AND a.metadata->>'migration'='${this.name}'
        AND ${activeArchive}`);
  }
}
