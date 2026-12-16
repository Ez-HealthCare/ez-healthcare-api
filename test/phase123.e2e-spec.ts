import { insertAccount } from '../src/database/insert-account';
import { ReceptionDeskShift } from '../src/visit/entities/reception-desk-shift.entity';
import { VisitStep } from '../src/visit/entities/visit-step.entity';
import { StepStatus } from '../src/visit/enums/step-status.enum';
import { VisitVital } from '../src/visit/entities/visit-vital.entity';
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureAuthHttp } from '../src/auth/configure-auth-http';
import { ApiConfigService } from '../src/config/api-config.service';
import { User } from '../src/database/entities/user.entity';
import { AuthSession } from '../src/auth/entities/auth-session.entity';
import { Department } from '../src/department/entities/department.entity';
import { DoctorSchedule } from '../src/department/entities/doctor-schedule.entity';
import { TriageRule } from '../src/triage/entities/triage-rule.entity';
import { Visit } from '../src/visit/entities/visit.entity';
import { VisitStatus } from '../src/visit/enums/visit-status.enum';
import { Role } from '../src/user/enums/role.enum';
import { RoomType } from '../src/department/enums/room-type.enum';
import { getBusinessTime } from '../src/visit/business-time';

const isolatedDescribe =
  process.env.DB_DATABASE === 'phase123' && process.env.DB_USERNAME === 'phase123'
    ? describe
    : describe.skip;
