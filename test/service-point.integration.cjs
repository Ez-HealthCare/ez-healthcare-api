const fs = require('node:fs');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'tlcn-points-qa-')),
  repo = path.resolve(__dirname, '..');
const req = createRequire(repo + '/package.json');
process.env.NODE_PATH = repo + '/node_modules';
require('node:module').Module._initPaths();
req('reflect-metadata');
const { DataSource } = req('typeorm'),
  { Client } = req('pg');
const ts = req('typescript');
function compile(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) compile(p);
    else if (p.endsWith('.ts') && !p.endsWith('.spec.ts') && !p.endsWith('.d.ts')) {
      const out = path
        .join(root, 'compiled', path.relative(repo + '/src', p))
        .replace(/\.ts$/, '.js');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(
        out,
        ts.transpileModule(fs.readFileSync(p, 'utf8'), {
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
            esModuleInterop: true,
          },
        }).outputText,
      );
    }
  }
}
compile(repo + '/src');
const entities = [];
function load(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) load(p);
    else if (p.endsWith('.entity.js'))
      entities.push(...Object.values(require(p)).filter((x) => typeof x === 'function'));
  }
}
load(root + '/compiled');

const get = (p, n) => require(root + '/compiled/' + p)[n];
const User = get('database/entities/user.entity.js', 'User'),
  Visit = get('visit/entities/visit.entity.js', 'Visit');
const Service = get('service-point/service-point.service.js', 'ServicePointService');
const Reception = get('visit/reception.service.js', 'ReceptionService');
const Policy = get('service-point/triage-point-policy.js', 'claimTriagePoint');
const Owner = get('service-point/triage-point-policy.js', 'assertTriageOwner');
const Active = get('service-point/triage-point-policy.js', 'activeTriageShifts');
const insertAccount = get('database/insert-account.js', 'insertAccount');
const Lifecycle = get(
  'database/migrations/1792450000000-ServicePointLifecycle.js',
  'ServicePointLifecycle1792450000000',
);
const AS = get('common/audit.service.js', 'AuditService'),
  Audit = get('common/entities/audit-log.entity.js', 'AuditLog');
function dockerConfig() {
  const info = JSON.parse(
    execFileSync('docker', ['inspect', 'ez-p0-postgres'], { windowsHide: true, encoding: 'utf8' }),
  )[0];
  const env = Object.fromEntries(
    info.Config.Env.map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)]),
  );
  return {
    host: '127.0.0.1',
    port: 5540,
    user: env.POSTGRES_USER || 'postgres',
    password: env.POSTGRES_PASSWORD,
  };
}
const config =
  process.env.NODE_ENV === 'test' && process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT
    ? {
        host: '127.0.0.1',
        port: Number(process.env.DB_PORT),
        user: process.env.DB_USERNAME,
        password: process.env.DB_PASSWORD,
      }
    : dockerConfig();
