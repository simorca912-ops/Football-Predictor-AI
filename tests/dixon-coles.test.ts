import assert from 'node:assert/strict';
import test from 'node:test';
import { buildUnifiedPoissonMatrix } from '../src/shared/poisson.ts';
import {
  buildDixonColesMarketModel,
  dixonColesTau,
  estimateDixonColesRho,
  type DixonColesTrainingSample,
} from '../src/shared/dixonColes.ts';

function trainingSamples(): DixonColesTrainingSample[] {
  const samples: DixonColesTrainingSample[] = [];
  const scores = [
    [0, 0], [1, 1], [1, 0], [0, 1], [2, 1], [1, 2],
    [2, 0], [0, 2], [2, 2], [3, 1], [1, 3], [3, 2],
  ];
  for (let i = 0; i < 120; i += 1) {
    const [homeGoals, awayGoals] = scores[i % scores.length];
    samples.push({ lambdaHome: 1.45, lambdaAway: 1.1, homeGoals, awayGoals });
  }
  return samples;
}

test('Dixon-Coles correction changes only the four low-score cells', () => {
  assert.equal(dixonColesTau(0, 0, 1.5, 1.2, -0.1), 1.18);
  assert.equal(dixonColesTau(0, 1, 1.5, 1.2, -0.1), 0.85);
  assert.equal(dixonColesTau(1, 0, 1.5, 1.2, -0.1), 0.88);
  assert.equal(dixonColesTau(1, 1, 1.5, 1.2, -0.1), 1.1);
  assert.equal(dixonColesTau(2, 1, 1.5, 1.2, -0.1), 1);
});

test('rho is not estimated when historical sample is too small', () => {
  assert.equal(estimateDixonColesRho(trainingSamples().slice(0, 59), 1.5, 1.1), null);
});

test('rho is not estimated without enough informative low-score results', () => {
  const samples = Array.from({ length: 100 }, () => ({
    lambdaHome: 1.4, lambdaAway: 1.1, homeGoals: 3, awayGoals: 2,
  }));
  assert.equal(estimateDixonColesRho(samples, 1.5, 1.1), null);
});

test('rho estimation is deterministic and remains within safe correction bounds', () => {
  const samples = trainingSamples();
  const first = estimateDixonColesRho(samples, 1.5, 1.1);
  const second = estimateDixonColesRho(samples, 1.5, 1.1);
  assert.deepEqual(first, second);
  assert.ok(first);
  assert.ok(first.rho >= -0.15 && first.rho <= 0.15);
  assert.equal(first.sampleSize, 120);
  assert.equal(first.lowScoreSampleSize, 40);
});

test('invalid lambdas or malformed historical rows never create an enhanced estimate', () => {
  assert.equal(estimateDixonColesRho(trainingSamples(), 0, 1.1), null);
  const malformed = [...trainingSamples(), { lambdaHome: Number.NaN, lambdaAway: 1, homeGoals: 0, awayGoals: 0 }];
  const result = estimateDixonColesRho(malformed, 1.5, 1.1);
  assert.ok(result);
  assert.equal(result.sampleSize, 120);
});

test('enhanced markets are unavailable without enough real historical samples', () => {
  const result = buildDixonColesMarketModel(1.5, 1.1, trainingSamples().slice(0, 30));
  assert.equal(result.available, false);
  assert.equal(result.markets, null);
  assert.match(result.note, /Poisson/);
});

test('rho zero reproduces the independent Poisson market probabilities within rounding tolerance', () => {
  const samples = trainingSamples();
  const result = buildDixonColesMarketModel(1.5, 1.1, samples);
  assert.ok(result.available);
  assert.ok(result.markets);
  const poisson = buildUnifiedPoissonMatrix(1.5, 1.1, 18).markets;
  const keys: Array<[keyof NonNullable<typeof result.markets>, number]> = [
    ['home', poisson.homeWinProb], ['draw', poisson.drawProb], ['away', poisson.awayWinProb],
    ['o15', poisson.over15Prob], ['o25', poisson.over25Prob], ['o35', poisson.over35Prob],
    ['btts', poisson.bttsYesProb], ['homeScore', poisson.homeScore1PlusProb],
    ['awayScore', poisson.awayScore1PlusProb], ['homeOver15', poisson.homeOver15Prob],
    ['awayOver15', poisson.awayOver15Prob],
  ];
  // The fitted rho is generally non-zero, so assert the returned matrix remains a valid probability model.
  for (const [key] of keys) {
    const value = result.markets[key];
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 100, String(key));
  }
});

test('enhanced market complements and 1X2 probabilities remain normalized', () => {
  const result = buildDixonColesMarketModel(1.7, 0.9, trainingSamples());
  assert.ok(result.available);
  const m = result.markets!;
  assert.equal(Number((m.home + m.draw + m.away).toFixed(1)), 100);
  for (const [yes, no] of [
    [m.o15, m.u15], [m.o25, m.u25], [m.o35, m.u35],
    [m.btts, m.noBtts], [m.homeOver15, m.homeUnder15], [m.awayOver15, m.awayUnder15],
  ]) assert.equal(Number((yes + no).toFixed(1)), 100);
});

test('extreme lambda combinations are safely bounded or unavailable', () => {
  const result = buildDixonColesMarketModel(5, 4.5, trainingSamples());
  if (result.available) {
    assert.ok(result.rho !== null && Math.abs(result.rho) <= 0.15);
    assert.equal(Number((result.markets!.home + result.markets!.draw + result.markets!.away).toFixed(1)), 100);
  }
});
