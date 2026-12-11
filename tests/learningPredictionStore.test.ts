import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoissonPrediction } from '../src/shared/types.ts';
import {
  isValidLearningPrediction,
  mergeLearningPrediction,
  type LearningPredictionRecord,
} from '../server/learningPredictionStore.ts';

const poisson: PoissonPrediction = {
  lambdaHome: 1.4,
  lambdaAway: 1.1,
  homeWinProb: 45,
  drawProb: 28,
  awayWinProb: 27,
  over15Prob: 72,
  over25Prob: 49,
  under35Prob: 81,
  bttsYesProb: 51,
  bttsNoProb: 49,
  topCorrectScores: [],
  leagueAvgHomeGoals: 1.45,
  leagueAvgAwayGoals: 1.2,
  usedLeagueBaselineFallback: false,
};

function record(predictedAt: string): LearningPredictionRecord {
  return {
    schemaVersion: 1,
    id: 'league-a::event-123',
    leagueSlug: 'league-a',
    eventId: 'event-123',
    kickoffAt: '2099-01-01T15:00:00.000Z',
    predictedAt,
    homeTeamId: '10',
    homeTeamName: 'Home',
    awayTeamId: '20',
    awayTeamName: 'Away',
    source: 'poisson_raw_pre_learning',
    status: 'pending',
    actualResult: null,
    baselinePoisson: poisson,
    rawAdjustedPoisson: poisson,
    markets: {
      homeWin: 45,
      draw: 28,
      awayWin: 27,
      over25: 49,
      under25: 51,
      bttsYes: 51,
      bttsNo: 49,
    },
  };
}

test('learning snapshot accepts finite probabilities and rejects out-of-range values', () => {
  assert.equal(isValidLearningPrediction(record('2026-12-11T10:00:00.000Z')), true);
  const invalid = record('2026-12-11T10:00:00.000Z');
  invalid.markets.over25 = 101;
  assert.equal(isValidLearningPrediction(invalid), false);
});

test('first snapshot is immutable and duplicate fixture does not overwrite it', () => {
  const first = record('2026-12-11T10:00:00.000Z');
  const later = record('2026-12-11T11:00:00.000Z');
  later.markets.over25 = 80;
  const inserted = mergeLearningPrediction([], first);
  assert.equal(inserted.saved, true);
  const duplicate = mergeLearningPrediction(inserted.records, later);
  assert.equal(duplicate.saved, false);
  assert.equal(duplicate.records[0].markets.over25, 49);
});

test('an earlier genuine pre-kickoff snapshot wins during cloud/local reconciliation', () => {
  const later = record('2026-12-11T11:00:00.000Z');
  const earlier = record('2026-12-11T10:00:00.000Z');
  const merged = mergeLearningPrediction([later], earlier);
  assert.equal(merged.saved, true);
  assert.equal(merged.records[0].predictedAt, earlier.predictedAt);
});

test('learning probabilities use the app percentage scale from 0 to 100', () => {
  const valid = record('2098-12-31T10:00:00.000Z');
  valid.kickoffAt = '2099-01-01T15:00:00.000Z';
  assert.equal(isValidLearningPrediction(valid), true);
  valid.markets.over25 = 100.01;
  assert.equal(isValidLearningPrediction(valid), false);
});

test('prediction timestamp must be strictly before kickoff', () => {
  const invalid = record('2099-01-01T15:00:00.000Z');
  invalid.kickoffAt = invalid.predictedAt;
  assert.equal(isValidLearningPrediction(invalid), false);
});
