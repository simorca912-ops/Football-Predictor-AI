import test from 'node:test';
import assert from 'node:assert/strict';
import { runScoreMarketWalkForward, SCORE_DERIVED_MARKET_KEYS } from '../src/shared/independentScoreMarketWalkForward.ts';
import type { IndependentEspnFixture } from '../server/independentEspnHistory.ts';

function fixture(index: number): IndependentEspnFixture {
  const date = new Date(Date.UTC(2020, 0, 1 + index * 7)).toISOString();
  return {
    eventId: 'event-' + index, kickoffUtc: date, competitionId: 'league-a',
    homeTeamId: 'h-' + (index % 20), awayTeamId: 'a-' + (index % 20),
    homeGoals: index % 4 === 0 ? 3 : index % 3, awayGoals: index % 5 === 0 ? 0 : index % 2,
  };
}

const config = {
  minimumSampleSize: 20, minimumBaselineSampleSize: 20, priorStrength: 10,
  recencyHalfLifeDays: 10000, minimumConservativeEdge: 0, zScore: 1.96,
};

test('evaluates 20 semantically distinct full-time score markets', () => {
  assert.equal(SCORE_DERIVED_MARKET_KEYS.length, 20);
  assert.equal(new Set(SCORE_DERIVED_MARKET_KEYS).size, 20);
  const rows = Array.from({ length: 180 }, (_, i) => fixture(i));
  const report = runScoreMarketWalkForward(rows, config);
  assert.equal(report.marketMetrics.length, 20);
  assert.ok(report.fixtureCount === 180);
  assert.ok(report.predictions.every((p) => rows.some((f) => f.eventId === p.eventId && f.kickoffUtc === p.kickoffUtc)));
});

test('each selected pick is one eligible market for one target fixture', () => {
  const report = runScoreMarketWalkForward(Array.from({ length: 180 }, (_, i) => fixture(i)), config);
  const ids = report.selectedPicks.map((p) => p.eventId);
  assert.equal(new Set(ids).size, ids.length);
  for (const pick of report.selectedPicks) {
    assert.ok(SCORE_DERIVED_MARKET_KEYS.includes(pick.marketKey as typeof SCORE_DERIVED_MARKET_KEYS[number]));
    assert.ok(pick.probability >= 0 && pick.probability <= 1);
  }
});

test('duplicate event IDs do not inflate the walk-forward sample', () => {
  const rows = Array.from({ length: 80 }, (_, i) => fixture(i));
  const report = runScoreMarketWalkForward([...rows, rows[0]], config);
  assert.equal(report.fixtureCount, 80);
});
