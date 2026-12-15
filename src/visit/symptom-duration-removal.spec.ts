import 'reflect-metadata';
import { describe, expect, it } from '@jest/globals';
import { ValidationPipe } from '@nestjs/common';
import { SymptomDeclarationDto } from './dto/symptom-declaration.dto';
import { RecordIntakeDto } from './dto/record-intake.dto';
import { toSymptomDeclaration } from './symptom-workflow';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
describe('retired symptom duration contract', () => {
  it('accepts onset and notes without a second duration field', async () => {
    const payload = {
      revision: 0,
      chiefComplaint: 'Ho',
      symptomOnset: '3 ngày trước',
      patientNote: 'Ho tăng dần',
    };
    await expect(
      pipe.transform(payload, { type: 'body', metatype: SymptomDeclarationDto }),
    ).resolves.toMatchObject(payload);
  });
  it.each([SymptomDeclarationDto, RecordIntakeDto])(
    'rejects the retired field rather than silently recording it (%p)',
    async (metatype) => {
      await expect(
        pipe.transform({ revision: 0, symptomDuration: '3 ngày' }, { type: 'body', metatype }),
      ).rejects.toMatchObject({
        response: {
          message: expect.arrayContaining(['property symptomDuration should not exist']),
        },
      });
    },
  );
  it('keeps legacy declarations readable without leaking retired JSON properties', () => {
    const saved = {
      chiefComplaint: 'Ho',
      symptomCodes: [],
      noCurrentSymptoms: false,
      symptomOnset: 'Hôm qua',
      symptomDuration: '2 ngày',
      patientNote: 'Ho nhiều hơn',
      completed: true,
      revision: 2,
      savedAt: '2026-12-08T07:00:00Z',
      recordedBy: 'patient',
    };
    const view = toSymptomDeclaration(saved);
    expect(view).toMatchObject({
      symptomOnset: 'Hôm qua',
      patientNote: 'Ho nhiều hơn',
      revision: 2,
    });
    expect(view).not.toHaveProperty('symptomDuration');
    expect(saved.symptomDuration).toBe('2 ngày');
  });
});
