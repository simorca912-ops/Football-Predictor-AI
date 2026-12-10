import assert from 'node:assert/strict';
import test from 'node:test';
import { buildUnifiedPoissonMatrix } from '../src/shared/poisson.ts';
import {
  buildDixonColesMarketModel,
  calculateDixonColesMarketProbabilities,
  calculateDixonColesTopCorrectScores,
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

test('rho zero reproduces independent Poisson probabilities within rounding tolerance', () => {
  const adjusted = calculateDixonColesMarketProbabilities(1.5, 1.1, 0);
  assert.ok(adjusted);
  const poisson = buildUnifiedPoissonMatrix(1.5, 1.1, 18).markets;
  const pairs: Array<[number, number]> = [
    [adjusted.home, poisson.homeWinProb], [adjusted.draw, poisson.drawProb],
    [adjusted.away, poisson.awayWinProb], [adjusted.o15, poisson.over15Prob],
    [adjusted.o25, poisson.over25Prob], [adjusted.o35, poisson.over35Prob],
    [adjusted.btts, poisson.bttsYesProb], [adjusted.homeScore, poisson.homeScore1PlusProb],
    [adjusted.awayScore, poisson.awayScore1PlusProb], [adjusted.homeOver15, poisson.homeOver15Prob],
    [adjusted.awayOver15, poisson.awayOver15Prob],
  ];
  for (const [actual, expected] of pairs) assert.ok(Math.abs(actual - expected) <= 0.1, `${actual} vs ${expected}`);
});

test('Dixon-Coles low-score correction can change 1X2, BTTS, and total-goals markets after normalization', () => {
  const independent = calculateDixonColesMarketProbabilities(1.5, 1.1, 0);
  const corrected = calculateDixonColesMarketProbabilities(1.5, 1.1, -0.1);
  assert.ok(independent);
  assert.ok(corrected);
  assert.notEqual(corrected.home, independent.home);
  assert.notEqual(corrected.draw, independent.draw);
  assert.notEqual(corrected.away, independent.away);
  assert.notEqual(corrected.btts, independent.btts);
  assert.notEqual(corrected.o15, independent.o15);
  // Dixon-Coles only reweights 0-0, 1-0, 0-1, and 1-1. The O2.5 and O3.5
  // event regions contain none of these cells, so their probabilities remain
  // unchanged after normalization of the complete score grid.
  assert.equal(corrected.o25, independent.o25);
  assert.equal(corrected.o35, independent.o35);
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

test('Dixon-Coles exact-score output is normalized and contains five corrected outcomes', () => {
  const scores = calculateDixonColesTopCorrectScores(1.5, 1.1, -0.08);
  assert.ok(scores);
  assert.equal(scores.length, 5);
  assert.ok(scores.every((score) => Number.isFinite(score.probability) && score.probability >= 0));
  assert.ok(scores.every((score, index) => index === 0 || scores[index - 1].probability >= score.probability));
});

test('Dixon-Coles model includes corrected exact scores only when historical calibration is available', () => {
  const model = buildDixonColesMarketModel(1.5, 1.1, trainingSamples());
  assert.equal(model.available, true);
  assert.equal(model.topCorrectScores?.length, 5);
  const unavailable = buildDixonColesMarketModel(1.5, 1.1, trainingSamples().slice(0, 30));
  assert.equal(unavailable.topCorrectScores, null);
});

test('Dixon-Coles does not impose a 75 percent outcome-class ceiling', () => {
  const markets = calculateDixonColesMarketProbabilities(4.2, 0.25, 0);
  const scores = calculateDixonColesTopCorrectScores(4.2, 0.25, 0);
  assert.ok(markets);
  assert.ok(scores);
  assert.ok(markets.home > 75);
  assert.equal(scores.length, 5);
});

test('Dixon-Coles score grid expands beyond its legacy 18-goal minimum for high rates', () => {
  const adjusted = calculateDixonColesTopCorrectScores(4.2, 4.2, 0);
  const independent = buildUnifiedPoissonMatrix(4.2, 4.2).topCorrectScores;
  assert.ok(adjusted);
  assert.equal(adjusted.length, 5);
  assert.deepEqual(
    adjusted.map((score) => [score.homeGoals, score.awayGoals]),
    independent.map((score) => [score.homeGoals, score.awayGoals])
  );
  for (let i = 0; i < 5; i += 1) {
    assert.ok(Math.abs(adjusted[i].probability - independent[i].probability) < 0.01);
  }
});
