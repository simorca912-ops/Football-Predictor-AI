import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExactScoreDistribution,
  evaluateExactScoreDistribution,
  resolveExactScoreLambdas,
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

test('candidate lambdas map to their actual archived sources and D remains C-identical', () => {
  const archive = {
    baselinePoisson: { lambdaHome: 1.4, lambdaAway: 0.9 },
    rawAdjustedPoisson: { lambdaHome: 1.5, lambdaAway: 0.8 },
    researchShadow: { lambdaC: { home: 1.6, away: 0.7 } },
  };
  assert.deepEqual(resolveExactScoreLambdas(archive, 'A'), { home: 1.4, away: 0.9 });
  assert.deepEqual(resolveExactScoreLambdas(archive, 'B'), { home: 1.5, away: 0.8 });
  assert.deepEqual(resolveExactScoreLambdas(archive, 'C'), { home: 1.6, away: 0.7 });
  assert.deepEqual(resolveExactScoreLambdas(archive, 'D'), { home: 1.6, away: 0.7 });
  const c = resolveExactScoreLambdas(archive, 'C');
  const d = resolveExactScoreLambdas(archive, 'D');
  assert.deepEqual(
    buildExactScoreDistribution(c.home, c.away),
    buildExactScoreDistribution(d.home, d.away),
  );
});

test('missing candidate lambdas fail closed instead of inferring from market probabilities', () => {
  assert.throws(() => resolveExactScoreLambdas({
    baselinePoisson: { lambdaHome: 1.2, lambdaAway: 1.1 },
  }, 'C'), /Missing or invalid archived exact-score lambdas/);
  assert.throws(() => resolveExactScoreLambdas({
    baselinePoisson: { lambdaHome: 1.2, lambdaAway: 1.1 },
  }, 'D'), /Missing or invalid archived exact-score lambdas/);
});

test('invalid expected goals and actual scores are rejected', () => {
  assert.throws(() => buildExactScoreDistribution(-1, 1));
  const distribution = buildExactScoreDistribution(1, 1);
  assert.throws(() => evaluateExactScoreDistribution(distribution, -1, 0));
});
