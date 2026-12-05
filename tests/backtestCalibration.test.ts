import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCalibrationBuckets } from '../src/shared/backtestMetrics.ts';

test('calibration buckets compare average predicted probability with observed hit rate', () => {
  const buckets = buildCalibrationBuckets([
    { probabilityPct: 84, hit: true },
    { probabilityPct: 88, hit: false },
    { probabilityPct: 93, hit: true },
    { probabilityPct: 8, hit: false },
    { probabilityPct: 100, hit: true },
    { probabilityPct: Number.NaN, hit: true },
  ]);

  assert.equal(buckets.length, 10);
  assert.deepEqual(buckets[0], {
    lowerBoundPct: 0,
    upperBoundPct: 10,
    sampleCount: 1,
    averagePredictedPct: 8,
    observedHitPct: 0,
  });
  assert.deepEqual(buckets[8], {
    lowerBoundPct: 80,
    upperBoundPct: 90,
    sampleCount: 2,
    averagePredictedPct: 86,
    observedHitPct: 50,
  });
  assert.deepEqual(buckets[9], {
    lowerBoundPct: 90,
    upperBoundPct: 100,
    sampleCount: 2,
    averagePredictedPct: 96.5,
    observedHitPct: 100,
  });
});

test('calibration buckets keep empty confidence ranges explicit', () => {
  const buckets = buildCalibrationBuckets([]);
  assert.ok(buckets.every((bucket) =>
    bucket.sampleCount === 0 &&
    bucket.averagePredictedPct === null &&
    bucket.observedHitPct === null
  ));
});
