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
  fitPlattOvr1X2,
  applyPlattOvr1X2,
  applyOptionalPlattOvr1X2,
  selectPlattOvr1X2TrainingSamples,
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


test('OVR Platt calibrates only the 1X2 triplet and normalizes the result', () => {
  const outcomes = ['1', 'X', '2'] as const;
  const samples = Array.from({ length: 180 }, (_, i) => {
    const outcome = outcomes[i % 3];
    const probabilities: [number, number, number] = outcome === '1'
      ? [0.58, 0.22, 0.20]
      : outcome === 'X'
        ? [0.48, 0.30, 0.22]
        : [0.42, 0.23, 0.35];
    return { probabilities, outcome };
  });
  const model = fitPlattOvr1X2(samples);
  assert.ok(model);
  assert.equal(model.sampleSize, 180);
  const result = applyPlattOvr1X2([0.5, 0.25, 0.25], model!);
  assert.ok(result.every((p) => Number.isFinite(p) && p > 0 && p < 1));
  assert.ok(Math.abs(result.reduce((sum, p) => sum + p, 0) - 1) < 1e-10);
});

test('OVR Platt rejects insufficient 1X2 samples', () => {
  const samples = Array.from({ length: 39 }, () => ({
    probabilities: [0.5, 0.25, 0.25] as [number, number, number],
    outcome: '1' as const,
  }));
  assert.equal(fitPlattOvr1X2(samples), null);
});


test('OVR Platt requires at least 40 observed samples for each 1X2 outcome', () => {
  const outcomes = ['1', 'X', '2'] as const;
  const samples = Array.from({ length: 120 }, (_, i) => ({
    probabilities: [0.5, 0.25, 0.25] as [number, number, number],
    outcome: i < 80 ? outcomes[0] : i < 100 ? outcomes[1] : outcomes[2],
  }));
  assert.equal(fitPlattOvr1X2(samples), null);
});

test('Platt feature flag preserves the complete Poisson prediction when disabled and changes only 1X2 when enabled', () => {
  const outcomes = ['1', 'X', '2'] as const;
  const samples = Array.from({ length: 180 }, (_, i) => {
    const outcome = outcomes[i % 3];
    const probabilities: [number, number, number] = outcome === '1'
      ? [0.58, 0.22, 0.20]
      : outcome === 'X'
        ? [0.48, 0.30, 0.22]
        : [0.42, 0.23, 0.35];
    return { probabilities, outcome };
  });
  const model = fitPlattOvr1X2(samples);
  assert.ok(model);
  const prediction = {
    lambdaHome: 1.42,
    lambdaAway: 0.96,
    homeWinProb: 51.25,
    drawProb: 26.75,
    awayWinProb: 22,
    over15Prob: 72.1,
    over25Prob: 48.3,
    under35Prob: 82.4,
    bttsYesProb: 49.8,
    bttsNoProb: 50.2,
    topCorrectScores: [{ homeGoals: 1, awayGoals: 0, probability: 13.2 }],
    leagueAvgHomeGoals: 1.51,
    leagueAvgAwayGoals: 1.17,
    usedLeagueBaselineFallback: false,
    unifiedMarkets: {
      maxGoalsGrid: 8,
      rawMatrixMassPct: 99.9,
      truncationResidualPct: 0.1,
      homeWinProb: 51.25,
      drawProb: 26.75,
      awayWinProb: 22,
      over15Prob: 72.1,
      under15Prob: 27.9,
      over25Prob: 48.3,
      under25Prob: 51.7,
      over35Prob: 17.6,
      under35Prob: 82.4,
      bttsYesProb: 49.8,
      bttsNoProb: 50.2,
      homeScore1PlusProb: 75,
      awayScore1PlusProb: 62,
      homeOver15Prob: 42,
      homeUnder15Prob: 58,
      awayOver15Prob: 31,
      awayUnder15Prob: 69,
      top5CorrectScoresSumPct: 38,
      expectedTotalGoals: 2.38,
      homeZeroGoalsProb: 24,
      awayZeroGoalsProb: 38,
    },
  };
  const disabled = applyOptionalPlattOvr1X2(prediction, false, model!);
  assert.strictEqual(disabled, prediction);

  const enabled = applyOptionalPlattOvr1X2(prediction, true, model!);
  assert.notDeepEqual(
    [enabled.homeWinProb, enabled.drawProb, enabled.awayWinProb],
    [prediction.homeWinProb, prediction.drawProb, prediction.awayWinProb]
  );
  for (const key of [
    'lambdaHome', 'lambdaAway', 'over15Prob', 'over25Prob', 'under35Prob',
    'bttsYesProb', 'bttsNoProb', 'topCorrectScores', 'leagueAvgHomeGoals',
    'leagueAvgAwayGoals', 'usedLeagueBaselineFallback',
  ] as const) {
    assert.deepEqual(enabled[key], prediction[key], `unexpected change to ${key}`);
  }
  assert.deepEqual(
    { ...enabled.unifiedMarkets, homeWinProb: prediction.unifiedMarkets!.homeWinProb,
      drawProb: prediction.unifiedMarkets!.drawProb, awayWinProb: prediction.unifiedMarkets!.awayWinProb },
    prediction.unifiedMarkets
  );
});


test('Platt training selector admits only completed genuine pre-kickoff records before target kickoff', () => {
  const base = {
    recordOrigin: 'pre_kickoff_saved',
    status: 'completed',
    actualResult: { outcome: '1' as const },
    matchDate: '2026-10-10T15:00:00.000Z',
    predictedAt: '2026-10-10T12:00:00.000Z',
    adjustedPoisson: { homeWinProb: 50, drawProb: 25, awayWinProb: 25 },
  };
  const records = [
    base,
    { ...base, recordOrigin: 'historical_walk_forward' },
    { ...base, status: 'pending' },
    { ...base, actualResult: null },
    { ...base, predictedAt: '2026-10-10T16:00:00.000Z' },
    { ...base, matchDate: '2026-10-12T15:00:00.000Z' },
    { ...base, adjustedPoisson: { homeWinProb: Number.NaN, drawProb: 25, awayWinProb: 25 } },
  ];
  const samples = selectPlattOvr1X2TrainingSamples(records, Date.parse('2026-10-11T00:00:00.000Z'));
  assert.deepEqual(samples, [{
    probabilities: [0.5, 0.25, 0.25],
    outcome: '1',
  }]);
  assert.deepEqual(selectPlattOvr1X2TrainingSamples(records, Number.NaN), []);
});

test('Platt training selector excludes predictions made at or after kickoff and target fixture kickoff', () => {
  const record = {
    recordOrigin: 'pre_kickoff_saved',
    status: 'completed',
    actualResult: { outcome: 'X' as const },
    matchDate: '2026-10-10T15:00:00.000Z',
    predictedAt: '2026-10-10T15:00:00.000Z',
    adjustedPoisson: { homeWinProb: 40, drawProb: 30, awayWinProb: 30 },
  };
  assert.deepEqual(selectPlattOvr1X2TrainingSamples([record], Date.parse('2026-10-11T00:00:00.000Z')), []);
  assert.deepEqual(selectPlattOvr1X2TrainingSamples([{
    ...record, predictedAt: '2026-10-10T12:00:00.000Z',
  }], Date.parse('2026-10-10T15:00:00.000Z')), []);
});
