import { QueueTicketService } from './queue-ticket.service';
import { Role } from '../user/enums/role.enum';
import 'reflect-metadata';
import { it, expect } from '@jest/globals';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateMyProfileDto } from '../user/dto/update-my-profile.dto';
import { captureClinicalSnapshot, reviewClinicalSnapshot } from './clinical-snapshot';
import { isPatientProfileComplete, toVisitDossier } from '../common/dto/response.dto';

it('accepts only canonical gender and rejects whitespace-only names', async () => {
  for (const gender of ['OTHER', 'Nam', 'Nữ', '', null]) {
    const errors = await validate(plainToInstance(UpdateMyProfileDto, { gender, name: '   ' }));
    expect(errors.some((e) => e.property === 'gender')).toBe(true);
    expect(errors.some((e) => e.property === 'name')).toBe(true);
  }
});
it('distinguishes registered and complete profiles without persisting a stale boolean', () => {
  expect(isPatientProfileComplete({ name: 'An', email: 'an@example.com' })).toBe(false);
  const p = {
    name: 'An',
    dateOfBirth: '2000-01-01',
    gender: 'MALE',
    phone: '0900000000',
    nationalId: '123456789012',
    allergies: [],
  };
  expect(isPatientProfileComplete(p)).toBe(true);
  expect(isPatientProfileComplete({ ...p, gender: 'OTHER' })).toBe(false);
  expect(isPatientProfileComplete({ ...p, allergies: null })).toBe(false);
});
it('copies health data so later profile edits do not change earlier visits', () => {
  const patient = { gender: 'FEMALE', isPregnant: true, allergies: ['A'] };
  const snapshot = captureClinicalSnapshot(patient);
  patient.allergies.push('B');
  patient.isPregnant = false;
  expect(snapshot.allergies).toEqual(['A']);
  expect(snapshot.isPregnant).toBe(true);
  const dossier = toVisitDossier({ id: 'visit', patient, clinicalSnapshot: snapshot }, null);
  expect(dossier.patient.allergies).toEqual(['A']);
  expect(dossier.patient.isPregnant).toBe(true);
});
it('does not reinterpret legacy history using the current patient profile', () => {
  const dossier = toVisitDossier(
    { id: 'old', patient: { allergies: ['New'], isPregnant: true } },
    null,
  );
  expect(dossier.patient.allergies).toBeUndefined();
  expect(dossier.patient.isPregnant).toBeUndefined();
});
it('distinguishes unknown allergies, confirmed empty list and independent verification', () => {
  const initial = captureClinicalSnapshot({ gender: 'FEMALE' });
  expect(initial.allergies).toBeNull();
  expect(initial.isPregnant).toBeNull();
  const verified = reviewClinicalSnapshot(
    initial,
    { allergies: ['Changed'] },
    { allergies: [] },
    'nurse',
  );
  expect(verified.allergies).toEqual([]);
  expect(verified.allergiesVerifiedAt).toBeDefined();
  expect(verified.pregnancyVerifiedAt).toBeUndefined();
  expect(initial.allergies).toBeNull();
});

it('rejects hall-ticket issuance before a registered patient completes their profile', async () => {
  const manager = {
    query: async () => [],
    getRepository: () => ({
      findOne: async () => ({ id: 'patient', name: 'An', role: Role.PATIENT }),
    }),
  };
  const service = {
    requireIdempotencyKey: () => 'key',
    requireIssuanceWindow: () => ({ businessDate: '2026-12-04' }),
    fingerprint: () => 'hash',
    runIdempotent: async (_key: unknown, _identity: unknown, callback: (m: unknown) => unknown) =>
      callback(manager),
    expireDueTickets: async () => {},
    replay: async () => null,
  } as unknown as QueueTicketService;
  await expect(
    QueueTicketService.prototype.createHallTicket.call(
      service,
      {},
      { id: 'patient', role: Role.PATIENT },
      'key',
    ),
  ).rejects.toThrow('hoàn thiện hồ sơ');
});