isolatedDescribe('Phase 1–3 isolated PostgreSQL workflow', () => {
  let app: INestApplication, db: DataSource, jwt: JwtService;
  let nurse: User, receptionist: User, doctor: User, patient: User;
  let nurseCookie: string, deskCookie: string, patientCookie: string;
  let visitId: string;
  let specialtyId: string;
  const asUser = async (user: User) => {
    const session = await db.getRepository(AuthSession).save({
      userId: user.id,
      tokenHash: 'phase123-isolated',
      expiresAt: new Date(Date.now() + 3600000),
      rememberMe: false,
      revokedAt: null,
    });
    return 'ez_access=' + jwt.sign({ sub: user.id, sid: session.id });
  };
  const user = (role: Role, suffix: string) =>
    db.transaction((m) =>
      insertAccount(m, {
        email: suffix + '@phase123.test',
        name: 'Kiểm thử ' + suffix,
        role,
        specialtyId: role === Role.DOCTOR ? specialtyId : null,
        isActive: true,
        phone: '0901234567',
        gender: 'FEMALE',
        dateOfBirth: new Date('1990-01-01'),
        nationalId: suffix === 'patient' ? '123456789012' : undefined,
      }),
    );
  const normal = {
    chiefComplaint: 'Ho kéo dài',
    symptomCodes: ['COUGH'],
    noCurrentSymptoms: false,
    bloodPressureSystolic: 120,
    bloodPressureDiastolic: 80,
    heartRate: 75,
    temperature: 37,
    spo2: 98,
    respiratoryRate: 16,
  };
  beforeAll(async () => {
    if (process.env.DB_DATABASE !== 'phase123' || process.env.DB_USERNAME !== 'phase123')
      throw new Error('Requires disposable phase123 test database.');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureAuthHttp(app, module.get(ApiConfigService));
    await app.init();
    db = module.get(DataSource);
    jwt = module.get(JwtService);
    await db.query('TRUNCATE TABLE users, departments, triage_rules, visits CASCADE');
    specialtyId = (await db.query("SELECT id FROM specialties WHERE code='HH'"))[0].id;
    [nurse, receptionist, doctor, patient] = await Promise.all([
      user(Role.NURSE, 'nurse'),
      user(Role.RECEPTIONIST, 'desk'),
      user(Role.DOCTOR, 'doctor'),
      user(Role.PATIENT, 'patient'),
    ]);
    [nurseCookie, deskCookie, patientCookie] = await Promise.all([
      asUser(nurse),
      asUser(receptionist),
      asUser(patient),
    ]);
    const department = await db.getRepository(Department).save({
      code: 'P.501',
      name: 'Phòng Hô hấp kiểm thử',
      roomType: RoomType.CONSULTATION,
      specialtyId,
      isActive: true,
      maxQuotaPerSlot: 30,
      avgServiceTimeMin: 15,
      floor: 1,
    });
    const manual = await db.getRepository(Department).save({
      code: 'P.502',
      name: 'Phòng khác kiểm thử',
      roomType: RoomType.CONSULTATION,
      specialtyId,
      isActive: true,
      maxQuotaPerSlot: 30,
      avgServiceTimeMin: 15,
      floor: 1,
    });
    const time = getBusinessTime(new Date(), module.get(ApiConfigService).queueIssuanceWindows);
    await db.getRepository(DoctorSchedule).save({
      doctorId: doctor.id,
      departmentId: department.id,
      shiftDate: new Date(time.businessDate),
      shiftType: time.shiftType!,
    });
    await db.getRepository(TriageRule).save({
      symptomCode: 'COUGH',
      symptomName: 'Ho',
      targetDepartmentId: department.id,
      priorityWeight: 2,
      isRedFlag: false,
    });
    expect(manual.id).toBeDefined();
  });
  afterAll(async () => {
    if (
      process.env.PHASE123_BROWSER_FIXTURES &&
      app &&
      db?.isInitialized &&
      nurse &&
      receptionist
    ) {
      const browserPatient = await db.transaction((m) =>
        insertAccount(m, {
          email: 'browser@phase123.test',
          name: 'Nguyễn An Kiểm Thử',
          role: Role.PATIENT,
          isActive: true,
          phone: '0901234567',
          gender: 'FEMALE',
          dateOfBirth: new Date('1990-01-01'),
          nationalId: '211111111111',
        }),
      );
      const v = await db.getRepository(Visit).save({
        patientId: browserPatient.id,
        hallTicketNumber: 'A-UI123',
        status: VisitStatus.HALL_WAITING,
        isPriority: false,
      });
      writeFileSync(
        process.env.PHASE123_BROWSER_FIXTURES!,
        JSON.stringify({
          visitId: v.id,
          patientCookie: await asUser(browserPatient),
          nurseCookie,
          deskCookie,
        }),
      );
    }
    if (app) await app.close();
  });

  it('creates a hall ticket before any symptoms and blocks legacy endpoints', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/visits/hall-ticket')
      .set('Cookie', patientCookie)
      .set('Idempotency-Key', 'phase123-hall')
      .send({})
      .expect(201);
    visitId = result.body.visitId;
    expect(visitId).toBeDefined();
    expect(
      (await db.getRepository(Visit).findOneByOrFail({ id: visitId })).patientDeclaration,
    ).toBeNull();
    await request(app.getHttpServer())
      .post('/api/reception-requests/me/submit')
      .set('Cookie', patientCookie)
      .expect(404);
  });
  it('persists per-Visit drafts, enforces ownership and handles real competing revisions', async () => {
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/symptoms`)
      .set('Cookie', patientCookie)
      .send({ revision: 0, chiefComplaint: 'Ho nhẹ', symptomCodes: ['COUGH'], completed: false })
      .expect(200);
    const stranger = await user(Role.PATIENT, 'stranger');
    const cookie = await asUser(stranger);
    await request(app.getHttpServer())
      .get(`/api/visits/${visitId}/symptoms`)
      .set('Cookie', cookie)
      .expect(403);
    const raced = await Promise.all(
      ['A', 'B'].map((value) =>
        request(app.getHttpServer())
          .put(`/api/visits/${visitId}/symptoms`)
          .set('Cookie', patientCookie)
          .send({ revision: 1, chiefComplaint: value, symptomCodes: ['COUGH'], completed: true }),
      ),
    );
    expect(raced.map((result) => result.status).sort()).toEqual([200, 409]);
  });
  it('verifies with unfinished declaration, refuses reason-less rejection and pauses missing documents', async () => {
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/symptoms`)
      .set('Cookie', patientCookie)
      .send({ revision: 2, chiefComplaint: 'Chưa hoàn tất', completed: false })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/reception/call`)
      .set('Cookie', deskCookie)
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/verify`)
      .set('Cookie', deskCookie)
      .send({ nationalIdVerified: false })
      .expect(400);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/reception/pause`)
      .set('Cookie', deskCookie)
      .send({ reason: 'Thiếu giấy tờ đối chiếu; bổ sung trong buổi' })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/reception/recall`)
      .set('Cookie', deskCookie)
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/reception/call`)
      .set('Cookie', deskCookie)
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/verify`)
      .set('Cookie', deskCookie)
      .send({ nationalIdVerified: true })
      .expect(200);
    expect((await db.getRepository(Visit).findOneByOrFail({ id: visitId })).status).toBe(
      VisitStatus.TRIAGE_PENDING,
    );
  });
  it('locks patient at real triage start, keeps the original and persists Nurse additions', async () => {
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/station-arrival/triage`)
      .set('Cookie', patientCookie)
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/triage/start`)
      .set('Cookie', nurseCookie)
      .expect(201);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/symptoms`)
      .set('Cookie', patientCookie)
      .send({ revision: 3, chiefComplaint: 'Không được sửa nữa' })
      .expect(409);
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/symptoms`)
      .set('Cookie', nurseCookie)
      .send({ revision: 0, chiefComplaint: 'Ho kéo dài', symptomCodes: ['COUGH'] })
      .expect(200);
    const saved = await db.getRepository(Visit).findOneByOrFail({ id: visitId });
    expect(saved.patientDeclaration?.chiefComplaint).toBe('Chưa hoàn tất');
    expect(saved.nurseDeclaration?.chiefComplaint).toBe('Ho kéo dài');
    const rec = await request(app.getHttpServer())
      .get(`/api/visits/${visitId}/recommendation`)
      .set('Cookie', nurseCookie)
      .expect(200);
    expect(rec.body.recommendedDepartment.code).toBe('P.501');
    expect(rec.body.evidence[0].symptomCode).toBe('COUGH');
  });
  it('completes intake, requires override reasons and assigned-room schedule, preserves Reception identity', async () => {
    await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/intake`)
      .set('Cookie', nurseCookie)
      .send({ ...normal, declarationRevision: 1 })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/assign-clinic`)
      .set('Cookie', nurseCookie)
      .set('Idempotency-Key', 'manual-no-reason')
      .send({ departmentCode: 'P.502' })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/assign-clinic`)
      .set('Cookie', nurseCookie)
      .set('Idempotency-Key', 'manual-no-schedule')
      .send({ departmentCode: 'P.502', overrideReason: 'Đánh giá trực tiếp' })
      .expect(409);
    const assigned = await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/assign-clinic`)
      .set('Cookie', nurseCookie)
      .set('Idempotency-Key', 'phase123-assign')
      .send({ departmentCode: 'P.501' })
      .expect(200);
    expect(assigned.body.clinicTicketNumber).toBeDefined();
    const visit = await db.getRepository(Visit).findOneByOrFail({ id: visitId });
    expect(visit.status).toBe(VisitStatus.CLINIC_WAITING);
    expect(visit.receptionistId).toBe(receptionist.id);
    expect(visit.triageNurseId).toBe(nurse.id);
  });
  it('R1 hands the assigned patient to Doctor, concludes once and exposes only the owner record', async () => {
    const doctorCookie = await asUser(doctor);
    const outsider = await user(Role.PATIENT, 'r1-outsider');
    const outsiderCookie = await asUser(outsider);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/station-arrival/clinic`)
      .query({
        ticketNumber: (await db.getRepository(Visit).findOneByOrFail({ id: visitId }))
          .clinicTicketNumber,
      })
      .set('Cookie', patientCookie)
      .expect(201);
    const called = await request(app.getHttpServer())
      .put(`/api/visits/${visitId}/call`)
      .set('Cookie', doctorCookie)
      .expect(200);
    expect(called.body.status).toBe(VisitStatus.CLINIC_CALLED);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/start-exam`)
      .set('Cookie', nurseCookie)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/start-exam`)
      .set('Cookie', doctorCookie)
      .expect(201);
    const started = await db.getRepository(Visit).findOneByOrFail({ id: visitId });
    expect(started.status).toBe(VisitStatus.IN_EXAMINATION);
    expect(started.currentDoctorId).toBe(doctor.id);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/conclusion`)
      .set('Cookie', doctorCookie)
      .send({ icd10Code: '' })
      .expect(400);
    expect((await db.getRepository(Visit).findOneByOrFail({ id: visitId })).status).toBe(
      VisitStatus.IN_EXAMINATION,
    );
    const conclusion = {
      icd10Code: 'Z00.0',
      icd10Name: 'KIỂM THỬ R1',
      doctorNotes: 'Dữ liệu giả phục vụ QA',
      items: [],
    };
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/conclusion`)
      .set('Cookie', doctorCookie)
      .send(conclusion)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/visits/${visitId}/conclusion`)
      .set('Cookie', doctorCookie)
      .send(conclusion)
      .expect(409);
    const dossier = await request(app.getHttpServer())
      .get(`/api/visits/${visitId}`)
      .set('Cookie', patientCookie)
      .expect(200);
    expect(dossier.body.status).toBe(VisitStatus.COMPLETED);
    expect(dossier.body.prescription.icd10Code).toBe('Z00.0');
    await request(app.getHttpServer())
      .get(`/api/visits/${visitId}`)
      .set('Cookie', outsiderCookie)
      .expect(403);
    const finished = await db.getRepository(Visit).findOneByOrFail({ id: visitId });
    expect(finished.receptionistId).toBe(receptionist.id);
    expect(finished.triageNurseId).toBe(nurse.id);
  });

  async function completeFixture(id: string) {
    await db.getRepository(Visit).update(id, {
      nurseDeclaration: {
        chiefComplaint: 'Tái khám',
        symptomCodes: [],
        noCurrentSymptoms: true,
        completed: true,
        revision: 1,
        savedAt: new Date().toISOString(),
        recordedBy: nurse.id,
      },
    });
    await db.getRepository(VisitVital).save({
      visitId: id,
      nurseId: nurse.id,
      bloodPressureSystolic: 120,
      bloodPressureDiastolic: 80,
      heartRate: 75,
      temperature: 37,
      spo2: 98,
      respiratoryRate: 16,
    });
  }
  it('counts a CALLED ticket against the clinic quota before assigning another visit', async () => {
    await db.getRepository(Department).update({ code: 'P.501' }, { maxQuotaPerSlot: 1 });
    await db.query(
      "UPDATE queue_tickets SET status = 'CALLED' WHERE visit_id = $1 AND kind = 'CLINIC'",
      [visitId],
    );
    const fresh = await user(Role.PATIENT, 'quota');
    const v = await db.getRepository(Visit).save({
      patientId: fresh.id,
      hallTicketNumber: 'A-quota',
      status: VisitStatus.TRIAGE_PENDING,
      triageStartedAt: new Date(),
      intakeCompletedAt: new Date(),
      isPriority: false,
      nurseDeclaration: {
        chiefComplaint: 'Ho',
        symptomCodes: ['COUGH'],
        noCurrentSymptoms: false,
        completed: true,
        revision: 1,
        savedAt: new Date().toISOString(),
        recordedBy: nurse.id,
      },
    });
    await db.getRepository(VisitVital).save({
      visitId: v.id,
      nurseId: nurse.id,
      bloodPressureSystolic: 120,
      bloodPressureDiastolic: 80,
      heartRate: 75,
      temperature: 37,
      spo2: 98,
      respiratoryRate: 16,
    });
    await request(app.getHttpServer())
      .post('/api/visits/' + v.id + '/assign-clinic')
      .set('Cookie', nurseCookie)
      .set('Idempotency-Key', 'quota-called')
      .send({ departmentCode: 'P.501' })
      .expect(409);
  });
  it('returns insufficient evidence instead of a default clinic for no symptoms', async () => {
    const fresh = await user(Role.PATIENT, 'followup');
    const v = await db.getRepository(Visit).save({
      patientId: fresh.id,
      hallTicketNumber: 'A-followup',
      status: VisitStatus.TRIAGE_PENDING,
      triageStartedAt: new Date(),
      isPriority: false,
    });
    await request(app.getHttpServer())
      .put(`/api/visits/${v.id}/symptoms`)
      .set('Cookie', nurseCookie)
      .send({ revision: 0, chiefComplaint: 'Tái khám', noCurrentSymptoms: true, completed: true })
      .expect(200);
    const rec = await request(app.getHttpServer())
      .get(`/api/visits/${v.id}/recommendation`)
      .set('Cookie', nurseCookie)
      .expect(200);
    expect(rec.body.status).toBe('INSUFFICIENT_DATA');
    expect(rec.body.recommendedDepartment).toBeNull();
  });
  it('allows only one of two competing assignments of the same visit', async () => {
    const department = await db.getRepository(Department).findOneByOrFail({ code: 'P.502' });
    const receiver = await user(Role.DOCTOR, 'receiver');
    const time = getBusinessTime(new Date(), app.get(ApiConfigService).queueIssuanceWindows);
    await db.getRepository(DoctorSchedule).save({
      doctorId: receiver.id,
      departmentId: department.id,
      shiftDate: new Date(time.businessDate),
      shiftType: time.shiftType!,
    });
    const owner = await user(Role.PATIENT, 'assign-race');
    const v = await db.getRepository(Visit).save({
      patientId: owner.id,
      hallTicketNumber: 'A-race',
      status: VisitStatus.TRIAGE_PENDING,
      intakeCompletedAt: new Date(),
      triageStartedAt: new Date(),
      isPriority: false,
    });
    await completeFixture(v.id);
    const raced = await Promise.all(
      ['one', 'two'].map((key) =>
        request(app.getHttpServer())
          .post('/api/visits/' + v.id + '/assign-clinic')
          .set('Cookie', nurseCookie)
          .set('Idempotency-Key', 'assign-' + key)
          .send({ departmentCode: 'P.502', overrideReason: 'Đối chiếu trực tiếp' }),
      ),
    );
    expect(raced.map((result) => result.status).sort()).toEqual([200, 409]);
  });
  it('does not overbook the last clinic slot when two different nurses assign concurrently', async () => {
    await db.getRepository(Department).update({ code: 'P.502' }, { maxQuotaPerSlot: 2 });
    const otherNurse = await user(Role.NURSE, 'other-nurse');
    const otherCookie = await asUser(otherNurse);
    const owners = await Promise.all([
      user(Role.PATIENT, 'quota-a'),
      user(Role.PATIENT, 'quota-b'),
    ]);
    const visits = await Promise.all(
      owners.map((owner, index) =>
        db.getRepository(Visit).save({
          patientId: owner.id,
          hallTicketNumber: 'A-quota-' + index,
          status: VisitStatus.TRIAGE_PENDING,
          intakeCompletedAt: new Date(),
          triageStartedAt: new Date(),
          isPriority: false,
        }),
      ),
    );
    await Promise.all(visits.map((v) => completeFixture(v.id)));
    const raced = await Promise.all(
      visits.map((v, index) =>
        request(app.getHttpServer())
          .post('/api/visits/' + v.id + '/assign-clinic')
          .set('Cookie', index ? otherCookie : nurseCookie)
          .set('Idempotency-Key', 'last-slot-' + index)
          .send({ departmentCode: 'P.502', overrideReason: 'Đối chiếu trực tiếp' }),
      ),
    );
    expect(raced.map((result) => result.status).sort()).toEqual([200, 409]);
  });
  it('Lab worklist, prerequisite, result submission, history and patient privacy work with real PostgreSQL', async () => {
    const lab = await user(Role.LAB_TECHNICIAN, 'lab-technician');
    const owner = await user(Role.PATIENT, 'lab-owner');
    const other = await user(Role.PATIENT, 'lab-other');
    const labCookie = await asUser(lab),
      ownerCookie = await asUser(owner),
      otherCookie = await asUser(other);
    const station = await db.getRepository(Department).save({
      code: 'P.701',
      name: 'Lab kiểm thử',
      roomType: RoomType.LABORATORY,
      isActive: true,
      maxQuotaPerSlot: 30,
      avgServiceTimeMin: 10,
      floor: 1,
    });
    const v = await db.getRepository(Visit).save({
      patientId: owner.id,
      hallTicketNumber: 'LAB-001',
      status: VisitStatus.PARACLINICAL_PENDING,
    });
    const first = await db.getRepository(VisitStep).save({
      visitId: v.id,
      departmentId: station.id,
      sequenceOrder: 1,
      status: StepStatus.WAITING,
      isReExam: false,
    });
    const second = await db.getRepository(VisitStep).save({
      visitId: v.id,
      departmentId: station.id,
      sequenceOrder: 2,
      status: StepStatus.PENDING,
      isReExam: false,
      prerequisiteStepId: first.id,
    });
    const list = await request(app.getHttpServer())
      .get('/api/paraclinical/worklist')
      .set('Cookie', labCookie)
      .query({ departmentCode: station.code })
      .expect(200);
    expect(list.body.find((row: any) => row.stepId === first.id).canSubmitResult).toBe(true);
    expect(list.body.find((row: any) => row.stepId === second.id).canSubmitResult).toBe(false);
    expect(list.body[0]).not.toHaveProperty('nationalId');
    await request(app.getHttpServer())
      .get('/api/paraclinical/worklist')
      .set('Cookie', ownerCookie)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/admin/configs')
      .set('Cookie', labCookie)
      .expect(403);
    const submit = (
      id: string,
      cookie = labCookie,
      payload: object = { findings: 'Kết quả giả phục vụ kiểm thử' },
    ) =>
      request(app.getHttpServer())
        .post('/api/paraclinical/' + id + '/result')
        .set('Cookie', cookie)
        .send(payload);
    await submit(first.id, nurseCookie).expect(403);
    await submit(first.id, labCookie, {}).expect(400);
    await submit(first.id, labCookie, { findings: 'Demo', isPanicValue: true }).expect(400);
    await submit(second.id).expect(409);
    const one = await submit(first.id).expect(201);
    expect(one.body.autoRecallTriggered).toBe(false);
    expect(one.body.remainingDiagnosticSteps).toBe(1);
    const ready = await request(app.getHttpServer())
      .get('/api/paraclinical/worklist')
      .set('Cookie', labCookie)
      .expect(200);
    expect(ready.body.find((row: any) => row.stepId === second.id).canSubmitResult).toBe(true);
    const two = await submit(second.id).expect(201);
    expect(two.body.autoRecallTriggered).toBe(true);
    expect((await db.getRepository(Visit).findOneByOrFail({ id: v.id })).status).toBe(
      VisitStatus.RE_EXAM_CALLING,
    );
    await submit(second.id).expect(409);
    const history = await request(app.getHttpServer())
      .get('/api/paraclinical/worklist')
      .query({ completed: true, departmentCode: station.code })
      .set('Cookie', labCookie)
      .expect(200);
    expect(history.body).toHaveLength(2);
    expect(history.body.every((row: any) => row.canSubmitResult === false)).toBe(true);
    await request(app.getHttpServer())
      .get('/api/paraclinical/' + second.id + '/result')
      .set('Cookie', ownerCookie)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/paraclinical/' + second.id + '/result')
      .set('Cookie', otherCookie)
      .expect(403);
  });
  it('Reception desk mode requires explicit start before verification and exposes that capability to UI', async () => {
    const previous = process.env.RECEPTION_DESK_SHIFTS_ENABLED;
    process.env.RECEPTION_DESK_SHIFTS_ENABLED = 'true';
    try {
      const time = getBusinessTime(new Date(), [{ start: '00:00', end: '24:00' }]);
      await db.getRepository(ReceptionDeskShift).save({
        businessDate: time.businessDate,
        shiftType: time.shiftType!,
        deskCode: '01',
        receptionistId: receptionist.id,
        acceptingCalls: true,
      });
      const owner = await user(Role.PATIENT, 'desk-start');
      const cookie = await asUser(owner);
      const hall = await request(app.getHttpServer())
        .post('/api/visits/hall-ticket')
        .set('Cookie', cookie)
        .set('Idempotency-Key', 'desk-mode-hall')
        .send({})
        .expect(201);
      const id = hall.body.visitId;
      await request(app.getHttpServer())
        .put(`/api/visits/${id}/reception/call`)
        .set('Cookie', deskCookie)
        .expect(200);
      const queue = await request(app.getHttpServer())
        .get('/api/visits/reception/queue')
        .set('Cookie', deskCookie)
        .expect(200);
      expect(
        queue.body.find((x: { visitId: string }) => x.visitId === id).receptionWorkflowEnabled,
      ).toBe(true);
      const blocked = await request(app.getHttpServer())
        .put(`/api/visits/${id}/verify`)
        .set('Cookie', deskCookie)
        .send({ nationalIdVerified: true })
        .expect(409);
      expect(JSON.stringify(blocked.body)).toContain('VERIFICATION_NOT_STARTED');
      const first = await request(app.getHttpServer())
        .put(`/api/visits/${id}/reception/start-verification`)
        .set('Cookie', deskCookie)
        .expect(200);
      const again = await request(app.getHttpServer())
        .put(`/api/visits/${id}/reception/start-verification`)
        .set('Cookie', deskCookie)
        .expect(200);
      expect(again.body.verificationStartedAt).toBe(first.body.verificationStartedAt);
      await request(app.getHttpServer())
        .put(`/api/visits/${id}/verify`)
        .set('Cookie', deskCookie)
        .send({ nationalIdVerified: true })
        .expect(200);
      expect((await db.getRepository(Visit).findOneByOrFail({ id })).status).toBe(
        VisitStatus.TRIAGE_PENDING,
      );
    } finally {
      if (previous === undefined) delete process.env.RECEPTION_DESK_SHIFTS_ENABLED;
      else process.env.RECEPTION_DESK_SHIFTS_ENABLED = previous;
    }
  });
});
