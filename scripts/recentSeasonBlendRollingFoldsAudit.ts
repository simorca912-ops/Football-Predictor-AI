import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction, computeTeamStrengths } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATES = [0.25, 0.30, 0.35, 0.40, 0.45, 0.50];
const CURRENT_WEIGHT = 0.40;
const FOLDS = [0.50, 0.55, 0.60, 0.65];
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[BLEND_FOLDS_DATA]', JSON.stringify({ league, evaluatedFixtures: result.evaluatedFixtures, addedCount: result.addedCount }));
  } catch (error) {
    failures.push({ league, error: error instanceof Error ? error.message : String(error) });
  }
}
const sourceRecords = getBacktestReport({ origin: 'historical_walk_forward' }).records
  .filter((record) =>
    record.recordOrigin === 'historical_walk_forward' &&
    record.status === 'completed' &&
    record.actualResult !== null &&
    record.historicalSnapshot !== null &&
    record.historicalSnapshot !== undefined &&
    record.strengthSnapshot !== null &&
    record.strengthSnapshot !== undefined &&
    !record.hasAbsenceAdjustment &&
    Number.isFinite(Date.parse(record.matchDate)) &&
    Number.isFinite(Date.parse(record.predictedAt)) &&
    Date.parse(record.predictedAt) < Date.parse(record.matchDate)
  )
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate));
const records = [...new Map(sourceRecords.map((record) => [record.eventId, record])).values()];

