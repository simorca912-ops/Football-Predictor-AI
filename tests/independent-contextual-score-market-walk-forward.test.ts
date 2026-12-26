import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runContextualScoreMarketWalkForward,
} from '../src/shared/independentContextualScoreMarketWalkForward.ts';
import type { IndependentEspnFixture } from '../server/independentEspnHistory.ts';

function row(
  eventId: string,
  day: number,
  homeTeamId: string,
  awayTeamId: string,
  homeGoals: number,
  awayGoals: number,
): IndependentEspnFixture {
  return {
    eventId,
    kickoffUtc: new Date(Date.UTC(2020, 0, 1 + day)).toISOString(),
    competitionId: 'league-a',
    homeTeamId,
    awayTeamId,
    homeGoals,
    awayGoals,
  };
}

const config = {
  minimumSampleSize: 10,
  minimumBaselineSampleSize: 10,
  priorStrength: 2,
  recencyHalfLifeDays: 10000,
  minimumConservativeEdge: 0,
  zScore: 1.96,
};

function sampleFixtures(): IndependentEspnFixture[] {
  const fixtures: IndependentEspnFixture[] = [];
  let day = 0;
  for (let i = 0; i < 20; i++) {
    fixtures.push(row('home-role-' + i, day++, 'target-home', 'opponent-h-' + i, 2, 0));
    fixtures.push(row('away-role-' + i, day++, 'opponent-a-' + i, 'target-away', 1, 0));
    fixtures.push(row('baseline-' + i, day++, 'baseline-h-' + i, 'baseline-a-' + i, 0, 0));
  }
  fixtures.push(row('target-fixture', day + 1, 'target-home', 'target-away', 2, 0));
  return fixtures;
}

test('uses role-matched target-team history and an independent competition baseline', () => {
  const fixtures = sampleFixtures();
  const report = runContextualScoreMarketWalkForward(fixtures, config, 5);
  assert.equal(report.scope, 'match_conditioned');
  assert.equal(report.fixtureCount, fixtures.length);
  assert.ok(report.predictions.some((p) => p.eventId === 'target-fixture' && p.marketKey === 'home'));
  assert.ok(report.predictions.every((p) => p.homeRoleSamples >= 5 && p.awayRoleSamples >= 5 ||
    p.marketKey.startsWith('home_team_') || p.marketKey.startsWith('away_team_') ||
    p.marketKey === 'home_clean_sheet' || p.marketKey === 'away_clean_sheet' ||
    p.marketKey === 'home_win_to_nil' || p.marketKey === 'away_win_to_nil'));
  const targetHome = report.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'home');
  assert.ok(targetHome);
  assert.equal(targetHome?.homeRoleSamples, 20);
  assert.equal(targetHome?.awayRoleSamples, 20);
  assert.equal(targetHome?.baselineProbability, 0);
  assert.equal(targetHome?.actual, true);
});

test('team-specific markets require only the matching target-team role history', () => {
  const fixtures = sampleFixtures();
  const report = runContextualScoreMarketWalkForward(fixtures, config, 5);
  const homeGoal = report.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'home_team_over_0_5');
  assert.ok(homeGoal);
  assert.equal(homeGoal?.homeRoleSamples, 20);
  assert.equal(homeGoal?.awayRoleSamples, 0);
  const awayGoal = report.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'away_team_over_0_5');
  assert.ok(awayGoal);
  assert.equal(awayGoal?.homeRoleSamples, 0);
  assert.equal(awayGoal?.awayRoleSamples, 20);
  assert.equal(awayGoal?.actual, false);
});

test('does not count a prior head-to-head fixture twice in role history', () => {
  const fixtures = sampleFixtures();
  fixtures.splice(fixtures.length - 1, 0, row('prior-head-to-head', 60, 'target-home', 'target-away', 2, 0));
  const report = runContextualScoreMarketWalkForward(fixtures, config, 5);
  const pick = report.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'home');
  assert.ok(pick);
  assert.equal(pick?.homeRoleSamples, 21);
  assert.equal(pick?.awayRoleSamples, 21);
  assert.equal(new Set(report.predictions.map((p) => p.eventId + ':' + p.marketKey)).size, report.predictions.length);
});

test('deduplicates fixture event IDs and emits at most one selected market per target', () => {
  const fixtures = sampleFixtures();
  const report = runContextualScoreMarketWalkForward([...fixtures, fixtures[0]], config, 5);
  assert.equal(report.fixtureCount, fixtures.length);
  const selectedIds = report.selectedPicks.map((p) => p.eventId);
  assert.equal(new Set(selectedIds).size, selectedIds.length);
});


test('changing the target match final score cannot change its pre-match probabilities', () => {
  const fixtures = sampleFixtures();
  const before = runContextualScoreMarketWalkForward(fixtures, config, 5);
  const targetBefore = before.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'home');
  assert.ok(targetBefore);

  const changedTarget = fixtures.map((fixture) => fixture.eventId === 'target-fixture'
    ? { ...fixture, homeGoals: 0, awayGoals: 4 }
    : fixture);
  const after = runContextualScoreMarketWalkForward(changedTarget, config, 5);
  const targetAfter = after.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'home');
  assert.ok(targetAfter);
  assert.equal(targetAfter?.probability, targetBefore?.probability);
  assert.equal(targetAfter?.baselineProbability, targetBefore?.baselineProbability);
  assert.equal(targetAfter?.conservativeEdge, targetBefore?.conservativeEdge);
  assert.notEqual(targetAfter?.actual, targetBefore?.actual);
});

test('later fixtures cannot change an earlier target prediction', () => {
  const fixtures = sampleFixtures();
  const before = runContextualScoreMarketWalkForward(fixtures, config, 5);
  const targetBefore = before.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'home');
  const later = row('future-fixture', 200, 'target-home', 'target-away', 0, 4);
  const after = runContextualScoreMarketWalkForward([...fixtures, later], config, 5);
  const targetAfter = after.predictions.find((p) => p.eventId === 'target-fixture' && p.marketKey === 'home');
  assert.deepEqual(targetAfter, targetBefore);
});
