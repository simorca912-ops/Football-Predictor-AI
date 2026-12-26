import assert from 'node:assert/strict';
import test from 'node:test';
import { runTeamGoalWalkForward } from '../src/shared/independentTeamGoalWalkForward.ts';
import type { IndependentEspnFixture } from '../server/independentEspnHistory.ts';

function fixture(eventId: string, day: number, home: string, away: string, hg: number, ag: number): IndependentEspnFixture {
  return {
    eventId,
    kickoffUtc: new Date(Date.UTC(2026, 0, day)).toISOString(),
    competitionId: 'league-a',
    homeTeamId: home,
    awayTeamId: away,
    homeGoals: hg,
    awayGoals: ag,
  };
}

test('walk-forward evaluator reports every market and abstains without sufficient history', () => {
  const fixtures = [
    fixture('one', 1, 'a', 'b', 2, 1),
    fixture('two', 2, 'c', 'd', 1, 0),
    fixture('three', 3, 'a', 'c', 0, 0),
    fixture('four', 4, 'b', 'd', 2, 2),
  ];
  const report = runTeamGoalWalkForward(fixtures, {
    minimumSampleSize: 2,
    minimumBaselineSampleSize: 1,
    priorStrength: 2,
    recencyHalfLifeDays: 180,
    minimumConservativeEdge: 0,
    zScore: 1.96,
  });
  assert.equal(report.fixtureCount, 4);
  assert.equal(report.marketMetrics.length, 4);
  assert.ok(report.marketMetrics.every((item) => item.abstentions > 0));
  assert.equal(report.predictions.length, 0);
});

test('walk-forward evaluator keeps target fixture out of its own training window', () => {
  const fixtures = [
    fixture('early-1', 1, 'a', 'x', 2, 0),
    fixture('early-2', 2, 'y', 'b', 0, 2),
    fixture('target', 3, 'a', 'b', 2, 1),
  ];
  const report = runTeamGoalWalkForward(fixtures, {
    minimumSampleSize: 1,
    minimumBaselineSampleSize: 1,
    priorStrength: 1,
    recencyHalfLifeDays: 180,
    minimumConservativeEdge: 0,
    zScore: 1.96,
  });
  assert.equal(report.predictions.some((row) => row.eventId === 'target'), false);
});
