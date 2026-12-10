import assert from 'node:assert/strict';
import test from 'node:test';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';
import { selectHistoricalDixonColesTrainingSamples } from '../src/shared/dixonColes.ts';

function historicalRecord(overrides: Partial<BacktestPredictionRecord> = {}): BacktestPredictionRecord {
  return {
    id: 'historical-1',
    recordOrigin: 'historical_walk_forward',
    leagueSlug: 'eng.1',
    leagueNameAr: 'الدوري الإنجليزي',
    leagueNameEn: 'English Premier League',
    eventId: 'event-1',
    matchDate: '2026-12-10T08:00:00.000Z',
    predictedAt: '2026-12-10T07:00:00.000Z',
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
      btts: false, fetchedAt: '2026-12-20T12:00:00.000Z', source: 'historical backfill',
    },
    evaluation: null,
    ...overrides,
  };
}

const targetKickoff = Date.parse('2026-12-10T20:00:00.000Z');

test('historical selector uses fixture-time availability, not present-day backfill fetchedAt', () => {
  const selected = selectHistoricalDixonColesTrainingSamples(
    [historicalRecord()], 'eng.1', targetKickoff, 'target-event'
  );
  assert.deepEqual(selected, [{
    lambdaHome: 1.5, lambdaAway: 1.0, homeGoals: 1, awayGoals: 0,
  }]);
});

test('historical selector excludes fixtures inside the six-hour availability buffer', () => {
  const selected = selectHistoricalDixonColesTrainingSamples([
    historicalRecord({
      matchDate: '2026-12-10T15:00:00.000Z',
      predictedAt: '2026-12-10T14:00:00.000Z',
    }),
  ], 'eng.1', targetKickoff);
  assert.equal(selected.length, 0);
});

test('historical selector excludes target, wrong league, live-origin, and invalid pre-kickoff snapshots', () => {
  const selected = selectHistoricalDixonColesTrainingSamples([
    historicalRecord({ eventId: 'target-event' }),
    historicalRecord({ id: 'wrong-league', leagueSlug: 'ita.1' }),
    historicalRecord({ id: 'live-record', recordOrigin: 'pre_kickoff_saved' }),
    historicalRecord({ id: 'late-prediction', predictedAt: '2026-12-10T08:00:00.000Z' }),
    historicalRecord({ id: 'bad-time', matchDate: 'not-a-date' }),
    historicalRecord({ id: 'no-result', actualResult: null }),
  ], 'eng.1', targetKickoff, 'target-event');
  assert.equal(selected.length, 0);
});

test('historical selector fails closed for invalid target kickoff', () => {
  assert.deepEqual(
    selectHistoricalDixonColesTrainingSamples([historicalRecord()], 'eng.1', Number.NaN),
    []
  );
});
