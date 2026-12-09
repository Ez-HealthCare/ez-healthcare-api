import 'reflect-metadata';
import { jest } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConflictException } from '@nestjs/common';
import { CreateTriageRuleDto } from './dto/create-triage-rule.dto';
import { UpdateTriageRuleDto } from './dto/update-triage-rule.dto';
import { UpdateSystemConfigDto } from './dto/update-system-config.dto';
import { updateSystemConfig, validateSystemConfigValue } from './system-config-lifecycle';
import { Role } from '../user/enums/role.enum';

const rule = {
  symptomCode: 'SYM_COUGH',
  symptomName: 'Ho',
  targetDepartmentId: '00000000-0000-4000-8000-000000000001',
};
describe('rules and config normalization', () => {
  it.each([0, 11, 1.5, null])(
    'rejects invalid triage weight %s for create and update',
    async (priorityWeight) => {
      for (const type of [CreateTriageRuleDto, UpdateTriageRuleDto]) {
        const errors = await validate(
          plainToInstance(type as any, { ...rule, priorityWeight }) as object,
        );
        expect(errors.some((error) => error.property === 'priorityWeight')).toBe(true);
      }
    },
  );
  it('normalizes codes and trims labels/tags without changing room mapping', async () => {
    const dto = plainToInstance(CreateTriageRuleDto, {
      ...rule,
      symptomCode: ' sym_cough ',
      symptomName: ' Ho ',
      contraindicationTags: [' PREGNANT '],
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.symptomCode).toBe('SYM_COUGH');
    expect(dto.symptomName).toBe('Ho');
    expect(dto.targetDepartmentId).toBe(rule.targetDepartmentId);
    expect(dto.contraindicationTags).toEqual(['PREGNANT']);
  });
  it.each([['   '], [null]])('rejects blank or null tags %s', async (contraindicationTags) => {
    const errors = await validate(
      plainToInstance(CreateTriageRuleDto, { ...rule, contraindicationTags }),
    );
    expect(errors.some((error) => error.property === 'contraindicationTags')).toBe(true);
  });
  it('rejects blank names and oversized codes at the API boundary', async () => {
    const errors = await validate(
      plainToInstance(CreateTriageRuleDto, {
        ...rule,
        symptomCode: 'X'.repeat(51),
        symptomName: ' ',
      }),
    );
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['symptomCode', 'symptomName']),
    );
  });
  it.each([
    '[]',
    'null',
    'true',
    '{',
    '{"alphaWaitWeight":-1}',
    '{"betaDistanceWeight":"0.3"}',
    '{"autoPriorityRecall":"true"}',
  ])('rejects invalid queue config %s', (value) => {
    expect(() => validateSystemConfigValue('BR-QUEUE-PRIORITY', value)).toThrow();
  });
  it('preserves other textual config types and accepts partial valid queue config', () => {
    expect(() => validateSystemConfigValue('OTHER', 'plain text')).not.toThrow();
    expect(() =>
      validateSystemConfigValue(
        'BR-QUEUE-PRIORITY',
        '{"alphaWaitWeight":0,"autoPriorityRecall":false}',
      ),
    ).not.toThrow();
  });
  it('rejects blank config values and invalid expected versions', async () => {
    const errors = await validate(
      plainToInstance(UpdateSystemConfigDto, { configValue: ' ', expectedVersion: 0 }),
    );
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['configValue', 'expectedVersion']),
    );
  });
  it('rejects stale config before saving or auditing', async () => {
    const repository = {
      findOne: jest.fn(async () => ({ id: 'config', version: 2 })),
      save: jest.fn(),
    };
    const manager = { getRepository: () => repository };
    const audit = { log: jest.fn() };
    await expect(
      updateSystemConfig(
        manager as any,
        'OTHER',
        { configValue: 'new', expectedVersion: 1 },
        { id: 'admin', role: Role.ADMIN },
        audit as any,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.save).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { configKey: 'OTHER' },
      lock: { mode: 'pessimistic_write' },
    });
  });
  it('saves version and audit using the same transaction manager', async () => {
    const config = { id: 'config', version: 2, configValue: 'old' };
    const repository = { findOne: async () => config, save: async (data: unknown) => data };
    const manager = { getRepository: () => repository };
    const audit = { log: jest.fn(async () => undefined) };
    await updateSystemConfig(
      manager as any,
      'OTHER',
      { configValue: 'new', expectedVersion: 2 },
      { id: 'admin', role: Role.ADMIN },
      audit as any,
    );
    expect(config.version).toBe(3);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { configKey: 'OTHER', version: 3 } }),
      manager,
    );
  });
});
