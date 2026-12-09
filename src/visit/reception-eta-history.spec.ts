import 'reflect-metadata';
import { afterEach, it, expect, jest } from '@jest/globals';
import { refreshReceptionEtaHistory } from './reception-eta-history';
import { QueueTicket } from './entities/queue-ticket.entity';
import { ReceptionDeskShift } from './entities/reception-desk-shift.entity';
afterEach(() => jest.useRealTimers());
it.each([
  ['11:25', '11:20', '11:35'],
  ['16:55', '16:50', '17:05'],
])(
  'hall forecast at %s does not exceed the assigned staff shift',
  async (clock, started, oldPrediction) => {
    jest.useFakeTimers({ now: new Date(`2026-12-03T${clock}:00+07:00`) });
    const queuedAt = new Date('2026-12-03T08:00:00+07:00');
    const waiting = { id: 'ticket', queuedAt, status: 'ACTIVE' };
    const previous = {
      ticketId: 'ticket',
      queuedAt,
      version: 1,
      estimatedStartAt: new Date(`2026-12-03T${oldPrediction}:00+07:00`),
    };
    const builder = (rows: unknown[]) => {
      const qb: any = {};
      for (const method of [
        'innerJoin',
        'where',
        'andWhere',
        'orderBy',
        'addOrderBy',
        'distinctOn',
      ])
        qb[method] = () => qb;
      qb.getMany = async () => rows;
      return qb;
    };
    const inserted: any[] = [];
    const manager = {
      query: async () => [],
      getRepository: (entity: unknown) =>
        entity === QueueTicket
          ? {
              createQueryBuilder: () => builder([waiting]),
              findBy: async () => [
                { verificationStartedAt: new Date(`2026-12-03T${started}:00+07:00`) },
              ],
            }
          : entity === ReceptionDeskShift
            ? { find: async () => [{ deskCode: 'Q1' }] }
            : {
                createQueryBuilder: () => builder([previous]),
                insert: async (rows: any[]) => {
                  inserted.push(...rows);
                },
              },
    };
    const config = {
      receptionEta: { serviceMinutes: 15, counterCount: 1 },
      receptionDeskShiftsEnabled: true,
      queueIssuanceWindows: [{ start: '00:00', end: '24:00' }],
    };
    await refreshReceptionEtaHistory(manager as any, config as any);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].estimatedStartAt).toBeNull();
  },
);
