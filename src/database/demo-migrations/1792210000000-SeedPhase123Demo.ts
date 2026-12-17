import { MigrationInterface, QueryRunner } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { getBusinessTime } from '../../visit/business-time';
import { ApiConfigService } from '../../config/api-config.service';

/** Explicit local demo migration; excluded from the normal schema migration glob. */
export class SeedPhase123Demo1792210000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    const options = runner.connection.options as { host?: string };
    if (
      ApiConfigService.fromEnvironment().isProduction ||
      !['localhost', '127.0.0.1', '::1'].includes(options.host ?? '')
    ) {
      throw new Error('Phase123 demo data is restricted to a local non-production database.');
    }
    const columns: unknown[] = await runner.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema=current_schema() AND table_name='visits'
       AND column_name IN ('patient_declaration','nurse_declaration','triage_nurse_id')`,
    );
    if (columns.length !== 3) throw new Error('Run AddVisitDeclarations schema migration first.');
    const existing: unknown[] = await runner.query(
      `SELECT id FROM users WHERE email = ANY($1::text[])`,
      [
        [
          'phase123.new@example.test',
          'phase123.hall@example.test',
          'phase123.elderly@example.test',
          'phase123.pregnant@example.test',
          'phase123.reception@example.test',
          'phase123.nurse@example.test',
        ],
      ],
    );
    if (existing.length)
      throw new Error('Demo email already exists; refusing to overwrite any account.');
    const now = new Date();
    const { businessDate } = getBusinessTime(now);
    const expiresAt = new Date(`${businessDate}T23:59:59+07:00`);
    const password = await bcrypt.hash('DemoP123@123456', 12);
    const ids: string[] = [];
    const people = [
      ['new', 'DEMO P123 — Bệnh nhân mới', 'PATIENT', null, null, false],
      ['hall', 'DEMO P123 — Chờ tiếp nhận', 'PATIENT', '1995-01-01', 'MALE', false],
      ['elderly', 'DEMO P123 — Người cao tuổi', 'PATIENT', '1950-01-01', 'MALE', false],
      ['pregnant', 'DEMO P123 — Phụ nữ mang thai', 'PATIENT', '1998-01-01', 'FEMALE', true],
      ['reception', 'DEMO P123 — Lễ tân', 'RECEPTIONIST', null, null, false],
      ['nurse', 'DEMO P123 — Điều dưỡng', 'NURSE', null, null, false],
    ] as const;
    for (const [key, name, role, birth, gender, pregnant] of people) {
      const id = randomUUID();
      ids.push(id);
      await runner.query(
        `INSERT INTO users (id,email,password,name,"dateOfBirth",gender,"nationalId",phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          id,
          `phase123.${key}@example.test`,
          password,
          name,
          birth,
          gender,
          key === 'new' || role !== 'PATIENT' ? null : `00012300000${ids.length}`,
          key === 'new' ? null : '0000000000',
        ],
      );
      if (role === 'PATIENT') {
        await runner.query(
          'INSERT INTO patients ("isPregnant", allergies, user_id) VALUES ($1,$2,$3)',
          [pregnant, key === 'new' ? null : [], id],
        );
      } else await runner.query('INSERT INTO staff(user_id, role) VALUES ($1,$2)', [id, role]);
    }
    // Offline local setup: counter before tickets, matching issuance lock order.
    await runner.query('LOCK TABLE queue_counters IN SHARE ROW EXCLUSIVE MODE');
    await runner.query('LOCK TABLE queue_tickets IN SHARE ROW EXCLUSIVE MODE');
    const rows: { sequence: number }[] = await runner.query(
      `SELECT COALESCE(MAX(sequence),0)::int AS sequence FROM queue_tickets
       WHERE kind='HALL' AND scope_key='FACILITY' AND business_date=$1`,
      [businessDate],
    );
    const counters: { last_issued: number }[] = await runner.query(
      `SELECT last_issued FROM queue_counters WHERE kind='HALL' AND scope_key='FACILITY' AND business_date=$1`,
      [businessDate],
    );
    let sequence = Math.max(rows[0].sequence, counters[0]?.last_issued ?? 0);
    for (let index = 1; index <= 3; index++) {
      sequence++;
      const visitId = randomUUID();
      const number = `A-${String(sequence).padStart(3, '0')}`;
      const verified = index > 1;
      const started = index === 3;
      const patientDeclaration = {
        chiefComplaint: index === 1 ? 'Đang bổ sung lý do khám' : 'Tư vấn sức khỏe định kỳ',
        symptomCodes: [],
        noCurrentSymptoms: verified,
        completed: started,
        revision: 1,
        savedAt: now.toISOString(),
        recordedBy: ids[index],
      };
      const nurseDeclaration = started
        ? {
            ...patientDeclaration,
            patientNote: 'DEMO: Điều dưỡng ghi bổ sung riêng.',
            recordedBy: ids[5],
            completed: false,
          }
        : null;
      await runner.query(
        `INSERT INTO visits (id,patient_id,"hallTicketNumber",status,"isPriority","priorityReason",
          "isVerified",receptionist_id,triage_arrived_at,triage_started_at,triage_nurse_id,
          patient_declaration,nurse_declaration)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb)`,
        [
          visitId,
          ids[index],
          number,
          verified ? 'TRIAGE_PENDING' : 'HALL_WAITING',
          verified,
          index === 2 ? 'Người cao tuổi (DEMO)' : started ? 'Phụ nữ mang thai (DEMO)' : null,
          verified,
          verified ? ids[4] : null,
          verified ? now : null,
          started ? now : null,
          started ? ids[5] : null,
          JSON.stringify(patientDeclaration),
          nurseDeclaration ? JSON.stringify(nurseDeclaration) : null,
        ],
      );
      await runner.query(
        `INSERT INTO queue_tickets (id,visit_id,kind,scope_key,business_date,sequence,display_number,
          status,idempotency_key,operation,queued_at,expires_at,reception_released_at)
         VALUES ($1,$2,'HALL','FACILITY',$3,$4,$5,$6,$7,'HALL_ISSUE',$8,$9,$10)`,
        [
          randomUUID(),
          visitId,
          businessDate,
          sequence,
          number,
          verified ? 'COMPLETED' : 'ACTIVE',
          `phase123-demo:${visitId}`,
          now,
          expiresAt,
          verified ? now : null,
        ],
      );
    }
    await runner.query(
      `INSERT INTO queue_counters (kind,scope_key,business_date,last_issued)
       VALUES ('HALL','FACILITY',$1,$2)
       ON CONFLICT (kind,scope_key,business_date) DO UPDATE
       SET last_issued=GREATEST(queue_counters.last_issued,EXCLUDED.last_issued),updated_at=now()`,
      [businessDate, sequence],
    );
  }

  async down(): Promise<void> {
    throw new Error(
      'Demo may contain subsequent user work. Review and remove demo records manually; automatic deletion is disabled.',
    );
  }
}
