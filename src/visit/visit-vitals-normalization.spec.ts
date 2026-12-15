import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RecordVitalsDto } from './dto/record-vitals.dto';
import { RecordIntakeDto } from './dto/record-intake.dto';
import { hasCompleteVitals } from './intake-readiness';

const valid = {
  bloodPressureSystolic: 120,
  bloodPressureDiastolic: 80,
  heartRate: 84,
  respiratoryRate: 18,
  temperature: 37.5,
  spo2: 96.5,
};

describe('vital input matches storage precision', () => {
  it.each(['bloodPressureSystolic', 'bloodPressureDiastolic', 'heartRate', 'respiratoryRate'])(
    'rejects fractional %s before recording intake',
    async (field) => {
      const data = { ...valid, [field]: valid[field as keyof typeof valid] + 0.5 };
      const errors = await validate(
        plainToInstance(RecordIntakeDto, { ...data, chiefComplaint: 'Ho' }),
      );
      expect(errors.some((error) => error.property === field)).toBe(true);
      expect(hasCompleteVitals(data)).toBe(false);
    },
  );

  it.each([
    ['temperature', 37.55],
    ['spo2', 96.55],
    ['weightKg', 65.55],
    ['heightCm', 170.55],
  ])(
    'rejects extra decimal places in %s instead of rounding after scoring',
    async (field, value) => {
      const errors = await validate(plainToInstance(RecordVitalsDto, { ...valid, [field]: value }));
      expect(errors.some((error) => error.property === field)).toBe(true);
    },
  );

  it('accepts numeric decimals at stored precision and optional missing measurements', async () => {
    expect(await validate(plainToInstance(RecordVitalsDto, valid))).toHaveLength(0);
    expect(
      await validate(
        plainToInstance(RecordVitalsDto, {
          ...valid,
          weightKg: 65.5,
          heightCm: 170.5,
        }),
      ),
    ).toHaveLength(0);
    expect(
      hasCompleteVitals(
        Object.fromEntries(Object.entries(valid).map(([key, value]) => [key, String(value)])),
      ),
    ).toBe(true);
  });

  it.each([null, undefined, NaN, Infinity, '120', 0])(
    'rejects an invalid required measurement: %s',
    async (value) => {
      const errors = await validate(
        plainToInstance(RecordVitalsDto, { ...valid, bloodPressureSystolic: value }),
      );
      expect(errors.some((error) => error.property === 'bloodPressureSystolic')).toBe(true);
    },
  );

  it('rejects a red flag reason longer than the database column', async () => {
    const errors = await validate(
      plainToInstance(RecordVitalsDto, { ...valid, redFlagReason: 'x'.repeat(256) }),
    );
    expect(errors.some((error) => error.property === 'redFlagReason')).toBe(true);
  });
});