type Prediction = { home: number; draw: number; away: number };
type Row = { record: BacktestPredictionRecord; predictions: Map<number, Prediction> };
function predict(record: BacktestPredictionRecord, weight: number): Prediction {
  const snap = record.historicalSnapshot!;
  const s = record.strengthSnapshot!;
  const hm = snap.home.last5Matches;
  const am = snap.away.last5Matches;
  const home = computeTeamStrengths({
    last5Matches: hm, venueMatchesLast5: hm.filter((m) => m.isHome),
    seasonVenueSplit: snap.home.seasonHome, seasonOverallSplit: snap.home.seasonOverall,
    leagueAvgScoredForVenue: s.leagueAvgHomeGoals, leagueAvgConcededForVenue: s.leagueAvgAwayGoals,
    congestionPenaltyFactor: 1, venue: 'home', recentOverallBlendWeight: weight,
  });
  const away = computeTeamStrengths({
    last5Matches: am, venueMatchesLast5: am.filter((m) => !m.isHome),
    seasonVenueSplit: snap.away.seasonAway, seasonOverallSplit: snap.away.seasonOverall,
    leagueAvgScoredForVenue: s.leagueAvgAwayGoals, leagueAvgConcededForVenue: s.leagueAvgHomeGoals,
    congestionPenaltyFactor: 1, venue: 'away', recentOverallBlendWeight: weight,
  });
  const p = calculateShrunkPoissonPrediction({
    homeAttackStrength: home.rawAttackStrength, homeDefenseStrength: home.rawDefenseStrength,
    awayAttackStrength: away.rawAttackStrength, awayDefenseStrength: away.rawDefenseStrength,
    homeSampleMatches: s.homeSampleMatches, awaySampleMatches: s.awaySampleMatches,
    homeRank: s.homeRank, awayRank: s.awayRank, leagueSize: s.leagueSize,
    leagueAvgHomeGoals: s.leagueAvgHomeGoals, leagueAvgAwayGoals: s.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: s.usedLeagueBaselineFallback, priorMatches: 12,
  }).poisson;
  return { home: p.homeWinProb, draw: p.drawProb, away: p.awayWinProb };
}
function outcomeIndex(record: BacktestPredictionRecord) {
  return record.actualResult!.outcome === '1' ? 0 : record.actualResult!.outcome === 'X' ? 1 : 2;
}
function brier(record: BacktestPredictionRecord, p: Prediction) {
  const probs = [p.home / 100, p.draw / 100, p.away / 100];
  const actual = outcomeIndex(record);
  return probs.reduce((sum, value, index) => sum + (value - (index === actual ? 1 : 0)) ** 2, 0);
}
function logLoss(record: BacktestPredictionRecord, p: Prediction) {
  return -Math.log(Math.max(1e-6, [p.home, p.draw, p.away][outcomeIndex(record)] / 100));
}
function isoWeek(value: string) {
  const d0 = new Date(value);
  const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function bootstrap(test: Row[], selectedWeight: number, key: 'brier' | 'logLoss') {
  const clusters = [...new Set(test.map((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}`))].sort();
  if (test.length < 60 || clusters.length < 20) return { sampleCount: test.length, leagueWeekClusters: clusters.length, assessment: 'Insufficient independent clusters' };
  const grouped = new Map(clusters.map((cluster) => [cluster,
    test.filter((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}` === cluster)]));
  const difference = (row: Row) => key === 'brier'
    ? brier(row.record, row.predictions.get(CURRENT_WEIGHT)!) - brier(row.record, row.predictions.get(selectedWeight)!)
    : logLoss(row.record, row.predictions.get(CURRENT_WEIGHT)!) - logLoss(row.record, row.predictions.get(selectedWeight)!);
  const values = test.map(difference);
  let seed = key === 'brier' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const sample: Row[] = [];
    for (let j = 0; j < clusters.length; j++) sample.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    const diffs = sample.map(difference);
    draws.push(diffs.reduce((sum, value) => sum + value, 0) / diffs.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: test.length,
    leagueWeekClusters: clusters.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsSelectedWeight: true,
  };
}
const rows: Row[] = [];
let parityMismatches = 0;
for (const record of records) {
  const predictions = new Map<number, Prediction>();
  for (const weight of CANDIDATES) predictions.set(weight, predict(record, weight));
  const base = predictions.get(CURRENT_WEIGHT)!;
  const saved = record.adjustedPoisson;
  const parity = Math.max(Math.abs(base.home - saved.homeWinProb), Math.abs(base.draw - saved.drawProb), Math.abs(base.away - saved.awayWinProb));
  if (parity > 0.15) { parityMismatches++; continue; }
  rows.push({ record, predictions });
}
const foldResults = FOLDS.map((fraction) => {
  const split = Math.floor(rows.length * fraction);
  const training = rows.slice(0, split);
  const test = rows.slice(split);
  const ranking = CANDIDATES.map((weight) => ({
    weight,
    brier: training.reduce((sum, row) => sum + brier(row.record, row.predictions.get(weight)!), 0) / training.length,
  })).sort((a, b) => a.brier - b.brier);
  const selectedWeight = ranking[0]?.weight ?? CURRENT_WEIGHT;
  const mean = (weight: number, metric: 'brier' | 'logLoss') =>
    test.reduce((sum, row) => sum + (metric === 'brier'
      ? brier(row.record, row.predictions.get(weight)!)
      : logLoss(row.record, row.predictions.get(weight)!)), 0) / test.length;
  return {
    trainingFraction: fraction,
    trainingCount: training.length,
    holdoutCount: test.length,
    selectedWeight,
    trainingRanking: ranking,
    holdout: {
      currentBrier: Number(mean(CURRENT_WEIGHT, 'brier').toFixed(6)),
      selectedBrier: Number(mean(selectedWeight, 'brier').toFixed(6)),
      brierImprovement: Number((mean(CURRENT_WEIGHT, 'brier') - mean(selectedWeight, 'brier')).toFixed(6)),
      currentLogLoss: Number(mean(CURRENT_WEIGHT, 'logLoss').toFixed(6)),
      selectedLogLoss: Number(mean(selectedWeight, 'logLoss').toFixed(6)),
      logLossImprovement: Number((mean(CURRENT_WEIGHT, 'logLoss') - mean(selectedWeight, 'logLoss')).toFixed(6)),
    },
    bootstrap: {
      brier: bootstrap(test, selectedWeight, 'brier'),
      logLoss: bootstrap(test, selectedWeight, 'logLoss'),
    },
  };
});
const summary = {
  method: {
    name: 'Repeated chronological holdout stability check for recent-season blend',
    folds: FOLDS,
    candidateWeights: CANDIDATES,
    selection: 'Each fold chooses its weight on the earlier segment only; later segment is untouched holdout.',
    reconstruction: 'Shared production computeTeamStrengths path; 0.40 parity checked against saved pre-kickoff predictions.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples per fold.',
    productionChanged: false,
  },
  sourceRecords: sourceRecords.length,
  parityEligibleRecords: rows.length,
  parityMismatches,
  folds: foldResults,
  failures,
};
console.log('[RECENT_SEASON_BLEND_FOLDS_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (rows.length < 100) throw new Error('Insufficient parity-verified blend fold records.');
