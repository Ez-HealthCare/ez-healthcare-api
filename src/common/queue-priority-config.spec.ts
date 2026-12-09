import 'reflect-metadata';
import { jest } from '@jest/globals';
import { resolveQueuePriorityConfig, routeHeuristicCost } from './queue-priority-config';
import { QUEUE_PRIORITY_DEFAULTS } from './constants/clinical.constants';
import { VisitService } from '../visit/visit.service';
import { Role } from '../user/enums/role.enum';

describe('route priority configuration', () => {
  it.each([
    undefined,
    null,
    'not json',
    '[]',
    '{"alphaWaitWeight":-1}',
    '{"betaDistanceWeight":"1"}',
    '{"autoPriorityRecall":"true"}',
  ])('uses known defaults for missing/invalid legacy config: %s', (value) => {
    expect(resolveQueuePriorityConfig(value)).toEqual(QUEUE_PRIORITY_DEFAULTS);
  });
  it('merges partial settings and preserves explicit zero', () => {
    expect(resolveQueuePriorityConfig('{"alphaWaitWeight":0}')).toEqual({
      ...QUEUE_PRIORITY_DEFAULTS,
      alphaWaitWeight: 0,
    });
  });
  it('does not return infinity when individually finite weights overflow multiplication', () => {
    const config = resolveQueuePriorityConfig('{"alphaWaitWeight":1e308}');
    expect(routeHeuristicCost(20, 3, config)).toBe(14.9);
  });
  it('reads stored weights on each request and keeps clinical step order', async () => {
    let configValue = '{"alphaWaitWeight":0.1,"betaDistanceWeight":2}';
    const findOne = jest.fn(async () => ({ configValue }));
    const visit = {
      id: 'visit',
      patientId: 'patient',
      currentDepartment: { floor: 0 },
      steps: [
        { id: 'second', sequenceOrder: 2, department: { floor: 0, avgServiceTimeMin: 1 } },
        { id: 'first', sequenceOrder: 1, department: { floor: 3, avgServiceTimeMin: 10 } },
      ],
    };
    const service = new VisitService(
      { findOne: async () => visit } as any,
      {} as any,
      {} as any,
      { getRepository: () => ({ findOne }) } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const first = await service.getRoute('visit', 'patient', Role.PATIENT);
    expect(first.routeStations.map((s) => s.stepId)).toEqual(['first', 'second']);
    expect(first.routeStations[0].heuristicCost).toBe(8);
    configValue = '{"alphaWaitWeight":1,"betaDistanceWeight":0}';
    const updated = await service.getRoute('visit', 'patient', Role.PATIENT);
    expect(updated.routeStations[0].heuristicCost).toBe(20);
    expect(updated.routeStations[0].estimatedWaitMin).toBe(20);
    expect(findOne).toHaveBeenCalledTimes(2);
    await expect(service.getRoute('visit', 'other-patient', Role.PATIENT)).rejects.toThrow();
    expect(findOne).toHaveBeenCalledTimes(2);
  });
});
