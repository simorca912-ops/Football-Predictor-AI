import assert from 'node:assert/strict';
import test from 'node:test';
import {
  estimateTeamGoalMarket,
  type TeamGoalObservation,
  type TeamGoalBaseline,
} from '../src/shared/independentTeamGoalEngine.ts';

function buildFixtureData(): { observations: TeamGoalObservation[]; baseline: TeamGoalBaseline } {
  const observations: TeamGoalObservation[] = [];
  for (let i = 0; i < 100; i++) {
    const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
    observations.push({
      eventId: `home-${i}`, kickoffUtc: date, competitionId: 'league-a',
      teamId: 'home-team', side: 'home', goalsFor: i < 85 ? 2 : 0,
      goalsAgainst: 0, complete: true,
    });
    observations.push({
      eventId: `away-${i}`, kickoffUtc: date, competitionId: 'league-a',
      teamId: 'away-team', side: 'away', goalsFor: 0,
      goalsAgainst: i < 85 ? 2 : 0, complete: true,
    });
  }
  const ids = Array.from({ length: 300 }, (_, i) => `baseline-${i}`);
  return {
    observations,
    baseline: {
      probabilityByThreshold: { 1: 0.55, 2: 0.3 },
      sampleSizeByThreshold: { 1: 300, 2: 300 },
      eventIdsByThreshold: { 1: ids, 2: ids },
    },
  };
}

test('team-goal estimator combines home attack and away defensive concession history', () => {
  const { observations, baseline } = buildFixtureData();
  const result = estimateTeamGoalMarket(
    'home', 1, 'home-team', 'away-team', observations,
    '2026-12-26T20:00:00Z', 'league-a', baseline,
  );
  assert.equal(result.attackSampleSize, 100);
  assert.equal(result.defenceSampleSize, 100);
  assert.equal(result.sampleSize, 200);
  assert.ok(result.estimatedProbability > baseline.probabilityByThreshold[1]);
  assert.equal(result.eligible, true);
});

test('team-goal estimator rejects incomplete or odds-tainted observations', () => {
  const { observations, baseline } = buildFixtureData();
  const tainted = observations.map((row) => ({ ...row, complete: false, oddsUsed: true }));
  const result = estimateTeamGoalMarket(
    'home', 1, 'home-team', 'away-team', tainted,
    '2026-12-26T20:00:00Z', 'league-a', baseline,
  );
  assert.equal(result.sampleSize, 0);
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'insufficient_team_or_opponent_history');
});

test('team-goal estimator excludes future observations and other competitions', () => {
  const { observations, baseline } = buildFixtureData();
  const rows = observations.map((row) => ({
    ...row,
    kickoffUtc: '2027-01-01T12:00:00Z',
  }));
  const result = estimateTeamGoalMarket(
    'away', 2, 'away-team', 'home-team', rows,
    '2026-12-26T20:00:00Z', 'league-a', baseline,
  );
  assert.equal(result.sampleSize, 0);
  assert.equal(result.eligible, false);
});

test('team-goal estimator fails closed on overlapping baseline IDs', () => {
  const { observations, baseline } = buildFixtureData();
  const overlapBaseline: TeamGoalBaseline = {
    ...baseline,
    eventIdsByThreshold: {
      1: [...baseline.eventIdsByThreshold[1], 'home-1'],
      2: [...baseline.eventIdsByThreshold[2], 'home-1'],
    },
    sampleSizeByThreshold: { 1: 301, 2: 301 },
  };
  const result = estimateTeamGoalMarket(
    'home', 1, 'home-team', 'away-team', observations,
    '2026-12-26T20:00:00Z', 'league-a', overlapBaseline,
  );
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'overlapping_baseline_cohort');
});
