import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateFirstHalfGoalBaseline } from '../src/shared/firstHalfGoalBaseline.ts';

test('returns complementary binary probabilities that sum to one', () => {
  const result = calculateFirstHalfGoalBaseline({
    lambdaHomeFullTime: 1.4,
    lambdaAwayFullTime: 1.1,
  });
  assert.ok(Math.abs(result.probabilityGoalOrMore + result.probabilityZeroZero - 1) < 1e-12);
  assert.ok(result.probabilityGoalOrMore > 0 && result.probabilityGoalOrMore < 1);
  assert.ok(result.probabilityZeroZero > 0 && result.probabilityZeroZero < 1);
});

test('uses the neutral 44% first-half share when verified split data is absent', () => {
  const result = calculateFirstHalfGoalBaseline({
    lambdaHomeFullTime: 1.4,
    lambdaAwayFullTime: 1.1,
  });
  assert.equal(result.lambdaHome1H, 0.62);
  assert.equal(result.lambdaAway1H, 0.48);
});

test('rejects invalid full-time lambdas', () => {
  assert.throws(() => calculateFirstHalfGoalBaseline({
    lambdaHomeFullTime: 0,
    lambdaAwayFullTime: 1.1,
  }));
  assert.throws(() => calculateFirstHalfGoalBaseline({
    lambdaHomeFullTime: Number.NaN,
    lambdaAwayFullTime: 1.1,
  }));
});

test('falls back to the neutral share for invalid split summaries', () => {
  const invalidCases = [
    { matchesWithHalfData: -1, avg1HGoalsFor: 2, avg2HGoalsFor: 3, avg1HGoalsAgainst: 2, avg2HGoalsAgainst: 3 },
    { matchesWithHalfData: 2.5, avg1HGoalsFor: 2, avg2HGoalsFor: 3, avg1HGoalsAgainst: 2, avg2HGoalsAgainst: 3 },
    { matchesWithHalfData: 5, avg1HGoalsFor: -1, avg2HGoalsFor: 3, avg1HGoalsAgainst: 2, avg2HGoalsAgainst: 3 },
    { matchesWithHalfData: 5, avg1HGoalsFor: 2, avg2HGoalsFor: Number.POSITIVE_INFINITY, avg1HGoalsAgainst: 2, avg2HGoalsAgainst: 3 },
  ];
  for (const stats of invalidCases) {
    const result = calculateFirstHalfGoalBaseline({
      lambdaHomeFullTime: 1.4,
      lambdaAwayFullTime: 1.1,
      homeStats: stats,
    });
    assert.equal(result.lambdaHome1H, 0.62);
  }
});
