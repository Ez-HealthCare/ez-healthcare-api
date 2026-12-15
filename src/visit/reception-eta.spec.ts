import { estimateReceptionStart } from './reception-eta';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 12, 1, minute));

describe('estimateReceptionStart', () => {
  it('schedules four simultaneous arrivals across two busy counters', () => {
    expect(
      [0, 1, 2, 3].map((ahead) =>
        estimateReceptionStart(at(4), at(30), 2, 5, ahead, [at(0), at(2)]),
      ),
    ).toEqual([at(5), at(7), at(10), at(12)]);
  });

  it('does not assume an overdue call has released a counter', () => {
    expect(estimateReceptionStart(at(5), at(30), 2, 5, 0, [at(0), at(2)])).toEqual(at(7));
  });

  it('can start immediately when a counter is free', () => {
    expect(estimateReceptionStart(at(4), at(30), 2, 5, 0, [at(2)])).toEqual(at(4));
  });

  it('requires enough time to finish within the current window', () => {
    expect(estimateReceptionStart(at(28), at(30), 2, 5, 0, [])).toBeNull();
  });
});

it.each([
  [1, [at(0)], [7, 14, 21, 28]],
  [2, [at(0)], [0, 7, 7, 14]],
  [2, [at(0), at(0)], [7, 7, 14, 14]],
] as const)('orders four visits with %i staffed desks', (count, busy, expected) => {
  expect(
    [0, 1, 2, 3].map((i) => estimateReceptionStart(at(0), at(50), count, 7, i, [...busy])),
  ).toEqual(expected.map(at));
});
it('never frees a busy desk on timeout or counts an unassigned desk', () => {
  expect(estimateReceptionStart(at(8), at(50), 1, 7, 0, [at(0)])).toBeNull();
  expect(estimateReceptionStart(at(8), at(50), 2, 7, 1, [at(0)])).toEqual(at(15));
  expect(estimateReceptionStart(at(8), at(50), 0, 7, 0, [])).toBeNull();
});
