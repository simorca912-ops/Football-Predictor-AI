import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHistoricalPredictionResponse } from '../src/shared/historicalPrediction.ts';
import type {
  BacktestPredictionRecord,
  PoissonPrediction,
  TeamDetailedAnalysis,
} from '../src/shared/types.ts';

const poisson = {
  lambdaHome: 1.42,
  lambdaAway: 0.91,
  homeWinProb: 48.2,
  drawProb: 27.1,
  awayWinProb: 24.7,
  over15Prob: 67.4,
  over25Prob: 42.8,
  under35Prob: 78.1,
  bttsYesProb: 46.3,
  bttsNoProb: 53.7,
  topCorrectScores: [{ homeGoals: 1, awayGoals: 0, probability: 13.2 }],
  leagueAvgHomeGoals: 1.48,
  leagueAvgAwayGoals: 1.18,
  usedLeagueBaselineFallback: false,
} as PoissonPrediction;

function makeRecord(actualResult: BacktestPredictionRecord['actualResult']): BacktestPredictionRecord {
  const team = (id: string, name: string) => ({
    team: { id, nameEn: name, nameAr: name, shortName: name, abbreviation: name.slice(0, 3), logo: null, color: null },
    last5Matches: [{ id: 'prior-1', date: '2026-11-30', isHome: true, opponentId: 'opponent', opponentNameEn: 'Opponent', opponentNameAr: 'Opponent', opponentLogo: null, opponentRank: 4, opponentPPG: 1.6, goalsFor: 2, goalsAgainst: 0, result: 'W', xG: null, xGA: null, shots: null, shotsOnTarget: null, possession: null, redCards: null }],
    last5Overall: { played: 1, wins: 1, draws: 0, losses: 0, goalsFor: 2, goalsAgainst: 0, avgGoalsFor: 2, avgGoalsAgainst: 0, cleanSheets: 1 },
    last5Home: { played: 1, wins: 1, draws: 0, losses: 0, goalsFor: 2, goalsAgainst: 0, avgGoalsFor: 2, avgGoalsAgainst: 0, cleanSheets: 1 },
    last5Away: { played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, avgGoalsFor: null, avgGoalsAgainst: null, cleanSheets: 0 },
    seasonHome: { played: 4, wins: 3, draws: 1, losses: 0, goalsFor: 8, goalsAgainst: 2, avgGoalsFor: 2, avgGoalsAgainst: 0.5, cleanSheets: 2 },
    seasonAway: { played: 3, wins: 1, draws: 1, losses: 1, goalsFor: 4, goalsAgainst: 4, avgGoalsFor: 1.33, avgGoalsAgainst: 1.33, cleanSheets: 1 },
    seasonOverall: { played: 7, wins: 4, draws: 2, losses: 1, goalsFor: 12, goalsAgainst: 6, avgGoalsFor: 1.71, avgGoalsAgainst: 0.86, cleanSheets: 3 },
  }) as unknown as TeamDetailedAnalysis;
  const bestBet = {
    matchTitle: 'Home vs Away',
    leagueNameAr: 'League',
    hasClearBet: true,
    haltedByValidation: false,
    haltReason: null,
    headline: 'Best bet',
    supportTier: 'دعم إحصائي قوي',
    selectedMarketKey: 'home_win',
    selectedMarketLabel: 'Home win',
    selectedCategoryLabel: '1X2',
    modelSourceLabel: 'Poisson',
    poissonProbPct: 48.2,
    empiricalProbPct: null,
    historicalHitRatePct: null,
    historicalSampleSize: 0,
    historicalSampleNote: '',
    modelFormAlignmentPct: 50,
    compositeScore: 50,
    keyPlayerSensitivityPct: 0,
    analysisBasisNote: 'Pre-match only',
    reasons: ['Pre-match form'],
    whyOtherMarketsLower: [],
    risks: [],
    noBetReasons: [],
    unavailableMarketsNote: [],
    alternatives: [],
    allAnalyzedMarkets: [],
    halfTimeModelInfo: { available: false, lambdaHome1H: null, lambdaAway1H: null, lambdaHome2H: null, lambdaAway2H: null, note: 'Unavailable' },
    generatedAt: '2026-12-01T10:00:00.000Z',
  };
  return {
    id: 'historical-1',
    recordOrigin: 'historical_walk_forward',
    leagueSlug: 'test-league',
    leagueNameAr: 'League',
    leagueNameEn: 'League',
    eventId: 'target-1',
    matchDate: '2026-12-01T12:00:00.000Z',
    predictedAt: '2026-12-01T06:00:00.000Z',
    homeTeamId: '1',
    homeTeamNameAr: 'Home',
    homeTeamNameEn: 'Home',
    homeLogo: null,
    awayTeamId: '2',
    awayTeamNameAr: 'Away',
    awayTeamNameEn: 'Away',
    awayLogo: null,
    baselinePoisson: poisson,
    adjustedPoisson: poisson,
    hasAbsenceAdjustment: false,
    attackUnreplacedFactor: 1,
    defenseUnreplacedFactor: 1,
    absenceSummaryNote: 'Historical',
    status: actualResult ? 'completed' : 'pending',
    actualResult,
    evaluation: null,
    historicalSnapshot: {
      league: { slug: 'test-league', nameAr: 'League', nameEn: 'League', countryAr: 'Country' },
      home: team('1', 'Home'),
      away: team('2', 'Away'),
      bestBet: bestBet as never,
      dataQualityScore: 68,
    },
  } as BacktestPredictionRecord;
}

