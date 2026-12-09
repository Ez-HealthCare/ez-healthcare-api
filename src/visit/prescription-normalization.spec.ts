import 'reflect-metadata';
import { jest } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConflictException } from '@nestjs/common';
import { ConcludeVisitDto, PrescriptionItemDto } from './dto/conclude-visit.dto';
import { VisitService } from './visit.service';
import { Visit } from './entities/visit.entity';
import { VisitStep } from './entities/visit-step.entity';
import { Prescription } from '../prescription/entities/prescription.entity';
import { PrescriptionItem } from '../prescription/entities/prescription-item.entity';
import { User } from '../database/entities/user.entity';
import { VisitStatus } from './enums/visit-status.enum';

const diagnosis = { icd10Code: 'J20', icd10Name: 'Viêm phế quản cấp' };
const medicine = { medicationName: 'Thuốc mẫu', dosage: 'Liều mẫu', frequency: 'Theo hướng dẫn' };

function harness(existing: unknown = null) {
  const visit = {
    id: 'visit',
    patientId: 'patient',
    currentDoctorId: 'doctor',
    status: VisitStatus.IN_EXAMINATION,
  };
  const builder: any = { setLock: () => builder, where: () => builder, getOne: async () => visit };
  const visits = { createQueryBuilder: () => builder, save: jest.fn(async () => visit) };
  const prescriptions = {
    findOne: async () => existing,
    create: (data: unknown) => ({ id: 'rx', ...(data as object) }),
    save: jest.fn(async (data: any) => data),
  };
  const items = {
    delete: jest.fn(async () => undefined),
    create: (data: unknown) => data,
    save: jest.fn(async (data: unknown) => data),
  };
  const repositories = new Map<unknown, unknown>([
    [Visit, visits],
    [Prescription, prescriptions],
    [PrescriptionItem, items],
    [User, { findOneByOrFail: async () => ({ allergies: [] }) }],
    [VisitStep, { update: async () => undefined }],
  ]);
  const manager = { getRepository: (entity: unknown) => repositories.get(entity) };
  const dataSource = {
    transaction: async (_isolation: unknown, callback: any) => callback(manager),
  };
  const service = new VisitService(
    visits as any,
    {} as any,
    prescriptions as any,
    dataSource as any,
    { log: async () => undefined } as any,
    { signatureSecret: 'test-only-secret' } as any,
    { create: async () => undefined } as any,
  );
  return { service, prescriptions, items };
}

describe('prescription normalization', () => {
  it.each(['2026-02-30', '2026-13-01', '04/12/2026', '2026-12-04T00:00:00Z', '', null])(
    'rejects an invalid calendar-only revisit date: %s',
    async (revisitDate) => {
      const errors = await validate(
        plainToInstance(ConcludeVisitDto, { ...diagnosis, revisitDate }),
      );
      expect(errors.some((error) => error.property === 'revisitDate')).toBe(true);
    },
  );

  it('accepts leap dates and allows an omitted revisit date', async () => {
    expect(
      await validate(
        plainToInstance(ConcludeVisitDto, { ...diagnosis, revisitDate: '2028-02-29' }),
      ),
    ).toHaveLength(0);
    expect(await validate(plainToInstance(ConcludeVisitDto, diagnosis))).toHaveLength(0);
  });

  it.each(['medicationName', 'dosage', 'frequency', 'route'])(
    'rejects blank %s after trimming',
    async (field) => {
      const errors = await validate(
        plainToInstance(PrescriptionItemDto, { ...medicine, [field]: '   ' }),
      );
      expect(errors.some((error) => error.property === field)).toBe(true);
    },
  );

  it.each([0, -1, 1.5, null, 2147483648])(
    'rejects invalid medication quantities/durations: %s',
    async (value) => {
      const errors = await validate(
        plainToInstance(PrescriptionItemDto, { ...medicine, quantity: value, durationDays: value }),
      );
      expect(errors.some((error) => error.property === 'quantity')).toBe(true);
      expect(errors.some((error) => error.property === 'durationDays')).toBe(true);
    },
  );

  it('rejects values exceeding the storage column lengths', async () => {
    const errors = await validate(
      plainToInstance(ConcludeVisitDto, {
        icd10Code: 'x'.repeat(21),
        icd10Name: 'x'.repeat(256),
        items: [{ ...medicine, dosage: 'x'.repeat(101) }],
      }),
    );
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['icd10Code', 'icd10Name', 'items']),
    );
  });

  it('does not rewrite a signed prescription if the visit state is inconsistent', async () => {
    const h = harness({ id: 'rx', digitalSignature: 'existing-signature' });
    await expect(h.service.concludeVisit('visit', diagnosis, 'doctor')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(h.prescriptions.save).not.toHaveBeenCalled();
    expect(h.items.delete).not.toHaveBeenCalled();
  });

  it('keeps revisitDate as a calendar string and applies defaults only to omitted item fields', async () => {
    const h = harness();
    await h.service.concludeVisit(
      'visit',
      { ...diagnosis, revisitDate: '2026-12-05', items: [medicine] },
      'doctor',
    );
    expect(h.prescriptions.save).toHaveBeenCalledWith(
      expect.objectContaining({ revisitDate: '2026-12-05' }),
    );
    expect(h.items.save).toHaveBeenCalledWith([
      expect.objectContaining({ route: 'ORAL', durationDays: 7, quantity: 1 }),
    ]);
  });

  it('allows a clinical conclusion without medications or revisit date', async () => {
    const h = harness();
    await h.service.concludeVisit('visit', diagnosis, 'doctor');
    expect(h.prescriptions.save).toHaveBeenCalledWith(
      expect.objectContaining({ revisitDate: null }),
    );
    expect(h.items.save).not.toHaveBeenCalled();
  });
});
