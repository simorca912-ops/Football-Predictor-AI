import assert from 'node:assert/strict';
import test from 'node:test';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';
import { selectDixonColesTrainingSamples } from '../src/shared/dixonColes.ts';

function record(overrides: Partial<BacktestPredictionRecord> = {}): BacktestPredictionRecord {
  return {
    id: 'match-1',
    recordOrigin: 'pre_kickoff_saved',
    leagueSlug: 'eng.1',
    leagueNameAr: 'الدوري الإنجليزي',
    leagueNameEn: 'English Premier League',
    eventId: 'event-1',
    matchDate: '2026-12-10T10:00:00.000Z',
    predictedAt: '2026-12-10T09:00:00.000Z',
    homeTeamId: 'home',
    homeTeamNameAr: 'Home',
    homeTeamNameEn: 'Home',
    homeLogo: null,
    awayTeamId: 'away',
    awayTeamNameAr: 'Away',
    awayTeamNameEn: 'Away',
    awayLogo: null,
    baselinePoisson: { lambdaHome: 1.4, lambdaAway: 1.1 } as BacktestPredictionRecord['baselinePoisson'],
    adjustedPoisson: { lambdaHome: 1.5, lambdaAway: 1.0 } as BacktestPredictionRecord['adjustedPoisson'],
    hasAbsenceAdjustment: false,
    attackUnreplacedFactor: 0.5,
    defenseUnreplacedFactor: 0.35,
    absenceSummaryNote: '',
    status: 'completed',
    actualResult: {
      homeGoals: 1, awayGoals: 0, totalGoals: 1, outcome: '1',
      btts: false, fetchedAt: '2026-12-10T12:00:00.000Z', source: 'test',
    },
    evaluation: null,
    ...overrides,
  };
}

const targetKickoff = Date.parse('2026-12-10T20:00:00.000Z');

test('Dixon-Coles selector accepts only same-league genuine pre-kickoff completed records', () => {
  const selected = selectDixonColesTrainingSamples([
    record(),
    record({ id: 'wrong-league', leagueSlug: 'ita.1' }),
    record({ id: 'walk-forward', recordOrigin: 'historical_walk_forward' }),
    record({ id: 'pending', status: 'pending' }),
    record({ id: 'no-result', actualResult: null }),
  ], 'eng.1', targetKickoff);

  assert.deepEqual(selected, [{
    lambdaHome: 1.5, lambdaAway: 1.0, homeGoals: 1, awayGoals: 0,
  }]);
});

test('Dixon-Coles selector rejects predictions made at or after their own kickoff', () => {
  const selected = selectDixonColesTrainingSamples([
    record({ predictedAt: '2026-12-10T10:00:00.000Z' }),
    record({ id: 'late', predictedAt: '2026-12-10T10:01:00.000Z' }),
    record({ id: 'invalid-time', predictedAt: 'not-a-date' }),
  ], 'eng.1', targetKickoff);

  assert.equal(selected.length, 0);
});

test('Dixon-Coles selector rejects results fetched after target kickoff or with invalid fetch timestamps', () => {
  const selected = selectDixonColesTrainingSamples([
    record({ id: 'late-result', actualResult: { ...record().actualResult!, fetchedAt: '2026-12-10T20:01:00.000Z' } }),
    record({ id: 'invalid-result-time', actualResult: { ...record().actualResult!, fetchedAt: 'not-a-date' } }),
  ], 'eng.1', targetKickoff);

  assert.equal(selected.length, 0);
});

test('Dixon-Coles selector enforces the six-hour completion buffer before target kickoff', () => {
  const recentFixture = record({
    matchDate: '2026-12-10T15:00:00.000Z',
    predictedAt: '2026-12-10T14:00:00.000Z',
  });
  const selected = selectDixonColesTrainingSamples([recentFixture], 'eng.1', targetKickoff);

  assert.equal(selected.length, 0);
});

test('Dixon-Coles selector fails closed for an invalid target kickoff', () => {
  assert.deepEqual(selectDixonColesTrainingSamples([record()], 'eng.1', Number.NaN), []);
});
