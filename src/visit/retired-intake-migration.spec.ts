import { describe, it, expect, jest } from '@jest/globals';
import { QueryRunner } from 'typeorm';
import { RemoveRetiredIntakeTables1792280000000 } from '../database/migrations/1792280000000-RemoveRetiredIntakeTables';

describe('retired intake table removal', () => {
  it('requires a transaction before touching schema', async () => {
    const query = jest.fn();
    await expect(
      new RemoveRetiredIntakeTables1792280000000().up({
        isTransactionActive: false,
        query,
      } as unknown as QueryRunner),
    ).rejects.toThrow('requires a transaction');
    expect(query).not.toHaveBeenCalled();
  });
  it('drops only the two retired tables and types using RESTRICT', async () => {
    const sql: string[] = [];
    const query = async (statement: string) => {
      sql.push(statement);
    };
    await new RemoveRetiredIntakeTables1792280000000().up({
      isTransactionActive: true,
      query,
    } as unknown as QueryRunner);
    expect(sql.filter((x) => x.startsWith('DROP'))).toEqual([
      'DROP TABLE "public"."appointments" RESTRICT',
      'DROP TABLE "public"."reception_requests" RESTRICT',
      'DROP TYPE "public"."appointments_status_enum" RESTRICT',
      'DROP TYPE "public"."reception_requests_status_enum" RESTRICT',
    ]);
    expect(sql.join(' ')).not.toContain('CASCADE');
  });
  it('propagates dependency errors so the transaction can roll back', async () => {
    const query = async (sql: string) => {
      if (sql.startsWith('DROP TABLE')) throw new Error('dependent view');
    };
    await expect(
      new RemoveRetiredIntakeTables1792280000000().up({
        isTransactionActive: true,
        query,
      } as unknown as QueryRunner),
    ).rejects.toThrow('dependent view');
  });
});
