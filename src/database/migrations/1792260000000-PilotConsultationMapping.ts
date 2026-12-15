import type { MigrationInterface, QueryRunner } from 'typeorm';

// Frozen v1 data. Do not import changing runtime constants into a historical migration.
const RULES = [
  {
    symptomCode: 'SYM_COUGH_CHEST',
    symptomName: 'Ho có đờm kèm tức ngực',
    targetDeptCode: 'P.105',
    priorityWeight: 1,
    sourceIds: ['MED-BRONCHITIS', 'CDC-BRONCHITIS'],
    diseaseIds: ['PILOT-BRONCHITIS'],
    contraindicationTags: ['PREGNANCY'],
  },
  {
    symptomCode: 'SYM_PROLONGED_COUGH',
    symptomName: 'Ho kéo dài, có thể kèm sốt nhẹ, sút cân hoặc ra mồ hôi đêm',
    targetDeptCode: 'P.105',
    priorityWeight: 2,
    sourceIds: ['MED-TB', 'WHO-TB'],
    diseaseIds: ['PILOT-TB'],
  },
  {
    symptomCode: 'SYM_BP_RECHECK',
    symptomName: 'Đã ghi nhận huyết áp tăng hoặc có tiền sử, cần kiểm tra lại',
    targetDeptCode: 'P.103',
    priorityWeight: 1,
    sourceIds: ['MED-BP', 'WHO-BP'],
    diseaseIds: ['PILOT-HYPERTENSION'],
  },
  {
    symptomCode: 'SYM_DYSURIA',
    symptomName: 'Tiểu buốt và tiểu nhiều lần',
    targetDeptCode: 'P.106',
    priorityWeight: 1,
    sourceIds: ['NIDDK-STONE'],
    diseaseIds: ['PILOT-STONE'],
  },
  {
    symptomCode: 'SYM_FLANK_PAIN',
    symptomName: 'Đau vùng hông lưng',
    targetDeptCode: 'P.106',
    priorityWeight: 2,
    sourceIds: ['MED-STONE', 'NIDDK-STONE'],
    diseaseIds: ['PILOT-STONE'],
  },
  {
    symptomCode: 'SYM_HEMATURIA',
    symptomName: 'Nước tiểu có máu hoặc đổi màu hồng, đỏ',
    targetDeptCode: 'P.106',
    priorityWeight: 2,
    sourceIds: ['NIDDK-STONE'],
    diseaseIds: ['PILOT-STONE'],
  },
];
const ACTION = 'MIGRATE_PILOT_MAPPING_V1';
interface StoredRule {
  id: string;
  symptomCode: string;
  symptomName: string;
  target_department_id: string;
  isRedFlag: boolean;
  priorityWeight: number;
  contraindicationTags: string[] | null;
}
const COLUMNS =
  'id, "symptomCode", "symptomName", target_department_id, "isRedFlag", "priorityWeight", "contraindicationTags"';
const same = (a: StoredRule, b: StoredRule) =>
  (Object.keys(a) as Array<keyof StoredRule>).every(
    (key) => JSON.stringify(a[key]) === JSON.stringify(b[key]),
  );

