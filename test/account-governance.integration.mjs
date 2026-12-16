import { RemoveUnverifiedOrigin1792520000000 } from '../dist/database/migrations/1792520000000-RemoveUnverifiedOrigin.js';
import { SplitProfiles1792530000000 } from '../dist/database/migrations/1792530000000-SplitProfiles.js';
// Run only against a disposable PostgreSQL database named role_qa.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { DataSource } from 'typeorm';
import { User } from '../dist/database/entities/user.entity.js';
import { AuthSession } from '../dist/auth/entities/auth-session.entity.js';
import { AuditLog } from '../dist/common/entities/audit-log.entity.js';
import { AuditService } from '../dist/common/audit.service.js';
import { updateManagedAccount } from '../dist/admin/account-governance.js';
import { ProtectAccountRoles1792220000000 } from '../dist/database/migrations/1792220000000-ProtectAccountRoles.js';

assert.equal(process.env.DB_DATABASE, 'role_qa', 'Only a disposable role_qa database is allowed');
assert.ok(process.env.DB_PORT, 'Specify the ephemeral QA PostgreSQL port');
const migrations = (await readdir(new URL('../dist/database/migrations/', import.meta.url)))
  .filter(
    (f) =>
      f.endsWith('.js') && !/(ProtectAccountRoles|RemoveUnverifiedOrigin|SplitProfiles)/.test(f),
  )
  .map((f) =>
    new URL('../dist/database/migrations/' + f, import.meta.url).pathname.replace(
      /^\/([A-Z]:)/,
      '$1',
    ),
  );
