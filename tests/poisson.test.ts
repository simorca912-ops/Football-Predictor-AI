import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildUnifiedPoissonMatrix,
  calculatePoissonPrediction,
  poissonPmf,
} from '../src/shared/poisson.ts';

test('Poisson probability mass is approximately 1 across a sufficiently wide score range', () => {
  for (const lambda of [0.25, 0.8, 1.6, 2.4, 3.8]) {
    const total = Array.from({ length: 25 }, (_, goals) => poissonPmf(goals, lambda))
      .reduce((sum, probability) => sum + probability, 0);
    assert.ok(Math.abs(total - 1) < 1e-8, `lambda=${lambda}, total=${total}`);
  }
});

test('swapping home and away expected goals swaps 1X2 and team scoring probabilities', () => {
  const forward = buildUnifiedPoissonMatrix(1.9, 0.8);
  const reversed = buildUnifiedPoissonMatrix(0.8, 1.9);

  assert.equal(forward.markets.homeWinProb, reversed.markets.awayWinProb);
  assert.equal(forward.markets.awayWinProb, reversed.markets.homeWinProb);
  assert.equal(forward.markets.drawProb, reversed.markets.drawProb);
  assert.equal(forward.markets.homeScore1PlusProb, reversed.markets.awayScore1PlusProb);
  assert.equal(forward.markets.awayScore1PlusProb, reversed.markets.homeScore1PlusProb);
  assert.equal(forward.markets.bttsYesProb, reversed.markets.bttsYesProb);
  assert.equal(forward.markets.expectedTotalGoals, reversed.markets.expectedTotalGoals);
});

test('calculatePoissonPrediction preserves side orientation when team inputs are swapped', () => {
  const homeFirst = calculatePoissonPrediction({
    homeAttackStrength: 1.35,
    homeDefenseStrength: 0.92,
    awayAttackStrength: 0.78,
    awayDefenseStrength: 1.22,
    leagueAvgHomeGoals: 1.48,
    leagueAvgAwayGoals: 1.12,
    usedLeagueBaselineFallback: false,
  });
  const awayFirst = calculatePoissonPrediction({
    homeAttackStrength: 0.78,
    homeDefenseStrength: 1.22,
    awayAttackStrength: 1.35,
    awayDefenseStrength: 0.92,
    leagueAvgHomeGoals: 1.12,
    leagueAvgAwayGoals: 1.48,
    usedLeagueBaselineFallback: false,
  });

  assert.equal(homeFirst.lambdaHome, awayFirst.lambdaAway);
  assert.equal(homeFirst.lambdaAway, awayFirst.lambdaHome);
  assert.equal(homeFirst.homeWinProb, awayFirst.awayWinProb);
  assert.equal(homeFirst.awayWinProb, awayFirst.homeWinProb);
  assert.equal(homeFirst.drawProb, awayFirst.drawProb);
});
