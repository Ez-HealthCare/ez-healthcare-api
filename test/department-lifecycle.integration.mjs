import { insertAccount } from '../dist/database/insert-account.js';
import { AdminService } from '../dist/admin/admin.service.js';
import { restoreDepartment } from '../dist/admin/department-lifecycle.js';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { TriageDagService } from '../dist/triage/triage-dag.service.js';
import { Visit } from '../dist/visit/entities/visit.entity.js';
import { VisitOrder } from '../dist/visit/entities/visit-order.entity.js';
import { VisitStep } from '../dist/visit/entities/visit-step.entity.js';
import { TriageRule } from '../dist/triage/entities/triage-rule.entity.js';
import { VisitVital } from '../dist/visit/entities/visit-vital.entity.js';
import { Department } from '../dist/department/entities/department.entity.js';
import { AuditLog } from '../dist/common/entities/audit-log.entity.js';
import { AuditService } from '../dist/common/audit.service.js';
import { changeDepartment, departmentClosureCheck } from '../dist/admin/department-lifecycle.js';
assert.equal(process.env.DB_DATABASE, 'room_qa');
assert.ok(process.env.DB_PORT);
const root = new URL('../dist/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const ds = new DataSource({
  type: 'postgres',
  host: '127.0.0.1',
  port: Number(process.env.DB_PORT),
  username: process.env.DB_USERNAME ?? 'postgres',
  password: process.env.DB_PASSWORD ?? 'room_qa_only',
  database: 'room_qa',
  entities: [root + '/**/*.entity.js'],
  migrations: [root + '/database/migrations/*.js'],
  synchronize: false,
});
let passed = 0;
const test = async (name, run) => {
  await run();
  console.log('PASS ' + name);
  passed++;
};
try {
  await ds.initialize();
  await ds.runMigrations({ transaction: 'each' });
  const rooms = ds.getRepository(Department),
    audit = new AuditService(ds.getRepository(AuditLog));
  const [{ id: specialtyId }] = await ds.query("SELECT id FROM specialties WHERE code='NTQ'");
  const user = (role) =>
    ds.transaction((m) =>
      insertAccount(m, {
        email: 'qa-' + role + '@example.test',
        name: 'QA ' + role,
        role,
        specialtyId: role === 'DOCTOR' ? specialtyId : null,
      }),
    );
  const admin = await user('ADMIN'),
    doctor = await user('DOCTOR'),
    patient = await user('PATIENT');
  const actor = { id: admin.id, role: 'ADMIN' },
    after = new Date('2026-11-26T11:00:00Z');
  let seq = 900;
  const room = async (extra = {}) =>
    rooms.save(
      rooms.create({
        code: 'P.' + seq++,
        name: 'QA room',
        roomType: 'CONSULTATION',
        specialtyId: extra.roomType ? null : specialtyId,
        isActive: true,
        ...extra,
      }),
    );
  const check = async (r, now = after) => ds.transaction((m) => departmentClosureCheck(m, r, now));
  const change = (r, values, archive = false, a = audit) =>
    changeDepartment(rooms, a, r.id, values, actor, archive, after);
  const schedule = (r, date) =>
    ds.query(
      'INSERT INTO doctor_schedules(doctor_id,department_id,"shiftDate","shiftType") VALUES($1,$2,$3,$4)',
      [doctor.id, r.id, date, 'MORNING'],
    );
  const visit = async (r, status = 'CLINIC_WAITING') => {
    const [v] = await ds.query(
      'INSERT INTO visits(patient_id,"hallTicketNumber",initial_department_id,current_department_id,status) VALUES($1,$2,$3,$3,$4) RETURNING id',
      [patient.id, 'QA-' + randomUUID().slice(0, 8), r.id, status],
    );
    return v;
  };
  await test('current shift blocks even an empty CLS room', async () => {
    const r = await room({ roomType: 'LABORATORY' });
    assert.equal((await check(r, new Date('2026-11-26T01:00:00Z'))).canPause, false);
  });
  await test('future schedules block pause across week/month', async () => {
    const r = await room();
    await schedule(r, '2027-05-01');
    assert.equal((await check(r)).canPause, false);
    await assert.rejects(change(r, { isActive: false }));
  });
  let archived, historical;
  await test('old schedules and completed visits survive pause and archive', async () => {
    const r = await room();
    await schedule(r, '2026-11-20');
    const v = await visit(r, 'COMPLETED');
    assert.equal((await check(r)).canPause, true);
    await change(r, { isActive: false });
    r.isActive = false;
    archived = await change(r, {}, true);
    historical = v;
    assert.ok(archived.archivedAt);
    assert.equal(
      (
        await ds.query('SELECT count(*)::int AS n FROM doctor_schedules WHERE department_id=$1', [
          r.id,
        ])
      )[0].n,
      1,
    );
    assert.equal(
      (
        await ds.query(
          'SELECT d.code FROM visits v JOIN departments d ON d.id=v.initial_department_id WHERE v.id=$1',
          [v.id],
        )
      )[0].code,
      r.code,
    );
  });
  await test('archived room excluded from active catalog and cannot reopen', async () => {
    assert.equal(await rooms.count({ where: { id: archived.id, isActive: true } }), 0);
    await assert.rejects(change(archived, { isActive: true }));
  });
  await test('active room cannot be archived directly', async () => {
    await assert.rejects(change(await room(), {}, true), /Cần tạm dừng/);
  });
  await test('unfinished patient including temporarily absent blocks pause', async () => {
    const r = await room();
    await visit(r, 'TEMPORARILY_ABSENT');
    await assert.rejects(change(r, { isActive: false }));
  });
  await test('pending CLS blocks even when visit currently belongs to another room', async () => {
    const r = await room({ roomType: 'LABORATORY' }),
      primary = await room();
    const v = await visit(primary, 'PARACLINICAL_PENDING');
    await ds.query('INSERT INTO visit_steps(visit_id,department_id,status) VALUES($1,$2,$3)', [
      v.id,
      r.id,
      'PENDING',
    ]);
    assert.equal((await check(r)).work.steps, 1);
    await assert.rejects(change(r, { isActive: false }));
  });
  await test('no new schedule/visit/CLS step may reference archived room', async () => {
    await assert.rejects(
      schedule(archived, '2027-06-01'),
      (e) => e.driverError?.constraint === 'department_available',
    );
    await assert.rejects(
      visit(archived),
      (e) => e.driverError?.constraint === 'department_available',
    );
    await assert.rejects(
      ds.query('INSERT INTO visit_steps(visit_id,department_id,status) VALUES($1,$2,$3)', [
        historical.id,
        archived.id,
        'PENDING',
      ]),
      (e) => e.driverError?.constraint === 'department_available',
    );
  });
  await test('audit error rolls back state change', async () => {
    const r = await room();
    await assert.rejects(
      change(r, { isActive: false }, false, {
        log: async () => {
          throw Error('audit unavailable');
        },
      }),
    );
    assert.equal((await rooms.findOneByOrFail({ id: r.id })).isActive, true);
  });
  await test('pause/archive audit retain actor and room', async () => {
    const rows = await ds.query(
      'SELECT action,actor_id FROM audit_logs WHERE target_entity_id=$1 ORDER BY created_at',
      [archived.id],
    );
    assert.deepEqual(
      rows.map((x) => x.action),
      ['PAUSE_DEPARTMENT', 'ARCHIVE_DEPARTMENT'],
    );
    assert.ok(rows.every((x) => x.actor_id === admin.id));
  });
  await test('new assignment waits for pause transaction then is rejected', async () => {
    const r = await room();
    const qr = ds.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    await qr.query('SELECT id FROM departments WHERE id=$1 FOR UPDATE', [r.id]);
    await qr.query('UPDATE departments SET "isActive"=false WHERE id=$1', [r.id]);
    let settled = false;
    const incoming = schedule(r, '2027-07-01')
      .then(
        () => ({ ok: true }),
        (e) => ({ ok: false, e }),
      )
      .finally(() => {
        settled = true;
      });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(settled, false);
    await qr.commitTransaction();
    await qr.release();
    const result = await incoming;
    assert.equal(result.ok, false);
    assert.equal(result.e.driverError.constraint, 'department_available');
  });
  await test('clinical orders reject a paused CLS room without leaving an order or steps', async () => {
    const primary = await room(),
      target = await room({ roomType: 'LABORATORY' });
    const v = await visit(primary, 'IN_EXAMINATION');
    await ds.query('UPDATE visits SET current_doctor_id=$1 WHERE id=$2', [doctor.id, v.id]);
    await ds.getRepository(VisitVital).save(
      ds.getRepository(VisitVital).create({
        visitId: v.id,
        nurseId: admin.id,
        bloodPressureSystolic: 120,
        bloodPressureDiastolic: 80,
        heartRate: 80,
        temperature: 37,
        spo2: 98,
        respiratoryRate: 18,
      }),
    );
    await change(target, { isActive: false });
    const service = new TriageDagService(
      ds.getRepository(Visit),
      ds.getRepository(VisitOrder),
      ds.getRepository(VisitStep),
      rooms,
      ds.getRepository(TriageRule),
    );
    await assert.rejects(
      service.processClinicalOrders(v.id, doctor.id, { orders: [target.code] }),
      /tạm dừng/,
    );
    assert.equal(await ds.getRepository(VisitOrder).count({ where: { visitId: v.id } }), 0);
    assert.equal(await ds.getRepository(VisitStep).count({ where: { visitId: v.id } }), 0);
    assert.equal(
      (await ds.getRepository(Visit).findOneByOrFail({ id: v.id })).status,
      'IN_EXAMINATION',
    );
  });

  await test('archived catalog is separated from managed catalog', async () => {
    const service = { departmentRepository: rooms };
    const hidden = await AdminService.prototype.listDepartments.call(service, true);
    const managed = await AdminService.prototype.listDepartments.call(service, false);
    assert.ok(hidden.some((room) => room.id === archived.id));
    assert.ok(!managed.some((room) => room.id === archived.id));
  });
  await test('restore preserves identity/history but does not reactivate', async () => {
    const restored = await restoreDepartment(rooms, audit, archived.id, actor);
    assert.equal(restored.id, archived.id);
    assert.equal(restored.code, archived.code);
    assert.equal(restored.isActive, false);
    assert.equal(restored.archivedAt, null);
    const managed = await AdminService.prototype.listDepartments.call(
      { departmentRepository: rooms },
      false,
    );
    assert.ok(managed.some((room) => room.id === restored.id && room.isActive === false));
    assert.equal(
      (await ds.query('SELECT current_department_id FROM visits WHERE id=$1', [historical.id]))[0]
        .current_department_id,
      restored.id,
    );
    await assert.rejects(
      schedule(restored, '2027-08-01'),
      (e) => e.driverError?.constraint === 'department_available',
    );
    await assert.rejects(
      restoreDepartment(rooms, audit, archived.id, actor),
      /không ở trạng thái lưu trữ/,
    );
    assert.equal(
      (
        await ds.query(
          "SELECT count(*)::int AS n FROM audit_logs WHERE target_entity_id=$1 AND action='RESTORE_DEPARTMENT'",
          [restored.id],
        )
      )[0].n,
      1,
    );
  });
  await test('restore audit failure rolls back archived state', async () => {
    const r = await room({ isActive: false, archivedAt: new Date() });
    await assert.rejects(
      restoreDepartment(
        rooms,
        {
          log: async () => {
            throw Error('audit failed');
          },
        },
        r.id,
        actor,
      ),
    );
    assert.ok((await rooms.findOneByOrFail({ id: r.id })).archivedAt);
  });
  await test('concurrent restore is serialized and emits only one event', async () => {
    const r = await room({ isActive: false, archivedAt: new Date() });
    const results = await Promise.allSettled([
      restoreDepartment(rooms, audit, r.id, actor),
      restoreDepartment(rooms, audit, r.id, actor),
    ]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(
      (
        await ds.query(
          "SELECT count(*)::int AS n FROM audit_logs WHERE target_entity_id=$1 AND action='RESTORE_DEPARTMENT'",
          [r.id],
        )
      )[0].n,
      1,
    );
  });
  console.log(JSON.stringify({ ok: true, passed, database: 'room_qa' }));
} finally {
  if (ds.isInitialized) await ds.destroy();
}