test('builds the standard full prediction response from a historical snapshot', () => {
  const record = makeRecord(null);
  const response = buildHistoricalPredictionResponse(record);
  assert.ok(response);
  assert.equal(response.home.seasonOverall?.played, 7);
  assert.equal(response.away.seasonHome?.goalsFor, 8);
  assert.deepEqual(response.poisson, record.adjustedPoisson);
  assert.equal(response.analysisAudit?.fixtureLabelAr, 'تحليل تاريخي، ماشي توقع حي');
  assert.equal(response.bestBet.hasClearBet, false);
  assert.equal(response.probabilityValidation.haltBestBet, true);
  assert.equal(response.dataQuality.cappedByMissingInjuryOrLineup, true);
});

test('changing the target final score cannot change the historical prediction', () => {
  const before = makeRecord(null);
  const afterLowScore = makeRecord({
    homeGoals: 0, awayGoals: 0, totalGoals: 0, outcome: 'X', btts: false,
    fetchedAt: '2026-12-01T15:00:00.000Z', source: 'ESPN',
  });
  const afterHighScore = makeRecord({
    homeGoals: 7, awayGoals: 5, totalGoals: 12, outcome: '1', btts: true,
    fetchedAt: '2026-12-01T15:00:00.000Z', source: 'ESPN',
  });
  const beforeCopy = structuredClone(before);

  const forecastBefore = buildHistoricalPredictionResponse(before);
  const forecastLow = buildHistoricalPredictionResponse(afterLowScore);
  const forecastHigh = buildHistoricalPredictionResponse(afterHighScore);

  assert.ok(forecastBefore && forecastLow && forecastHigh);

  // Compare the entire standard response, not only Poisson percentages.
  // This catches target-result leakage into team snapshots, markets, confidence,
  // warnings, or the UI-facing audit metadata.
  assert.deepEqual(forecastLow, forecastBefore);
  assert.deepEqual(forecastHigh, forecastBefore);
  assert.ok(Array.isArray(forecastBefore.poisson.topCorrectScores));
  // unifiedMarkets is optional on PoissonPrediction and is absent from this
  // intentionally minimal fixture. The full-object equality above still
  // verifies that its value, when present, cannot vary with the target result.
  assert.deepEqual(forecastBefore.poisson, before.adjustedPoisson);
  assert.ok(forecastBefore.bestBet);
  assert.ok(forecastBefore.probabilityValidation);
  assert.ok(forecastBefore.dataQuality);
  assert.ok(forecastBefore.warnings);
  assert.ok(forecastBefore.analysisAudit);
  assert.deepEqual(before, beforeCopy);
  assert.equal(before.actualResult, null);
  assert.equal(afterLowScore.actualResult?.homeGoals, 0);
  assert.equal(afterHighScore.actualResult?.homeGoals, 7);
});

test('refuses to build a full analysis when the pre-kickoff snapshot is missing', () => {
  const record = { ...makeRecord(null), historicalSnapshot: null };
  assert.equal(buildHistoricalPredictionResponse(record), null);
});
