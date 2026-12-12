import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExactScoreDistribution,
  evaluateExactScoreDistribution,
} from '../server/exactScoreStudy.ts';

test('exact-score grid preserves total probability with an explicit overflow bucket', () => {
  const distribution = buildExactScoreDistribution(1.35, 1.1);
  assert.ok(Math.abs(distribution.totalProbability - 1) < 1e-12);
  assert.ok(distribution.overflowProbability >= 0);
  assert.ok(distribution.scores.some((item) => item.homeGoals === 1 && item.awayGoals === 1));
});

test('exact-score metrics reward a higher probability on the observed score', () => {
  const likely = buildExactScoreDistribution(1, 1);
  const unlikely = buildExactScoreDistribution(4, 0.2);
  const good = evaluateExactScoreDistribution(likely, 1, 1);
  const poor = evaluateExactScoreDistribution(unlikely, 1, 1);
  assert.ok(good.logLoss < poor.logLoss);
  assert.ok(good.brier < poor.brier);
});

test('top-k is ranked from the complete available score grid', () => {
  const distribution = buildExactScoreDistribution(1.2, 1.0);
  const top = [...distribution.scores].sort((a, b) => b.probability - a.probability)[0];
  const metrics = evaluateExactScoreDistribution(distribution, top.homeGoals, top.awayGoals);
  assert.equal(metrics.top1, true);
  assert.equal(metrics.top3, true);
  assert.equal(metrics.top5, true);
});

test('an observed score beyond the grid is scored against explicit overflow mass', () => {
  const distribution = buildExactScoreDistribution(0.1, 0.1, 0.009);
  const metrics = evaluateExactScoreDistribution(distribution, 40, 40);
  assert.equal(metrics.overflowObserved, true);
  assert.equal(metrics.top1, false);
  assert.ok(Number.isFinite(metrics.logLoss));
});

test('invalid expected goals and actual scores are rejected', () => {
  assert.throws(() => buildExactScoreDistribution(-1, 1));
  const distribution = buildExactScoreDistribution(1, 1);
  assert.throws(() => evaluateExactScoreDistribution(distribution, -1, 0));
});
