import type { MigrationInterface, QueryRunner } from 'typeorm';

const archiveAction = 'ARCHIVE_NEWS2_V1';
const activeArchive = `NOT EXISTS (
  SELECT 1 FROM public.audit_logs restored
  WHERE restored.action='RESTORED_NEWS2_V1' AND restored.metadata->>'archiveId'=a.id::text
)`;

export class RemoveNews2Fields1792420000000 implements MigrationInterface {
  name = 'RemoveNews2Fields1792420000000';

  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive) throw new Error('NEWS2 removal requires a transaction.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE public.visit_vitals IN ACCESS EXCLUSIVE MODE');
    await runner.query(`
      INSERT INTO public.audit_logs(action,actor_role,target_entity_type,target_entity_id,metadata)
      SELECT '${archiveAction}','SYSTEM','VisitVital',id,
        jsonb_build_object('migration','${this.name}','visitId',visit_id,
          'news2Score',news2_score,'news2Risk',news2_risk,'vitalUpdatedAt',updated_at)
      FROM public.visit_vitals
    `);
    await runner.query(`ALTER TABLE public.visit_vitals
      DROP CONSTRAINT IF EXISTS ck_visit_vitals_news_score,
      DROP CONSTRAINT IF EXISTS ck_visit_vitals_news_risk`);
    await runner.query(`ALTER TABLE public.visit_vitals
      DROP COLUMN news2_score RESTRICT, DROP COLUMN news2_risk RESTRICT`);
  }

  async down(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive) throw new Error('NEWS2 restoration requires a transaction.');
    await runner.query(`SET LOCAL lock_timeout='3s'`);
    await runner.query(`SET LOCAL statement_timeout='20s'`);
    await runner.query('LOCK TABLE public.visit_vitals IN ACCESS EXCLUSIVE MODE');
    const [changed] = await runner.query(`
      SELECT count(*)::int AS count FROM public.visit_vitals v
      LEFT JOIN public.audit_logs a ON a.target_entity_id=v.id
        AND a.action='${archiveAction}' AND a.metadata->>'migration'='${this.name}' AND ${activeArchive}
      WHERE a.id IS NULL OR v.updated_at IS DISTINCT FROM (a.metadata->>'vitalUpdatedAt')::timestamptz
    `);
    if (changed.count)
      throw new Error('Vitals changed after NEWS2 removal; restore from reviewed backup.');
    await runner.query(`ALTER TABLE public.visit_vitals
      ADD COLUMN news2_score integer NOT NULL DEFAULT 0,
      ADD COLUMN news2_risk varchar(20) NOT NULL DEFAULT 'LOW'`);
    await runner.query(`UPDATE public.visit_vitals v SET
      news2_score=(a.metadata->>'news2Score')::int,news2_risk=a.metadata->>'news2Risk'
      FROM public.audit_logs a WHERE a.target_entity_id=v.id
        AND a.action='${archiveAction}' AND a.metadata->>'migration'='${this.name}' AND ${activeArchive}`);
    await runner.query(`ALTER TABLE public.visit_vitals
      ADD CONSTRAINT ck_visit_vitals_news_score CHECK (news2_score>=0),
      ADD CONSTRAINT ck_visit_vitals_news_risk CHECK (news2_risk IN ('LOW','LOW_MEDIUM','MEDIUM','HIGH'))`);
    await runner.query(`INSERT INTO public.audit_logs(action,actor_role,target_entity_type,target_entity_id,metadata)
      SELECT 'RESTORED_NEWS2_V1','SYSTEM','VisitVital',a.target_entity_id,
        jsonb_build_object('migration','${this.name}','archiveId',a.id::text)
      FROM public.audit_logs a WHERE a.action='${archiveAction}'
        AND a.metadata->>'migration'='${this.name}' AND ${activeArchive}`);
  }
}
