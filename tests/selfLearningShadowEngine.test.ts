import assert from 'node:assert/strict';
import test from 'node:test';
import type { PoissonPrediction } from '../src/shared/types.ts';
import {
  buildSelfLearningShadowPrediction,
  selectCompletedShadowPredictions,
  marketsFromLambdas,
  computeExpectedCalibrationError,
  SELF_LEARNING_SHADOW_VERSION,
  type ShadowHistory,
} from '../server/selfLearningShadowEngine.ts';
import {
  evaluateLearningPrediction,
  type LearningResultRecord,
} from '../server/learningResultEvaluation.ts';
import type { LearningPredictionRecord } from '../server/learningPredictionStore.ts';

const kickoff = '2026-12-20T15:00:00.000Z';
const predictedAt = '2026-12-20T12:00:00.000Z';

function poisson(lambdaHome = 1.2, lambdaAway = 1.0): PoissonPrediction {
  const markets = marketsFromLambdas(lambdaHome, lambdaAway);
  return {
    lambdaHome, lambdaAway,
    homeWinProb: markets.homeWin, drawProb: markets.draw, awayWinProb: markets.awayWin,
    over15Prob: 65, over25Prob: markets.over25, under35Prob: 80,
    bttsYesProb: markets.bttsYes, bttsNoProb: markets.bttsNo,
    topCorrectScores: [], leagueAvgHomeGoals: 1.4, leagueAvgAwayGoals: 1.1,
    usedLeagueBaselineFallback: false,
  };
}

function historyItem(
  id: string,
  matchKickoff: string,
  matchPredictedAt: string,
  completedAt: string,
  homeScore: number,
  awayScore: number,
  withShadow = false,
): { prediction: LearningPredictionRecord; result: LearningResultRecord } {
  const b = poisson(1.0, 1.0);
  const markets = {
    homeWin: b.homeWinProb, draw: b.drawProb, awayWin: b.awayWinProb,
    over25: b.over25Prob, under25: 100 - b.over25Prob,
    bttsYes: b.bttsYesProb, bttsNo: 100 - b.bttsYesProb,
  };
  const prediction: LearningPredictionRecord = {
    schemaVersion: 1, id, leagueSlug: 'test-league', eventId: id,
    kickoffAt: matchKickoff, predictedAt: matchPredictedAt,
    homeTeamId: '1', homeTeamName: 'Home', awayTeamId: '2', awayTeamName: 'Away',
    source: 'poisson_raw_pre_learning', status: 'pending', actualResult: null,
    baselinePoisson: b, rawAdjustedPoisson: b, markets,
    ...(withShadow ? {
      researchShadow: {
        schemaVersion: 1 as const, version: SELF_LEARNING_SHADOW_VERSION,
        predictedAt: matchPredictedAt, kickoffAt: matchKickoff,
        lambdaB: { home: 1, away: 1 }, lambdaC: { home: 1, away: 1 },
        corrections: {
          home: { global: 0, league: 0, context: 0, effectiveN: 0 },
          away: { global: 0, league: 0, context: 0, effectiveN: 0 },
        },
        cMarkets: { ...markets }, dMarkets: { ...markets },
        dCalibrationHistory: { oneXTwo: 0, over25: 0, btts: 0 },
      },
    } : {}),
  };
  const evaluation = evaluateLearningPrediction(markets, homeScore, awayScore);
  const result: LearningResultRecord = {
    schemaVersion: 1, id, leagueSlug: 'test-league', eventId: id,
    kickoffAt: matchKickoff, homeTeamId: '1', awayTeamId: '2',
    status: 'completed', statusText: 'Final', homeScore, awayScore,
    checkedAt: completedAt, source: 'ESPN exact fixture summary',
    completedAt, evaluation: { baseline: evaluation, rawAdjusted: evaluation },
  };
  return { prediction, result };
}

test('warm-up keeps C and D equal to the B-derived Poisson markets', () => {
  const b = poisson();
  const shadow = buildSelfLearningShadowPrediction({
    leagueSlug: 'test-league', kickoffAt: kickoff, predictedAt,
    rawAdjustedPoisson: b, history: { predictions: [], results: [] },
  });
  assert.deepEqual(shadow.lambdaC, shadow.lambdaB);
  for (const key of Object.keys(shadow.cMarkets) as Array<keyof typeof shadow.cMarkets>) {
    assert.ok(Math.abs(shadow.dMarkets[key] - shadow.cMarkets[key]) < 1e-10, key);
  }
  assert.equal(shadow.version, SELF_LEARNING_SHADOW_VERSION);
});

test('completed earlier match residuals can adjust only future expected goals', () => {
  const item = historyItem('prior', '2026-12-18T12:00:00.000Z',
    '2026-12-18T09:00:00.000Z', '2026-12-18T14:00:00.000Z', 3, 0);
  const history: ShadowHistory = {
    predictions: [item.prediction], results: [item.result],
  };
  const shadow = buildSelfLearningShadowPrediction({
    leagueSlug: 'test-league', kickoffAt: kickoff, predictedAt,
    rawAdjustedPoisson: poisson(), history,
  });
  assert.ok(shadow.lambdaC.home > shadow.lambdaB.home);
  assert.ok(shadow.lambdaC.away < shadow.lambdaB.away);
});

