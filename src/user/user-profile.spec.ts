import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { jest } from '@jest/globals';
import type { Repository } from 'typeorm';
import type { AuditService } from '../common/audit.service';
import { PatientProfile } from '../database/entities/profile.entity';
import { User } from '../database/entities/user.entity';
import { Role } from './enums/role.enum';
import { UserController } from './user.controller';
import { UserService } from './user.service';

const patient = {
  id: 'patient-1',
  name: 'Test Patient',
  role: Role.PATIENT,
  nationalId: '000000000001',
  insuranceCardNumber: 'DEMO',
  allergies: ['A'],
  gender: 'FEMALE',
  isPregnant: true,
  phone: '0000000000',
  dateOfBirth: new Date('1990-03-10'),
};
const request = { user: { id: patient.id, role: Role.PATIENT } };
const changes = {
  name: '  Updated Name ',
  dateOfBirth: '1990-03-10',
  gender: patient.gender,
  phone: patient.phone,
  nationalId: patient.nationalId,
  allergies: [' B ', ' '],
  insuranceCardNumber: ' NEW ',
};

function setup() {
  const users = {
    findOneOrFail: jest.fn(async () => ({ ...patient })),
    update: jest.fn(),
    findOneByOrFail: jest.fn(async () => ({ ...patient, name: 'Updated Name' })),
  };
  const manager = { getRepository: jest.fn(() => users), update: jest.fn() };
  const repo = {
    find: jest.fn(async () => []),
    findOne: jest.fn<() => Promise<Partial<User> | null>>().mockResolvedValue({ ...patient }),
    manager: {
      transaction: jest.fn(async (run: (m: typeof manager) => Promise<User>) => run(manager)),
    },
  };
  const audit = { log: jest.fn() };
  const service = new UserService(
    repo as unknown as Repository<User>,
    audit as unknown as AuditService,
  );
  return { controller: new UserController(service), repo, users, manager, audit };
}

describe('UserController with UserService', () => {
  it.each([Role.DOCTOR, Role.NURSE, Role.ADMIN, Role.RECEPTIONIST])(
    'limits directory queries and profile fields for %s',
    async (role) => {
      const { controller, repo } = setup();
      const staff = { user: { role, id: 'staff-1' } };
      await controller.findAll(staff);
      const details = await controller.findById(patient.id, staff);
      const sensitive = [Role.ADMIN, Role.RECEPTIONIST].includes(role);
      for (const key of ['nationalId', 'insuranceCardNumber', 'allergies'] as const) {
        const selection = expect.objectContaining({
          select: expect.objectContaining({ [key]: true }),
        });
        if (sensitive) {
          expect(repo.find).toHaveBeenCalledWith(selection);
          expect(details).toHaveProperty(key, patient[key]);
        } else {
          expect(repo.find).not.toHaveBeenCalledWith(selection);
          expect(details).not.toHaveProperty(key);
        }
      }
      expect(details).toMatchObject({ id: patient.id, name: patient.name });
    },
  );

  it('loads the signed-in profile and looks up a patient by national ID', async () => {
    const { controller, repo } = setup();
    await expect(controller.getMyProfile(request)).resolves.toMatchObject({
      profileComplete: true,
      nationalId: patient.nationalId,
    });
    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: patient.id } });
    await expect(controller.findByNationalId(patient.nationalId)).resolves.toMatchObject({
      id: patient.id,
      allergies: ['A'],
    });
    expect(repo.findOne).toHaveBeenCalledWith({ where: { nationalId: patient.nationalId } });
  });

  it('rejects a patient reading a different profile before querying', async () => {
    const { controller, repo } = setup();
    await expect(controller.findById('other', request)).rejects.toThrow(ForbiddenException);
    expect(repo.findOne).not.toHaveBeenCalled();
  });

  it('reports missing profiles for both lookup keys', async () => {
    const { controller, repo } = setup();
    repo.findOne.mockResolvedValue(null);
    await expect(controller.getMyProfile(request)).rejects.toThrow(NotFoundException);
    await expect(controller.findByNationalId(patient.nationalId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('refuses a national ID owned by another patient before writing', async () => {
    const { controller, repo, audit } = setup();
    repo.findOne.mockResolvedValueOnce({ ...patient }).mockResolvedValueOnce({ id: 'other' });
    await expect(controller.updateMyProfile(request, changes)).rejects.toThrow(ConflictException);
    expect(repo.manager.transaction).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('locks the patient, normalizes both records and audits only field names', async () => {
    const { controller, users, manager, audit } = setup();
    await expect(controller.updateMyProfile(request, changes)).resolves.toMatchObject({
      name: 'Updated Name',
    });
    expect(manager.getRepository).toHaveBeenCalledWith(User);
    expect(users.findOneOrFail).toHaveBeenCalledWith({
      where: { id: patient.id, role: Role.PATIENT },
      lock: { mode: 'pessimistic_write' },
    });
    expect(users.update).toHaveBeenCalledWith(patient.id, {
      name: 'Updated Name',
      gender: 'FEMALE',
      dateOfBirth: patient.dateOfBirth,
      phone: patient.phone,
      nationalId: patient.nationalId,
    });
    expect(manager.update).toHaveBeenCalledWith(
      PatientProfile,
      { userId: patient.id },
      { allergies: ['B'], insuranceCardNumber: 'NEW', isPregnant: true },
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: patient.id,
        action: 'UPDATE_PATIENT_PROFILE',
        metadata: { fields: Object.keys(changes) },
      }),
    );
  });

  it('clears pregnancy before changing gender and removes blank insurance', async () => {
    const { controller, users, manager } = setup();
    await controller.updateMyProfile(request, {
      ...changes,
      gender: 'MALE',
      isPregnant: true,
      insuranceCardNumber: ' ',
    });
    expect(manager.update).toHaveBeenNthCalledWith(
      1,
      PatientProfile,
      { userId: patient.id },
      { isPregnant: false },
    );
    expect(manager.update.mock.invocationCallOrder[0]).toBeLessThan(
      users.update.mock.invocationCallOrder[0],
    );
    expect(manager.update).toHaveBeenLastCalledWith(
      PatientProfile,
      { userId: patient.id },
      { allergies: ['B'], insuranceCardNumber: null, isPregnant: false },
    );
  });
});