export class PilotConsultationMapping1792260000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Pilot mapping migration requires a transaction.');
    const [{ count }] = await runner.query('SELECT count(*)::int AS count FROM departments');
    // A brand-new schema is migrated before seed; seed imports the same v1 mapping.
    if (!count) return;
    const departments: Array<{ id: string; code: string; roomType: string }> = await runner.query(
      'SELECT id, code, "roomType"::text AS "roomType" FROM departments WHERE code = ANY($1)',
      [['P.103', 'P.105', 'P.106']],
    );
    if (departments.length !== 3 || departments.some((d) => d.roomType !== 'CONSULTATION'))
      throw new Error(
        'Pilot mapping requires P.103, P.105 and P.106 consultation rooms. No room or role is created automatically.',
      );
    for (const rule of RULES) {
      const room = departments.find((d) => d.code === rule.targetDeptCode)!;
      const [before]: StoredRule[] = await runner.query(
        `SELECT ${COLUMNS} FROM triage_rules WHERE "symptomCode"=$1 FOR UPDATE`,
        [rule.symptomCode],
      );
      const afterInput = {
        symptomCode: rule.symptomCode,
        symptomName: rule.symptomName,
        target_department_id: room.id,
        isRedFlag: false,
        priorityWeight: rule.priorityWeight,
        contraindicationTags: rule.contraindicationTags ?? null,
      };
      if (before) {
        const [oldRoom] = await runner.query('SELECT code FROM departments WHERE id=$1', [
          before.target_department_id,
        ]);
        const legacyRoom =
          rule.symptomCode === 'SYM_COUGH_CHEST'
            ? 'P.302'
            : rule.symptomCode === 'SYM_DYSURIA'
              ? 'P.203'
              : rule.targetDeptCode;
        const legacyLabel =
          rule.symptomCode === 'SYM_COUGH_CHEST'
            ? 'Productive Cough with Chest Tightness'
            : rule.symptomCode === 'SYM_DYSURIA'
              ? 'Painful Urination and Urinary Frequency'
              : rule.symptomName;
        const isKnownSeed =
          [rule.symptomName, legacyLabel].includes(before.symptomName) &&
          !before.isRedFlag &&
          before.priorityWeight === rule.priorityWeight &&
          [rule.targetDeptCode, legacyRoom].includes(oldRoom?.code) &&
          JSON.stringify(before.contraindicationTags ?? null) ===
            JSON.stringify(afterInput.contraindicationTags);
        if (!isKnownSeed) continue; // Preserve Admin customizations; readiness verification reports conflicts.
        if (same(before, { id: before.id, ...afterInput })) continue;
      }
      const params = [
        afterInput.symptomCode,
        afterInput.symptomName,
        afterInput.target_department_id,
        afterInput.isRedFlag,
        afterInput.priorityWeight,
        afterInput.contraindicationTags,
      ];
      const returned = before
        ? await runner.query(
            `UPDATE triage_rules SET "symptomName"=$2,target_department_id=$3,"isRedFlag"=$4,"priorityWeight"=$5,"contraindicationTags"=$6,updated_at=now() WHERE id=$7 AND "symptomCode"=$1 RETURNING ${COLUMNS}`,
            [...params, before.id],
          )
        : await runner.query(
            `INSERT INTO triage_rules ("symptomCode","symptomName",target_department_id,"isRedFlag","priorityWeight","contraindicationTags") VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLUMNS}`,
            params,
          );
      // PostgreSQL QueryRunner returns [records, count] for UPDATE, records for INSERT.
      const records = Array.isArray(returned[0]) ? returned[0] : returned;
      const after: StoredRule = records[0];
      if (!after?.id)
        throw new Error('Pilot rule write did not return its identifier; rollback required.');
      await runner.query(
        `INSERT INTO audit_logs(action,actor_role,target_entity_type,target_entity_id,metadata) VALUES ($1,'SYSTEM','TriageRule',$2,$3::jsonb)`,
        [
          ACTION,
          after.id,
          JSON.stringify({
            version: 'pilot-routing-v1',
            before: before ?? null,
            after,
            sourceIds: rule.sourceIds,
            reason: 'Normalize academic pilot consultation routing; no diagnosis or automatic CLS',
          }),
        ],
      );
    }
  }
  async down(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive)
      throw new Error('Pilot mapping rollback requires a transaction.');
    const logs: Array<{
      id: string;
      target_entity_id: string;
      metadata: { before: StoredRule | null; after: StoredRule };
    }> = await runner.query(
      `SELECT a.id,a.target_entity_id,a.metadata FROM audit_logs a WHERE a.action=$1 AND NOT EXISTS (SELECT 1 FROM audit_logs r WHERE r.action='ROLLBACK_PILOT_MAPPING_V1' AND r.metadata->>'rolloutAuditId'=a.id::text) ORDER BY a.created_at DESC,a.id DESC`,
      [ACTION],
    );
    for (const log of logs) {
      const [current]: StoredRule[] = await runner.query(
        `SELECT ${COLUMNS} FROM triage_rules WHERE id=$1 FOR UPDATE`,
        [log.target_entity_id],
      );
      if (!current || !same(current, log.metadata.after))
        throw new Error(
          'A pilot rule changed after rollout; rollback refused. Review audit/backup instead of overwriting Admin changes.',
        );
    }
    for (const log of logs) {
      const before = log.metadata.before;
      if (before)
        await runner.query(
          'UPDATE triage_rules SET "symptomCode"=$2,"symptomName"=$3,target_department_id=$4,"isRedFlag"=$5,"priorityWeight"=$6,"contraindicationTags"=$7,updated_at=now() WHERE id=$1',
          [
            before.id,
            before.symptomCode,
            before.symptomName,
            before.target_department_id,
            before.isRedFlag,
            before.priorityWeight,
            before.contraindicationTags,
          ],
        );
      else await runner.query('DELETE FROM triage_rules WHERE id=$1', [log.target_entity_id]);
      await runner.query(
        `INSERT INTO audit_logs(action,actor_role,target_entity_type,target_entity_id,metadata) VALUES ('ROLLBACK_PILOT_MAPPING_V1','SYSTEM','TriageRule',$1,$2::jsonb)`,
        [log.target_entity_id, JSON.stringify({ rolloutAuditId: log.id, restored: before })],
      );
      // Keep original rollout evidence; the compensating audit identifies it.
    }
  }
}
