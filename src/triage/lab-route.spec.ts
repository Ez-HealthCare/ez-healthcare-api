import { runKahnAlgorithm } from './triage-dag.service';
import { expect, test } from '@jest/globals';

test('recomputes travel from the last selected floor and keeps prerequisites', () => {
  const floors: Record<string, number> = { A: 0, B: 3, C: 4, D: 3 };
  const edges = [{ from: 'C', to: 'D', type: 'required', reason: 'test' }];
  const route = runKahnAlgorithm(
    ['A', 'C', 'B', 'D'],
    edges,
    (room, prev) => (room === 'A' ? 4 : 0) + Math.abs(floors[room] - (prev ? floors[prev] : 0)),
  );
  expect(route.sortedOrder).toEqual(['B', 'C', 'D', 'A']);
});
test('rejects a cycle even with queue weights', () => {
  expect(
    runKahnAlgorithm(['A'], [{ from: 'A', to: 'A', type: 'required', reason: 'test' }], () => 0)
      .isAcyclic,
  ).toBe(false);
});
