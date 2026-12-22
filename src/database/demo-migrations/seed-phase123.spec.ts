import { jest } from '@jest/globals';
import type { QueryRunner } from 'typeorm';
import { ApiConfigService } from '../../config/api-config.service';
import { SeedPhase123Demo1792210000000 } from './1792210000000-SeedPhase123Demo';

const seed = new SeedPhase123Demo1792210000000();

function setup(host = 'localhost', production = false) {
  jest
    .spyOn(ApiConfigService, 'fromEnvironment')
    .mockReturnValue({ isProduction: production } as ApiConfigService);
  const query = jest.fn<(sql: string, params?: unknown[]) => Promise<unknown[]>>(async (sql) => {
    if (sql.includes('information_schema.columns')) return [{}, {}, {}];
    if (sql.includes('MAX(sequence)')) return [{ sequence: 7 }];
    if (sql.includes('SELECT last_issued')) return [{ last_issued: 10 }];
    return [];
  });
  const runner = { connection: { options: { host } }, query } as unknown as QueryRunner;
  return { runner, query };
}

describe('Local demo migration', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['localhost', true],
    ['remote.example.test', false],
  ] as const)(
    'refuses unsafe targets before querying (host=%s, production=%s)',
    async (host, production) => {
      const { runner, query } = setup(host, production);
      await expect(seed.up(runner)).rejects.toThrow('local non-production');
      expect(query).not.toHaveBeenCalled();
    },
  );

  it('stops before writing if the schema is incomplete or an account exists', async () => {
    const { runner, query } = setup();
    query.mockResolvedValueOnce([]);
    await expect(seed.up(runner)).rejects.toThrow('AddVisitDeclarations');
    query.mockResolvedValueOnce([{}, {}, {}]).mockResolvedValueOnce([{ id: 'existing' }]);
    await expect(seed.up(runner)).rejects.toThrow('refusing to overwrite');
    expect(query.mock.calls.every(([sql]) => sql.startsWith('SELECT'))).toBe(true);
  });

  it('links profiles to accounts and issues tickets above the existing counter', async () => {
    const { runner, query } = setup();
    await seed.up(runner);
    const inserts = (table: string) =>
      query.mock.calls
        .filter(
          ([sql]) =>
            sql.startsWith('INSERT INTO ' + table + ' ') ||
            sql.startsWith('INSERT INTO ' + table + '('),
        )
        .map(([, params]) => params!);
    const accounts = inserts('users').map(([id]) => id);
    expect(accounts).toHaveLength(6);
    expect(inserts('patients').map((row) => row[2])).toEqual(accounts.slice(0, 4));
    expect(inserts('staff')).toEqual([
      [accounts[4], 'RECEPTIONIST'],
      [accounts[5], 'NURSE'],
    ]);
    const visits = inserts('visits');
    expect(visits.map((row) => row.slice(1, 4))).toEqual([
      [accounts[1], 'A-011', 'HALL_WAITING'],
      [accounts[2], 'A-012', 'TRIAGE_PENDING'],
      [accounts[3], 'A-013', 'TRIAGE_PENDING'],
    ]);
    expect(inserts('queue_tickets').map((row) => [row[1], ...row.slice(3, 6)])).toEqual([
      [visits[0][0], 11, 'A-011', 'ACTIVE'],
      [visits[1][0], 12, 'A-012', 'COMPLETED'],
      [visits[2][0], 13, 'A-013', 'COMPLETED'],
    ]);
    expect(inserts('queue_counters')).toEqual([[expect.any(String), 13]]);
  });

  it('does not delete subsequent user work on rollback', async () => {
    await expect(seed.down()).rejects.toThrow('automatic deletion is disabled');
  });
});
