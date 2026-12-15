import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { jest } from '@jest/globals';
import { matchesOtpHash } from '../auth/otp-hash';
import { NotificationService } from '../notification/notification.service';
import { AuditService } from './audit.service';

describe('support table safeguards', () => {
  it('compares OTP digests without storing or comparing raw codes', () => {
    const digest = createHash('sha256').update('123456').digest('hex');
    expect(matchesOtpHash(digest, '123456')).toBe(true);
    expect(matchesOtpHash(digest, '654321')).toBe(false);
  });
  it.each([null, undefined, '123456', 'x'.repeat(64), 'A'.repeat(64), ''])(
    'handles a malformed stored OTP hash without a length exception: %s',
    (stored) => {
      expect(matchesOtpHash(stored, '123456')).toBe(false);
    },
  );
  it.each(['type', 'title', 'message'])('rejects blank notification %s before saving', (field) => {
    const save = jest.fn();
    const service = new NotificationService({ save } as any);
    expect(() =>
      service.create({
        userId: 'user',
        type: 'UPDATE',
        title: 'Thông báo',
        message: 'Nội dung',
        [field]: ' ',
      }),
    ).toThrow();
    expect(save).not.toHaveBeenCalled();
  });
  it('rejects a top-level metadata array for a notification', () => {
    const service = new NotificationService({} as any);
    expect(() =>
      service.create({
        userId: 'user',
        type: 'UPDATE',
        title: 'Thông báo',
        message: 'Nội dung',
        metadata: [] as any,
      }),
    ).toThrow();
  });
  it('marks read atomically and scopes the update to the owner', async () => {
    const readAt = new Date('2026-12-04T00:00:00Z');
    const builder: any = {
      update: () => builder,
      set: jest.fn(() => builder),
      where: jest.fn(() => builder),
      execute: async () => ({ affected: 1 }),
    };
    const service = new NotificationService({
      createQueryBuilder: () => builder,
      findOne: async () => ({ id: 'notice', readAt }),
    } as any);
    expect((await service.markRead('notice', 'owner')).readAt).toEqual(readAt);
    expect(builder.where).toHaveBeenCalledWith('id = :id AND user_id = :userId', {
      id: 'notice',
      userId: 'owner',
    });
    expect(builder.set.mock.calls[0][0].readAt()).toBe('COALESCE(read_at, CURRENT_TIMESTAMP)');
  });
  it('does not return a notification when the owner-scoped update found nothing', async () => {
    const builder: any = {
      update: () => builder,
      set: () => builder,
      where: () => builder,
      execute: async () => ({ affected: 0 }),
    };
    const findOne = jest.fn();
    const service = new NotificationService({ createQueryBuilder: () => builder, findOne } as any);
    await expect(service.markRead('notice', 'other')).rejects.toThrow();
    expect(findOne).not.toHaveBeenCalled();
  });
  it.each([{ action: ' ' }, { targetEntityType: ' ' }, { actorRole: ' ' }, { metadata: [] }])(
    'rejects invalid audit data %j before saving',
    async (override) => {
      const save = jest.fn();
      const service = new AuditService({ save } as any);
      await expect(
        service.log({
          action: 'UPDATE',
          targetEntityType: 'Visit',
          targetEntityId: 'visit',
          ...override,
        } as any),
      ).rejects.toThrow();
      expect(save).not.toHaveBeenCalled();
    },
  );
  it('allows system audit entries and uses the supplied transaction manager', async () => {
    const entry = {
      action: 'SYSTEM_EVENT',
      targetEntityType: 'Visit',
      targetEntityId: 'visit',
      metadata: { source: 'system' },
    };
    const repository = {
      create: (data: unknown) => data,
      save: jest.fn(async (data: unknown) => data),
    };
    const service = new AuditService({} as any);
    await service.log(entry, { getRepository: () => repository } as any);
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: null, actorRole: null, metadata: entry.metadata }),
    );
  });
});
