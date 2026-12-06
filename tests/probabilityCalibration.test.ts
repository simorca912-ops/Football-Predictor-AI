import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyIsotonicCalibrator,
  binaryBrier,
  binaryLogLoss,
  calibrationBands,
  fitIsotonicCalibrator,
  fitPlattCalibrator,
  applyPlattCalibrator,
  trainingBaseRate,
} from '../src/shared/probabilityCalibration.ts';

test('isotonic regression produces a monotone step function and improves a miscalibrated sample', () => {
  const samples = Array.from({ length: 100 }, (_, i) => ({
    probability: (i + 0.5) / 100,
    outcome: (i >= 65 ? 1 : 0) as 0 | 1,
  }));
  const model = fitIsotonicCalibrator(samples);
  assert.ok(model);
  const calibrated = samples.map((s) => ({ ...s, probability: applyIsotonicCalibrator(s.probability, model!) }));
  for (let i = 1; i < calibrated.length; i++) {
    assert.ok(calibrated[i].probability >= calibrated[i - 1].probability);
  }
  assert.ok(binaryBrier(calibrated)! < binaryBrier(samples)!);
});

test('isotonic fitting rejects insufficient or one-class training data', () => {
  assert.equal(fitIsotonicCalibrator(Array.from({ length: 39 }, (_, i) => ({ probability: i / 40, outcome: (i % 2) as 0 | 1 }))), null);
  assert.equal(fitIsotonicCalibrator(Array.from({ length: 50 }, (_, i) => ({ probability: i / 50, outcome: 1 as const }))), null);
});

test('calibration metrics and fine bands are stable and explicit for empty bands', () => {
  const samples = [
    { probability: 0.66, outcome: 1 as const },
    { probability: 0.72, outcome: 0 as const },
    { probability: 0.81, outcome: 1 as const },
  ];
  assert.equal(trainingBaseRate(samples), 2 / 3);
  assert.equal(binaryBrier(samples), 0.223367);
  assert.ok(binaryLogLoss(samples)! > 0);
  const bands = calibrationBands(samples);
  assert.deepEqual(bands.find((b) => b.lowerPct === 65), {
    lowerPct: 65, upperPct: 70, count: 1, predictedPct: 66, observedPct: 100,
  });
  assert.equal(bands.find((b) => b.lowerPct === 75)?.count, 0);
});

test('regularized Platt scaling remains bounded and preserves ordered probabilities', () => {
  const samples = Array.from({ length: 120 }, (_, i) => ({
    probability: 0.1 + (i / 120) * 0.8,
    outcome: (i >= 70 ? 1 : 0) as 0 | 1,
  }));
  const model = fitPlattCalibrator(samples);
  assert.ok(model);
  const calibrated = samples.map((sample) => applyPlattCalibrator(sample.probability, model!));
  assert.ok(calibrated.every((p) => p > 0 && p < 1));
  for (let i = 1; i < calibrated.length; i++) assert.ok(calibrated[i] >= calibrated[i - 1]);
});

test('Platt fitting rejects small and one-class samples', () => {
  assert.equal(fitPlattCalibrator(Array.from({ length: 20 }, (_, i) => ({ probability: i / 20, outcome: (i % 2) as 0 | 1 }))), null);
  assert.equal(fitPlattCalibrator(Array.from({ length: 50 }, (_, i) => ({ probability: i / 50, outcome: 0 as const }))), null);
});