const ds = new DataSource({
  type: 'postgres',
  host: '127.0.0.1',
  port: Number(process.env.DB_PORT),
  username: 'postgres',
  password: 'role_qa_only',
  database: 'role_qa',
  entities: [
    new URL('../dist/**/*.entity.js', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'),
  ],
  migrations,
  synchronize: false,
});
let passed = 0;
const check = async (name, run) => {
  await run();
  passed++;
  console.log('PASS ' + name);
};
try {
  await ds.initialize();
  await ds.runMigrations({ transaction: 'each' });
  const [admin] = await ds.query(
    `INSERT INTO users(email,name,role) VALUES('admin@ezhealthcare.com','QA admin','ADMIN') RETURNING id`,
  );
  const [legacyPatient] = await ds.query(
    `INSERT INTO users(email,name,role) VALUES('legacy-patient@example.test','Legacy patient','PATIENT') RETURNING id`,
  );
  const [unknown] = await ds.query(
    `INSERT INTO users(email,name,role) VALUES('unknown@example.test','Unknown origin','NURSE') RETURNING id`,
  );
  const [known] = await ds.query(
    `INSERT INTO users(email,name,role) VALUES('known@example.test','Audited staff','NURSE') RETURNING id`,
  );
  await ds.query(
    `INSERT INTO audit_logs(action,target_entity_type,target_entity_id,metadata) VALUES('CREATE_STAFF_USER','User',$1,'{"role":"NURSE"}')`,
    [known.id],
  );
  await ds.query(
    "INSERT INTO users(id,email,name,role) VALUES($1,$2,'Legacy Patient incorrectly promoted','DOCTOR')",
    ['d0c069f3-8264-4c38-a9d9-fdee54b4c8ce', 'patient.e2e.pregnant@example.test'],
  );
  const migration = new ProtectAccountRoles1792220000000();
  const runner = ds.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  await migration.up(runner);
  await runner.commitTransaction();
  await runner.release();
  const users = ds.getRepository(User),
    audit = new AuditService(ds.getRepository(AuditLog));
  const actor = { id: admin.id, role: 'ADMIN' };
  const user = async (role, extra = {}) => {
    const id = randomUUID();
    await ds.query('INSERT INTO users(id,email,name,role,"isActive") VALUES($1,$2,$3,$4,$5)', [
      id,
      id + '@example.test',
      'QA ' + role,
      role,
      extra.isActive ?? true,
    ]);
    return users.findOneByOrFail({ id });
  };
  const change = (target, role, extra = {}) =>
    updateManagedAccount(
      users,
      audit,
      target.id,
      {
        role,
        expectedRole: target.role,
        roleChangeReason: 'Bàn giao và phân công lại',
        handoverConfirmed: true,
        ...extra,
      },
      actor,
    );
  const reject = async (run, pattern) => assert.rejects(run, pattern);
  const origin = async (id) =>
    (await ds.query('SELECT account_origin FROM users WHERE id=$1', [id]))[0].account_origin;
  await check(
    'migration classifies patient, seed staff, audited staff; leaves unknown unverified',
    async () => {
      assert.equal(await origin(legacyPatient.id), 'PATIENT');
      assert.equal(await origin(admin.id), 'STAFF');
      assert.equal(await origin(known.id), 'STAFF');
      assert.equal(await origin(unknown.id), 'UNVERIFIED');
    },
  );
  await check('verified legacy Patient is restored with audit', async () => {
    const [restored] = await ds.query('SELECT id,role FROM users WHERE id=$1', [
      'd0c069f3-8264-4c38-a9d9-fdee54b4c8ce',
    ]);
    assert.equal(restored.role, 'PATIENT');
    assert.equal(await origin(restored.id), 'PATIENT');
    assert.ok(
      await ds
        .getRepository(AuditLog)
        .findOneBy({ targetEntityId: restored.id, action: 'RESTORE_PATIENT_ROLE' }),
    );
  });
  await reject(
    () =>
      ds.transaction((manager) =>
        new RemoveUnverifiedOrigin1792520000000().up(manager.queryRunner),
      ),
    /Unresolved/,
  );
  await ds.query('DELETE FROM users WHERE id=$1', [unknown.id]);
  await ds.transaction(async (manager) => {
    await new RemoveUnverifiedOrigin1792520000000().up(manager.queryRunner);
    await new SplitProfiles1792530000000().up(manager.queryRunner);
  });
  const nurse = await user('NURSE');
  await check('staff membership is exclusive and immutable', async () => {
    assert.equal((await ds.query('SELECT FROM staff WHERE user_id=$1', [nurse.id])).length, 1);
    await reject(
      () => ds.query('INSERT INTO patients(user_id) VALUES ($1)', [nurse.id]),
      /mismatch/,
    );
    await reject(() => ds.query('DELETE FROM staff WHERE user_id=$1', [nurse.id]), /remove active/);
  });
  await check('Patient cannot become staff or Admin through service or direct SQL', async () => {
    const patient = await users.findOneByOrFail({ id: legacyPatient.id });
    await reject(() => change(patient, 'DOCTOR'), /bệnh nhân/);
    await reject(() => change(patient, 'ADMIN', { confirmAdminGrant: true }), /bệnh nhân/);
    await reject(
      () => ds.query(`UPDATE users SET role='ADMIN' WHERE id=$1`, [patient.id]),
      /bệnh nhân/,
    );
    assert.equal((await users.findOneByOrFail({ id: patient.id })).role, 'PATIENT');
  });
  await check('staff cannot become Patient', async () => {
    await reject(() => change(nurse, 'PATIENT'), /Không hỗ trợ/);
    await reject(
      () => ds.query("UPDATE users SET role='PATIENT' WHERE id=$1", [nurse.id]),
      /bệnh nhân/,
    );
  });
  await check(
    'reject stale form, missing reason, missing handover, unconfirmed Admin grant',
    async () => {
      await reject(
        () => change(nurse, 'DOCTOR', { expectedRole: 'RECEPTIONIST' }),
        /Vai trò đã thay đổi/,
      );
      await reject(() => change(nurse, 'DOCTOR', { roleChangeReason: '   ' }), /lý do/);
      await reject(() => change(nurse, 'DOCTOR', { handoverConfirmed: false }), /bàn giao/);
      await reject(() => change(nurse, 'ADMIN'), /xác nhận riêng/);
    },
  );
  await check('inactive account cannot be promoted', async () => {
    const inactive = await user('NURSE', { isActive: false });
    await reject(() => change(inactive, 'ADMIN', { confirmAdminGrant: true }), /kích hoạt/);
  });
  await check(
    'self demotion and self deactivation are blocked in generic profile update',
    async () => {
      await reject(
        () => updateManagedAccount(users, audit, actor.id, { role: 'NURSE' }, actor),
        /không thể tự/,
      );
      await reject(
        () =>
          updateManagedAccount(users, audit, actor.id, { name: 'Renamed', isActive: false }, actor),
        /không thể tự/,
      );
    },
  );
  const [dept] = await ds.query(
    `INSERT INTO departments(code,name,"roomType",floor,"avgServiceTimeMin","maxQuotaPerSlot","isActive") VALUES('QA.ROLE','Role QA','CONSULTATION',1,15,40,true) RETURNING id`,
  );
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
    new Date(),
  );
  const schedule = async (doctor) =>
    ds.query(
      `INSERT INTO doctor_schedules(doctor_id,department_id,"shiftDate","shiftType","slotDurationMin","maxQuota") VALUES($1,$2,$3,'MORNING',15,40)`,
      [doctor.id, dept.id, today],
    );
  await check('doctor schedule prevents role change and deactivation', async () => {
    const doctor = await user('DOCTOR');
    await schedule(doctor);
    await reject(() => change(doctor, 'NURSE'), /lịch bác sĩ/);
    await reject(
      () => updateManagedAccount(users, audit, doctor.id, { isActive: false }, actor),
      /lịch bác sĩ/,
    );
    await ds.query('DELETE FROM doctor_schedules WHERE doctor_id=$1', [doctor.id]);
  });
  await check('reception shift prevents role change', async () => {
    const reception = await user('RECEPTIONIST');
    await ds.query(
      `INSERT INTO reception_desk_shifts(shift_date,shift_type,desk_code,receptionist_id,accepting_calls) VALUES($1,'MORNING','01',$2,true)`,
      [today, reception.id],
    );
    await reject(() => change(reception, 'NURSE'), /ca quầy/);
    await ds.query('DELETE FROM reception_desk_shifts WHERE receptionist_id=$1', [reception.id]);
  });
  const visit = async (doctorId = null, nurseId = null, status = 'TRIAGE_PENDING') => {
    const [v] = await ds.query(
      `INSERT INTO visits(patient_id,"hallTicketNumber",status,"isPriority","isVerified",current_doctor_id,triage_nurse_id) VALUES($1,$2,$3,false,false,$4,$5) RETURNING id`,
      [legacyPatient.id, 'QA-' + randomUUID().slice(0, 8), status, doctorId, nurseId],
    );
    return v;
  };
  await check(
    'open doctor visit blocks change, completed visit preserves history and allows change',
    async () => {
      const doctor = await user('DOCTOR');
      const v = await visit(doctor.id, null, 'IN_EXAMINATION');
      await reject(() => change(doctor, 'NURSE'), /lượt khám/);
      await ds.query(`UPDATE visits SET status='COMPLETED' WHERE id=$1`, [v.id]);
      await change(doctor, 'NURSE');
      assert.equal(
        (await ds.query('SELECT current_doctor_id FROM visits WHERE id=$1', [v.id]))[0]
          .current_doctor_id,
        doctor.id,
      );
    },
  );
  await check('nurse pending triage blocks role change until handed off', async () => {
    const n = await user('NURSE');
    const v = await visit(null, n.id);
    await reject(() => change(n, 'LAB_TECHNICIAN'), /sàng lọc/);
    await ds.query(`UPDATE visits SET status='CLINIC_WAITING' WHERE id=$1`, [v.id]);
    await change(n, 'LAB_TECHNICIAN');
  });
  await check('unapproved owned lab result blocks role change until completion', async () => {
    const tech = await user('LAB_TECHNICIAN');
    const v = await visit();
    const [step] = await ds.query(
      'INSERT INTO visit_steps(visit_id,department_id,"sequenceOrder",status,"isReExam") VALUES($1,$2,1,\'IN_PROGRESS\',false) RETURNING id',
      [v.id, dept.id],
    );
    const [result] = await ds.query(
      'INSERT INTO paraclinical_results(step_id,technician_id,"serviceName","isPanicValue") VALUES($1,$2,\'QA test\',false) RETURNING id',
      [step.id, tech.id],
    );
    await reject(() => change(tech, 'NURSE'), /CLS chưa hoàn tất/);
    await ds.query('UPDATE paraclinical_results SET "approvedAt"=now() WHERE id=$1', [result.id]);
    await ds.query("UPDATE visit_steps SET status='COMPLETED' WHERE id=$1", [step.id]);
    await change(tech, 'NURSE');
    assert.equal(
      (await ds.query('SELECT technician_id FROM paraclinical_results WHERE id=$1', [result.id]))[0]
        .technician_id,
      tech.id,
    );
  });
  await check(
    'confirmed Admin promotion records before/after/reason and revokes sessions',
    async () => {
      await ds.getRepository(AuthSession).save({
        userId: nurse.id,
        tokenHash: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 3600000),
        rememberMe: false,
        revokedAt: null,
      });
      await change(nurse, 'ADMIN', { confirmAdminGrant: true });
      assert.equal((await users.findOneByOrFail({ id: nurse.id })).role, 'ADMIN');
      assert.ok(
        (await ds.getRepository(AuthSession).findOneByOrFail({ userId: nurse.id })).revokedAt,
      );
      const log = await ds
        .getRepository(AuditLog)
        .findOneByOrFail({ targetEntityId: nurse.id, action: 'CHANGE_USER_ROLE' });
      assert.equal(log.metadata.before.role, 'NURSE');
      assert.equal(log.metadata.after.role, 'ADMIN');
      assert.ok(log.metadata.reason);
      assert.equal(log.metadata.adminGrantConfirmed, true);
    },
  );
  await check('audit failure rolls back role and session revocation', async () => {
    const n = await user('NURSE');
    await ds.getRepository(AuthSession).save({
      userId: n.id,
      tokenHash: 'b'.repeat(64),
      expiresAt: new Date(Date.now() + 3600000),
      rememberMe: false,
      revokedAt: null,
    });
    await reject(
      () =>
        updateManagedAccount(
          users,
          {
            log: async () => {
              throw Error('Audit unavailable');
            },
          },
          n.id,
          {
            role: 'DOCTOR',
            expectedRole: 'NURSE',
            roleChangeReason: 'QA',
            handoverConfirmed: true,
          },
          actor,
        ),
      /Audit unavailable/,
    );
    assert.equal((await users.findOneByOrFail({ id: n.id })).role, 'NURSE');
    assert.equal(
      (await ds.getRepository(AuthSession).findOneByOrFail({ userId: n.id })).revokedAt,
      null,
    );
  });
  await check(
    'simultaneous cross-demotions recheck actor authority and retain an Admin',
    async () => {
      const a = await user('ADMIN'),
        b = await user('ADMIN');
      const result = await Promise.allSettled(
        [
          [a, b],
          [b, a],
        ].map(([who, target]) =>
          updateManagedAccount(
            users,
            audit,
            target.id,
            {
              role: 'NURSE',
              expectedRole: 'ADMIN',
              roleChangeReason: 'Phân công lại',
              handoverConfirmed: true,
            },
            { id: who.id, role: 'ADMIN' },
          ),
        ),
      );
      assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(
        (await ds.query('SELECT role FROM users WHERE id=ANY($1::uuid[])', [[a.id, b.id]])).filter(
          (u) => u.role === 'ADMIN',
        ).length,
        1,
      );
    },
  );
  await check(
    'new schedule cannot race a role change and leave an invalid assignment',
    async () => {
      const d = await user('DOCTOR');
      const outcomes = await Promise.allSettled([change(d, 'NURSE'), schedule(d)]);
      assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
      const rows = await ds.query(
        'SELECT u.role FROM doctor_schedules s JOIN users u ON u.id=s.doctor_id WHERE s.doctor_id=$1',
        [d.id],
      );
      if (rows.length) assert.equal(rows[0].role, 'DOCTOR');
      await ds.query('DELETE FROM doctor_schedules WHERE doctor_id=$1', [d.id]);
    },
  );
  await check('stale nurse claim after role change is rejected by database', async () => {
    const n = await user('NURSE');
    await change(n, 'LAB_TECHNICIAN');
    await reject(() => visit(null, n.id), /Điều dưỡng/);
  });
  await check('last active Admin cannot be removed even through SQL bypass', async () => {
    await ds.query(`UPDATE users SET "isActive"=false WHERE role='ADMIN' AND id<>$1`, [admin.id]);
    await reject(
      () => ds.query(`UPDATE users SET role='NURSE' WHERE id=$1`, [admin.id]),
      /ít nhất một Admin/,
    );
  });
  await check('migration down/up is reversible without deleting account records', async () => {
    const count = await users.count();
    const qr = ds.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    await migration.down(qr);
    await migration.up(qr);
    await qr.commitTransaction();
    await qr.release();
    assert.equal(await users.count(), count);
  });
  console.log(
    JSON.stringify({ ok: true, passed, database: 'disposable role_qa', realDataChanged: false }),
  );
} finally {
  if (ds.isInitialized) await ds.destroy();
}