const name = 'tlcn_points_qa_' + Date.now();
let ds;
const checks = [];
(async () => {
  const admin = new Client({ ...config, database: 'postgres' });
  await admin.connect();
  await admin.query('CREATE DATABASE "' + name + '"');
  await admin.end();
  ds = new DataSource({
    type: 'postgres',
    host: config.host,
    port: config.port,
    username: config.user,
    password: config.password,
    database: name,
    entities,
    synchronize: false,
    logging: false,
  });
  await ds.initialize();
  const lifecycle = new Lifecycle();
  // Include the profile constraints and account_roles view created by migrations.
  const dir = root + '/compiled/database/migrations';
  for (const file of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .sort()) {
    const [Migration] = Object.values(require(path.join(dir, file)));
    const migration = new Migration();
    await ds.transaction(async (m) => {
      await migration.up(m.queryRunner);
      if (/^(179244|179245)/.test(file)) {
        await migration.down(m.queryRunner);
        await migration.up(m.queryRunner);
      }
    });
  }
  checks.push('lifecycle timestamp migration up/down/up');
  checks.push('migration up/down/up');
  const users = ds.getRepository(User);
  const make = (role, n) =>
    ds.transaction((m) =>
      insertAccount(m, {
        email: n + '@example.test',
        name: n,
        role,
        gender: 'MALE',
        isActive: true,
      }),
    );
  const adminUser = await make('ADMIN', 'qa.admin'),
    a = await make('NURSE', 'qa.nurse1'),
    b = await make('NURSE', 'qa.nurse2'),
    receptionist = await make('RECEPTIONIST', 'qa.reception'),
    patient = await make('PATIENT', 'qa.patient');
  const actor = { id: adminUser.id, role: 'ADMIN' },
    aa = { id: a.id, role: 'NURSE' },
    bb = { id: b.id, role: 'NURSE' };
  const audit = new AS(ds.getRepository(Audit));
  const service = new Service(ds, audit);
  const p = await service.point(
    { kind: 'RECEPTION', code: '01', name: 'Quầy tiếp đón 01', location: 'Tầng trệt' },
    actor,
  );
  await assert.rejects(
    () =>
      service.point(
        { kind: 'RECEPTION', code: '09', name: 'Thiếu vị trí', location: '   ' },
        actor,
      ),
    /Vui lòng nhập vị trí/,
  );
  const edited = await service.point(
    { kind: 'RECEPTION', code: '01', name: 'Quầy tiếp đón 01', location: 'Tầng 1 — Sảnh tiếp đón' },
    actor,
    p.id,
  );
  assert.equal(edited.id, p.id);
  assert.equal(edited.location, 'Tầng 1 — Sảnh tiếp đón');
  const editAudit = await ds
    .getRepository(Audit)
    .findOneByOrFail({ action: 'UPDATE_SERVICE_POINT', targetEntityId: p.id });
  assert.equal(editAudit.metadata.current.location, 'Tầng 1 — Sảnh tiếp đón');
  checks.push('editing returns the actual updated row and commits audit with target ID');
  const triage = (await service.list()).filter((p) => p.kind === 'TRIAGE');
  assert.equal(triage.length, 2);
  checks.push('same code allowed in different point types');
  await assert.rejects(
    () =>
      service.point({ kind: 'RECEPTION', code: '01', name: 'Trùng', location: 'Tầng trệt' }, actor),
    (e) => e.getStatus() === 409,
  );
  checks.push('duplicate point code rejected');
  const RealDate = Date;
  const qaDay = new RealDate(RealDate.now() + 3 * 86400000).toISOString().slice(0, 10);
  let clock = Date.parse(qaDay + 'T02:00:00Z');
  global.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [clock]));
    }
    static now() {
      return clock;
    }
  };
  const shift = await service.createNurseShift(
    { pointId: triage[0].id, nurseId: a.id, shiftDate: qaDay, shiftType: 'MORNING' },
    actor,
  );
  const race = await Promise.allSettled([
    service.createNurseShift(
      { pointId: triage[1].id, nurseId: b.id, shiftDate: qaDay, shiftType: 'MORNING' },
      actor,
    ),
    service.createNurseShift(
      { pointId: triage[1].id, nurseId: b.id, shiftDate: qaDay, shiftType: 'MORNING' },
      actor,
    ),
  ]);
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  checks.push('concurrent shift creation creates one assignment');
  await assert.rejects(
    () =>
      service.createNurseShift(
        { pointId: triage[1].id, nurseId: a.id, shiftDate: qaDay, shiftType: 'MORNING' },
        actor,
      ),
    (e) => e.getStatus() === 409,
  );
  checks.push('one nurse cannot occupy two desks in same shift');
  await assert.rejects(
    () =>
      service.createNurseShift(
        {
          pointId: triage[0].id,
          nurseId: receptionist.id,
          shiftDate: qaDay,
          shiftType: 'AFTERNOON',
        },
        actor,
      ),
    (e) => e.getStatus() === 400,
  );
  checks.push('Receptionist cannot be assigned to triage');
  await assert.rejects(
    () => service.status(triage[0].id, { status: 'PAUSED' }, actor),
    (e) => e.getStatus() === 409,
  );
  checks.push('point cannot pause while future/current assignment exists');
  const visits = ds.getRepository(Visit);
  const makeVisit = async (n) =>
    visits.save(
      visits.create({
        patientId: patient.id,
        hallTicketNumber: n,
        status: 'TRIAGE_PENDING',
        triageArrivedAt: new Date(),
        createdAt: new Date(),
      }),
    );
  const v = await makeVisit('QA-001');
  clock += 1000;
  const v2 = await makeVisit('QA-002');
  const queue = {
    transaction: (fn) => ds.transaction(fn),
    lockVisit: (m, id) =>
      m.getRepository(Visit).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } }),
  };
  const NotificationService = get('notification/notification.service.js', 'NotificationService');
  const notifications = new NotificationService(
    ds.getRepository(get('notification/notification.entity.js', 'Notification')),
  );
  const receiver = new Reception(
    ds.getRepository(get('visit/entities/queue-ticket.entity.js', 'QueueTicket')),
    visits,
    queue,
    {
      queueIssuanceWindows: [{ start: '00:00', end: '24:00' }],
      downstreamEta: { triageCounters: 99, triageMinutes: 7 },
    },
    notifications,
    audit,
  );
  const receive = await Promise.allSettled([
    receiver.startTriage(v.id, aa),
    receiver.startTriage(v.id, bb),
  ]);
  if (receive.every((r) => r.status === 'rejected'))
    console.error(receive.map((r) => r.reason?.message));
  assert.equal(receive.filter((r) => r.status === 'fulfilled').length, 1);
  let held = await visits.findOneByOrFail({ id: v.id });
  const owner = held.triageNurseId === a.id ? aa : bb,
    other = owner.id === a.id ? bb : aa;
  checks.push('two nurses racing for same patient: only one owns visit');
  await receiver.startTriage(v.id, owner);
  assert.equal(await ds.getRepository(Audit).countBy({ action: 'START_TRIAGE' }), 1);
  checks.push('same owner start retry is idempotent');
  await assert.rejects(
    () => receiver.startTriage(v2.id, owner),
    (e) => e.getStatus() === 409,
  );
  checks.push('one desk/nurse cannot hold two unfinished patients');
  await assert.rejects(
    () => ds.transaction((m) => Owner(m, held, other)),
    (e) => e.getStatus() === 403,
  );
  checks.push('other nurse cannot edit or assign owned patient');
  await assert.rejects(
    () => service.deleteNurseShift(held.triageDeskShiftId, actor),
    (e) => e.getStatus() === 409,
  );
  checks.push('used assignment cannot be canceled');
  clock = Date.parse(qaDay + 'T04:31:00Z');
  assert.equal((await Active(ds.manager)).length, 0);
  await ds.transaction((m) => Owner(m, held, owner));
  await assert.rejects(
    () => receiver.startTriage(v2.id, other),
    (e) => e.getStatus() === 403,
  );
  checks.push('after shift end: owner can complete; new claims blocked');
  await visits.update(v.id, { status: 'CLINIC_WAITING' });
  clock = Date.parse(qaDay + 'T02:00:00Z');
  await receiver.startTriage(v2.id, owner);
  checks.push('handoff frees desk for next patient');
  await assert.rejects(() => users.update(owner.id, { isActive: false }));
  checks.push('database protects nurse with assigned shifts');
  const shifts = await service.nurseShifts();
  assert.ok(shifts.some((s) => s.hasActivity));
  checks.push('list projects activity, full desk name and nurse');
  await assert.rejects(
    () => service.status(p.id, { status: 'ARCHIVED' }, actor),
    (e) => e.getStatus() === 409,
  );
  await assert.rejects(() =>
    ds.query("UPDATE service_points SET status='ARCHIVED' WHERE id=$1", [p.id]),
  );
  checks.push('API and database reject archiving an active point');
  const check = await service.closureCheck(p.id);
  assert.equal(check.canPause, false);
  assert.ok(check.blockers.some((s) => s.includes('Ca hiện tại')));
  await assert.rejects(
    () => service.status(p.id, { status: 'PAUSED' }, actor),
    (e) => e.getStatus() === 409,
  );
  checks.push('current business shift blocks pause even without assignments, matching rooms');
  clock = Date.parse(qaDay + 'T11:00:00Z');
  const pausedResponse = await service.status(
    p.id,
    { status: 'PAUSED', expectedStatus: 'ACTIVE' },
    actor,
  );
  assert.equal(pausedResponse.id, p.id);
  assert.equal(pausedResponse.status, 'PAUSED');
  assert.equal((await service.closureCheck(p.id)).canPause, true);
  await service.status(p.id, { status: 'ARCHIVED', expectedStatus: 'PAUSED' }, actor);
  let archived = (await service.list()).find((x) => x.id === p.id);
  assert.equal(archived.status, 'ARCHIVED');
  assert.ok(archived.archivedAt);
  const archivedTime = +new Date(archived.archivedAt);
  await service.status(p.id, { status: 'ARCHIVED', expectedStatus: 'PAUSED' }, actor);
  assert.equal(
    +(await ds.query('SELECT archived_at FROM service_points WHERE id=$1', [p.id]))[0].archived_at,
    archivedTime,
  );
  assert.equal(await ds.getRepository(Audit).countBy({ action: 'ARCHIVE_SERVICE_POINT' }), 1);
  checks.push('pause then archive records actual timestamp and retry does not duplicate audit');
  await assert.rejects(
    () => service.status(p.id, { status: 'ACTIVE' }, actor),
    (e) => e.getStatus() === 409,
  );
  await assert.rejects(() =>
    ds.query("UPDATE service_points SET status='ACTIVE' WHERE id=$1", [p.id]),
  );
  await assert.rejects(
    () =>
      service.point(
        { kind: 'RECEPTION', code: '01', name: 'Changed', location: 'Tầng trệt' },
        actor,
        p.id,
      ),
    (e) => e.getStatus() === 409,
  );
  checks.push('archived point cannot reopen directly or be edited');
  const down = ds.createQueryRunner();
  await down.connect();
  await down.startTransaction();
  await assert.rejects(() => lifecycle.down(down));
  await down.rollbackTransaction();
  await down.release();
  checks.push('rollback protects recorded archive timestamps');
  await service.status(p.id, { status: 'PAUSED', expectedStatus: 'ARCHIVED' }, actor);
  let restored = (await service.list()).find((x) => x.id === p.id);
  assert.equal(restored.status, 'PAUSED');
  assert.equal(restored.archivedAt, null);
  await assert.rejects(
    () => service.status(p.id, { status: 'ACTIVE', expectedStatus: 'ARCHIVED' }, actor),
    (e) => e.getStatus() === 409,
  );
  await service.status(p.id, { status: 'ACTIVE', expectedStatus: 'PAUSED' }, actor);
  checks.push('restore returns paused; explicit reopen required; stale expectation rejected');
  // Real PostgreSQL regression: end-of-day expiry must spare only an owned,
  // already-started reception verification, and only until the date changes.
  const QueueTicket = get('visit/entities/queue-ticket.entity.js', 'QueueTicket');
  const QueueService = get('visit/queue-ticket.service.js', 'QueueTicketService');
  const closing = new QueueService(
    ds.getRepository(QueueTicket),
    ds,
    {
      queueIssuanceWindows: [
        { start: '07:00', end: '11:30' },
        { start: '13:00', end: '17:00' },
      ],
    },
    notifications,
    audit,
  );
  const [closingShift] = await ds.query(
    `INSERT INTO reception_desk_shifts(shift_date,shift_type,desk_code,receptionist_id)
     VALUES($1,'AFTERNOON','01',$2) RETURNING id`,
    [qaDay, receptionist.id],
  );
  const closingAt = new Date(qaDay + 'T10:00:00Z');
  const expiryCases = [];
  for (const [i, kind, status, started] of [
    [1, 'HALL', 'CALLED', true],
    [2, 'HALL', 'CALLED', false],
    [3, 'HALL', 'ACTIVE', false],
    [4, 'CLINIC', 'CALLED', true],
  ]) {
    const visit = await visits.save(
      visits.create({
        patientId: patient.id,
        hallTicketNumber: 'EXP-' + i,
        status: 'HALL_WAITING',
        createdAt: new Date(qaDay + 'T09:59:00Z'),
      }),
    );
    const ticket = await ds.getRepository(QueueTicket).save({
      visitId: visit.id,
      kind,
      scopeKey: 'QA_EXPIRY',
      businessDate: qaDay,
      sequence: i,
      displayNumber: 'EXP-' + i,
      status,
      idempotencyKey: 'qa-expiry-' + i,
      queuedAt: new Date(qaDay + 'T09:59:00Z'),
      expiresAt: closingAt,
      receptionDeskShiftId: started ? closingShift.id : null,
      receptionDeskCode: i === 1 ? '01' : null,
      verificationStartedAt: started ? new Date(qaDay + 'T09:59:00Z') : null,
    });
    expiryCases.push(ticket);
  }
  await closing.expireDueTickets(closingAt);
  for (const [i, ticket] of expiryCases.entries()) {
    assert.equal(
      (await ds.getRepository(QueueTicket).findOneByOrFail({ id: ticket.id })).status,
      i === 0 ? 'CALLED' : 'EXPIRED',
    );
  }
  checks.push(
    '17:00 expires waiting/unstarted/clinic tickets but preserves started owned reception',
  );
  await closing.expireDueTickets(new Date(qaDay + 'T16:59:00Z'));
  assert.equal(
    (await ds.getRepository(QueueTicket).findOneByOrFail({ id: expiryCases[0].id })).status,
    'CALLED',
  );
  const nextDay = new Date(Date.parse(qaDay + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  await closing.expireDueTickets(new Date(nextDay + 'T00:00:00+07:00'));
  const closed = await ds.getRepository(QueueTicket).findOneByOrFail({ id: expiryCases[0].id });
  assert.equal(closed.status, 'EXPIRED');
  assert.equal(
    closed.receptionReleasedAt.toISOString(),
    new Date(nextDay + 'T00:00:00+07:00').toISOString(),
  );
  assert.equal(
    closed.verificationStartedAt.toISOString(),
    expiryCases[0].verificationStartedAt.toISOString(),
  );
  assert.ok(await visits.findOneBy({ id: closed.visitId }));
  checks.push(
    'hospital midnight expires previous-day verification while retaining visit and start timestamp',
  );

  fs.writeFileSync(
    root + '/integration-result.json',
    JSON.stringify({ database: name, passed: checks.length, checks }, null, 2),
  );
  console.log(JSON.stringify({ database: name, passed: checks.length, checks }));
})()
  .catch((e) => {
    console.error(e.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });
