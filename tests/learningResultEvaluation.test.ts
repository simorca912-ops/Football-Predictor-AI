import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateLearningPrediction,
  isValidLearningResult,
  marketsFromPoisson,
  mergeLearningResult,
  type LearningMarketProbabilities,
  type LearningResultRecord,
} from '../server/learningResultEvaluation.ts';
import type { PoissonPrediction } from '../src/shared/types.ts';

const markets: LearningMarketProbabilities = {
  homeWin: 45,
  draw: 28,
  awayWin: 27,
  over25: 49,
  under25: 51,
  bttsYes: 51,
  bttsNo: 49,
};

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

function result(
  status: LearningResultRecord['status'],
  checkedAt: string,
  homeScore: number | null = null,
  awayScore: number | null = null
): LearningResultRecord {
  const completed = status === 'completed';
  return {
    schemaVersion: 1,
    id: 'league-a::event-123',
    leagueSlug: 'league-a',
    eventId: '123',
    kickoffAt: '2026-12-10T15:00:00.000Z',
    homeTeamId: '10',
    awayTeamId: '20',
    status,
    statusText: completed ? 'Final' : 'In progress',
    homeScore,
    awayScore,
    checkedAt,
    source: 'ESPN exact fixture summary',
    completedAt: completed ? checkedAt : null,
    evaluation: completed ? {
      baseline: evaluateLearningPrediction(markets, homeScore as number, awayScore as number),
      rawAdjusted: evaluateLearningPrediction(markets, homeScore as number, awayScore as number),
    } : null,
  };
}

test('evaluates all seven markets against exact full-time score outcomes', () => {
  const evaluation = evaluateLearningPrediction(markets, 2, 1);
  assert.equal(evaluation.actual1X2, 'homeWin');
  assert.equal(evaluation.predicted1X2, 'homeWin');
  assert.equal(evaluation.hit1X2, true);
  assert.equal(evaluation.markets.over25.outcome, true);
  assert.equal(evaluation.markets.under25.outcome, false);
  assert.equal(evaluation.markets.bttsYes.outcome, true);
  assert.equal(evaluation.markets.bttsNo.outcome, false);
  assert.ok(evaluation.brier1X2 >= 0 && evaluation.brier1X2 <= 2);
  assert.ok(Number.isFinite(evaluation.logLoss1X2));
});

test('Poisson baseline market extraction matches captured fields and uses unified Under 2.5 when available', () => {
  const extracted = marketsFromPoisson({
    ...poisson,
    unifiedMarkets: {
      maxGoalsGrid: 8,
      rawMatrixMassPct: 99,
      truncationResidualPct: 1,
      homeWinProb: 50,
      drawProb: 25,
      awayWinProb: 25,
      over15Prob: 75,
      under15Prob: 25,
      over25Prob: 55,
      under25Prob: 45,
      over35Prob: 30,
      under35Prob: 70,
      bttsYesProb: 60,
      bttsNoProb: 40,
      homeScore1PlusProb: 80,
      awayScore1PlusProb: 70,
      homeOver15Prob: 50,
      homeUnder15Prob: 50,
      awayOver15Prob: 40,
      awayUnder15Prob: 60,
      top5CorrectScoresSumPct: 45,
    },
  });
  assert.deepEqual(extracted, {
    homeWin: 45, draw: 28, awayWin: 27,
    over25: 49, under25: 45, bttsYes: 51, bttsNo: 49,
  });
});

test('rejects malformed or non-final result records', () => {
  assert.equal(isValidLearningResult(result('completed', '2026-12-10T17:00:00.000Z', 1, 0)), true);
  assert.equal(isValidLearningResult(result('in_progress', '2026-12-10T16:00:00.000Z', 1, 0)), true);
  assert.equal(isValidLearningResult({ ...result('completed', '2026-12-10T17:00:00.000Z', 1, 0), evaluation: null }), false);
  assert.equal(isValidLearningResult({ ...result('completed', 'invalid', 1, 0) }), false);
});

test('verified final result is immutable against later partial status updates', () => {
  const completed = result('completed', '2026-12-10T17:00:00.000Z', 2, 1);
  const partial = result('in_progress', '2026-12-10T18:00:00.000Z', 2, 1);
  const merged = mergeLearningResult([completed], partial);
  assert.equal(merged.changed, false);
  assert.equal(merged.records[0].status, 'completed');
  assert.equal(merged.records[0].homeScore, 2);
});

test('newer non-final status may replace older non-final status', () => {
  const old = result('unknown', '2026-12-10T16:00:00.000Z');
  const next = result('in_progress', '2026-12-10T16:10:00.000Z', 0, 0);
  const merged = mergeLearningResult([old], next);
  assert.equal(merged.changed, true);
  assert.equal(merged.records[0].status, 'in_progress');
});

test('rejects invalid final scores rather than fabricating an evaluation', () => {
  assert.throws(() => evaluateLearningPrediction(markets, -1, 0));
  assert.throws(() => evaluateLearningPrediction(markets, 1.5, 0));
});