test('same-kickoff and later-completed results are excluded from training', () => {
  const item = historyItem('same-time', kickoff, '2026-12-20T13:00:00.000Z',
    '2026-12-20T17:00:00.000Z', 5, 0);
  const shadow = buildSelfLearningShadowPrediction({
    leagueSlug: 'test-league', kickoffAt: kickoff, predictedAt,
    rawAdjustedPoisson: poisson(), history: {
      predictions: [item.prediction], results: [item.result],
    },
  });
  assert.deepEqual(shadow.lambdaC, shadow.lambdaB);
  assert.deepEqual(shadow.dCalibrationHistory, { oneXTwo: 0, over25: 0, btts: 0 });
});

test('D preserves the 1X2 probability simplex and all markets stay bounded', () => {
  const predictions: LearningPredictionRecord[] = [];
  const results: LearningResultRecord[] = [];
  for (let i = 0; i < 160; i++) {
    const day = String(1 + (i % 15)).padStart(2, '0');
    const date = '2026-11-' + day + 'T12:00:00.000Z';
    const predicted = '2026-11-' + day + 'T09:00:00.000Z';
    const completed = '2026-11-' + day + 'T15:00:00.000Z';
    const item = historyItem('past-' + i, date, predicted, completed,
      i % 3 === 0 ? 0 : 2, i % 3 === 0 ? 1 : 0, true);
    predictions.push(item.prediction);
    results.push(item.result);
  }
  const shadow = buildSelfLearningShadowPrediction({
    leagueSlug: 'test-league', kickoffAt: kickoff, predictedAt,
    rawAdjustedPoisson: poisson(), history: { predictions, results },
  });
  const oneXTwo = shadow.dMarkets.homeWin + shadow.dMarkets.draw + shadow.dMarkets.awayWin;
  assert.ok(Math.abs(oneXTwo - 100) < 1e-8);
  for (const value of Object.values(shadow.dMarkets)) assert.ok(value >= 0 && value <= 100);
  assert.equal(shadow.dCalibrationHistory.oneXTwo, 160);
  assert.equal(shadow.dCalibrationHistory.over25, 160);
  assert.equal(shadow.dCalibrationHistory.btts, 160);
});


test('ECE is zero for perfectly calibrated probability bins and null for no samples', () => {
  assert.equal(computeExpectedCalibrationError([
    { probabilityPct: 50, outcome: false },
    { probabilityPct: 50, outcome: false },
    { probabilityPct: 50, outcome: true },
    { probabilityPct: 50, outcome: true },
  ]), 0);
  assert.equal(computeExpectedCalibrationError([]), null);
});


test('mismatched fixture metadata cannot enter shadow training history', () => {
  const item = historyItem('mismatch', '2026-12-18T12:00:00.000Z',
    '2026-12-18T09:00:00.000Z', '2026-12-18T14:00:00.000Z', 4, 0);
  const mismatchedResult = { ...item.result, kickoffAt: '2026-12-18T13:00:00.000Z' };
  const shadow = buildSelfLearningShadowPrediction({
    leagueSlug: 'test-league', kickoffAt: kickoff, predictedAt,
    rawAdjustedPoisson: poisson(), history: {
      predictions: [item.prediction], results: [mismatchedResult],
    },
  });
  assert.deepEqual(shadow.lambdaC, shadow.lambdaB);
});

test('post-kickoff final results are counted in the shadow evaluation cohort', () => {
  const item = historyItem('finished', '2026-12-18T12:00:00.000Z',
    '2026-12-18T09:00:00.000Z', '2026-12-18T14:00:00.000Z', 2, 1, true);
  const completed = selectCompletedShadowPredictions([item.prediction], [item.result]);
  assert.equal(completed.length, 1);
  assert.equal(completed[0].result.homeScore, 2);
});

test('a result timestamp before its own kickoff is rejected from evaluation', () => {
  const item = historyItem('impossible-final', '2026-12-18T12:00:00.000Z',
    '2026-12-18T09:00:00.000Z', '2026-12-18T11:59:00.000Z', 2, 1, true);
  assert.equal(selectCompletedShadowPredictions([item.prediction], [item.result]).length, 0);
});

test('scheduled worker captures carry a distinct prospective cohort marker', () => {
  const b = poisson();
  const shadow = buildSelfLearningShadowPrediction({
    leagueSlug: 'test-league', kickoffAt: kickoff, predictedAt,
    rawAdjustedPoisson: b, captureSource: 'scheduled_worker',
    history: { predictions: [], results: [] },
  });
  assert.equal(shadow.captureSource, 'scheduled_worker');
});

test('pre-kickoff result timestamps cannot train future shadow predictions', () => {
  const item = historyItem('impossible-before-kickoff', '2026-12-18T12:00:00.000Z',
    '2026-12-18T09:00:00.000Z', '2026-12-18T11:59:00.000Z', 5, 0);
  const shadow = buildSelfLearningShadowPrediction({
    leagueSlug: 'test-league', kickoffAt: kickoff, predictedAt,
    rawAdjustedPoisson: poisson(), history: {
      predictions: [item.prediction], results: [item.result],
    },
  });
  assert.deepEqual(shadow.lambdaC, shadow.lambdaB);
  assert.deepEqual(shadow.dCalibrationHistory, { oneXTwo: 0, over25: 0, btts: 0 });
});
