// Run after build, migrations and seed in a disposable local test database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import request from 'supertest';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.DB_HOST, '127.0.0.1');
assert.match(process.env.DB_DATABASE ?? '', /_test$/);
let mail;
const inbox = createServer(async (req, res) => {
  let data = '';
  for await (const chunk of req) data += chunk;
  mail = JSON.parse(data);
  res.end('{}');
});
inbox.listen(0, '127.0.0.1');
await once(inbox, 'listening');
process.env.BREVO_API_KEY = ' ';
process.env.OTP_DEBUG = 'false';
process.env.OTP_DELIVERY_URL = 'http://127.0.0.1:' + inbox.address().port;
let app;
try {
  const { AppModule } = await import('../dist/app.module.js');
  const { SEED_USERS } = await import('../dist/common/constants/seed.constants.js');
  app = await NestFactory.create(AppModule, { logger: ['error'], abortOnError: false });
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  const api = request(app.getHttpServer());
  const login = (email, password) => api.post('/auth/login').send({ email, password }).expect(200);
  const admin = SEED_USERS.find((u) => u.role === 'ADMIN');
  const token = (await login(admin.email, admin.passwordRaw)).body.accessToken;
  const adminGet = (path) =>
    api
      .get('/admin/' + path)
      .auth(token, { type: 'bearer' })
      .expect(200);
  const stats = (await adminGet('stats')).body;
  assert.ok(stats.users.byRole.PATIENT > 0);
  const specialties = (await adminGet('specialties')).body;
  const specialtyId = specialties.find((s) => s.code === 'NTQ').id;
  const otherId = specialties.find((s) => s.code === 'TM').id;
  const post = (path, data, status) =>
    api
      .post('/admin/' + path)
      .auth(token, { type: 'bearer' })
      .send(data)
      .expect(status);
  const doctor = { email: randomUUID() + '@example.test', name: 'Test Doctor', role: 'DOCTOR' };
  await post('users', doctor, 400);
  const created = (await post('users', { ...doctor, specialtyId }, 201)).body;
  assert.match(created.staffCode, /^NV[0-9]+$/);
  const found = (await adminGet('users?role=DOCTOR&search=' + created.staffCode)).body.items;
  assert.equal(found.length, 1);
  assert.equal(found[0].specialtyId, specialtyId);
  const email = randomUUID() + '@example.test';
  const staff = await api
    .post('/admin/users')
    .auth(token, { type: 'bearer' })
    .send({ email, name: 'Test Staff', role: 'NURSE' })
    .expect(201);
  assert.equal(staff.body.activationEmailSent, true);
  assert.equal(staff.body.password, undefined);
  assert.equal(staff.body.debugTemporaryPassword, undefined);
  assert.equal(mail.To[0].Email, email);
  const temp = /Mat khau tam: (\S+)\. Vui/.exec(mail.Text)[1];
  const pending = (await login(email, temp)).body.accessToken;
  const me = (t) => api.get('/auth/me').auth(t, { type: 'bearer' });
  assert.equal((await me(pending).expect(200)).body.mustChangePassword, true);
  const blocked = await api.get('/admin/users').auth(pending, { type: 'bearer' }).expect(403);
  assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');
  const change = (newPassword) =>
    api
      .post('/auth/change-initial-password')
      .auth(pending, { type: 'bearer' })
      .send({ newPassword });
  await change(temp).expect(400);
  const newPassword = randomUUID() + 'Az1';
  const fresh = (await change(newPassword).expect(200)).body.accessToken;
  await me(pending).expect(401);
  const user = (await me(fresh).expect(200)).body;
  assert.equal(user.mustChangePassword, false);
  assert.equal(user.role, 'NURSE');
  await login(email, newPassword);
  const update = (data, status) =>
    api
      .put('/admin/users/' + user.id)
      .auth(token, { type: 'bearer' })
      .send(data)
      .expect(status);
  const details = async () => (await adminGet('users/' + user.id)).body;
  const before = await details();
  assert.equal(before.staffCode, staff.body.staffCode);
  assert.equal(before.password, undefined);
  await api.get('/admin/users').auth(fresh, { type: 'bearer' }).expect(403);
  await post('users', { email, name: 'Test duplicate', role: 'NURSE' }, 409);
  await post('users', { ...doctor, role: 'PATIENT' }, 400);
  await post('users', { ...doctor, role: 'ADMIN' }, 400);
  await update({ name: 'QA updated', gender: 'FEMALE' }, 200);
  assert.equal((await details()).name, 'QA updated');
  const status = async (isActive, expected) =>
    api
      .patch('/admin/users/' + user.id + '/status')
      .auth(token, { type: 'bearer' })
      .send({ isActive })
      .expect(expected);
  await status(false, 200);
  await me(fresh).expect(401);
  await api.post('/auth/login').send({ email, password: newPassword }).expect(401);
  await status(true, 200);
  const unlocked = (await login(email, newPassword)).body.accessToken;
  const resetPassword = randomUUID() + 'Ab8';
  await post('users/' + user.id + '/reset-password', { newPassword: resetPassword }, 201);
  await me(unlocked).expect(401);
  await api.post('/auth/login').send({ email, password: newPassword }).expect(401);
  const reset = (await login(email, resetPassword)).body.accessToken;
  const changeRole = {
    role: 'DOCTOR',
    expectedRole: 'NURSE',
    roleChangeReason: 'Test',
    handoverConfirmed: true,
  };
  await update(changeRole, 400);
  await update({ ...changeRole, specialtyId }, 200);
  await me(reset).expect(401);
  assert.equal((await details()).staffCode, before.staffCode);
  assert.equal((await details()).role, 'DOCTOR');
  const schedule = { doctorId: user.id, shiftDate: '2099-12-20', shiftType: 'MORNING' };
  const code = 'QA.' + randomUUID().slice(0, 8);
  const room = { name: 'Test room', roomType: 'CONSULTATION', code };
  await post('departments', room, 400);
  await post('departments', { ...room, specialtyId }, 201);
  await post('schedules', { ...schedule, departmentCode: 'P.103' }, 409);
  const shift = (await post('schedules', { ...schedule, departmentCode: code }, 201)).body;
  await status(false, 409);
  await update({ specialtyId: otherId }, 409);
  await api
    .delete('/admin/schedules/' + shift.id)
    .auth(token, { type: 'bearer' })
    .expect(200);
  await update({ specialtyId: otherId }, 200);
  assert.equal((await details()).specialtyId, otherId);
  await update({ ...changeRole, role: 'RECEPTIONIST', expectedRole: 'DOCTOR' }, 200);
  const receptionist = await details();
  assert.equal(receptionist.role, 'RECEPTIONIST');
  assert.equal(receptionist.specialtyId, null);
  assert.equal(receptionist.staffCode, before.staffCode);
  const patient = SEED_USERS.find((u) => u.role === 'PATIENT');
  const session = await login(patient.email, patient.passwordRaw);
  assert.equal((await me(session.body.accessToken).expect(200)).body.role, 'PATIENT');
  console.log(
    'PASS: email activation, permissions, profile, lock/unlock, password reset, role, specialty, schedule, session revocation and patient login',
  );
} finally {
  inbox.close();
  await app?.close();
}
