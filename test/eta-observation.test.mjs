import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEtaObservations } from '../tools/evaluate-eta-observations.mjs';
const row = (extra = {}) => ({
  subjectKey: 'QA-P01',
  stage: 'reception',
  queueCycle: 'initial',
  calculatedAt: '2026-12-03T08:00:00+07:00',
  estimatedStartAt: '2026-12-03T08:05:00+07:00',
  actualStartedAt: '2026-12-03T08:10:00+07:00',
  ...extra,
});
test('uses the last pre-service forecast, discarding hindsight updates', () => {
  const r = evaluateEtaObservations([
    row(),
    row({
      calculatedAt: '2026-12-03T08:09:00+07:00',
      estimatedStartAt: '2026-12-03T08:08:00+07:00',
    }),
    row({
      calculatedAt: '2026-12-03T08:11:00+07:00',
      estimatedStartAt: '2026-12-03T08:10:00+07:00',
    }),
  ]);
  assert.equal(r.total.maeMinutes, 2);
  assert.equal(r.total.afterStartDiscarded, 1);
  assert.equal(r.total.pairedCycles, 1);
});
test('does not cherry-pick an older finite forecast when the latest is unavailable', () => {
  const r = evaluateEtaObservations([
    row(),
    row({ calculatedAt: '2026-12-03T08:09:00+07:00', estimatedStartAt: null }),
  ]);
  assert.equal(r.total.maeMinutes, null);
  assert.equal(r.total.coveragePct, 0);
});
test('keeps unserved and different-stage/cycle observations separate', () => {
  const r = evaluateEtaObservations([
    row(),
    row({ stage: 'nurse', actualStartedAt: null }),
    row({ queueCycle: 'recalled', actualStartedAt: null }),
  ]);
  assert.equal(r.total.cycles, 3);
  assert.equal(r.total.observedCycles, 1);
  assert.equal(r.byStage.nurse.maeMinutes, null);
});
test('rejects conflicting outcomes and ambiguous timestamp zones', () => {
  assert.throws(
    () => evaluateEtaObservations([row(), row({ actualStartedAt: '2026-12-03T08:12:00+07:00' })]),
    /Conflicting/,
  );
  assert.throws(
    () => evaluateEtaObservations([row({ calculatedAt: '2026-12-03T08:00:00' })]),
    /timezone/,
  );
});
