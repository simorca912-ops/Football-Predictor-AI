import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATE_FACTORS = [0.90, 0.95, 1.00, 1.05, 1.10, 1.15];
const TRAINING_FRACTION = 0.60;
const CURRENT_FACTOR = 1.00;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[HOME_ADVANTAGE_DATA]', JSON.stringify({
      league,
      evaluatedFixtures: result.evaluatedFixtures,
      addedCount: result.addedCount,
    }));
  } catch (error) {
    failures.push({ league, error: error instanceof Error ? error.message : String(error) });
  }
}

const sourceRecords = getBacktestReport({ origin: 'historical_walk_forward' }).records
  .filter((record) =>
    record.recordOrigin === 'historical_walk_forward' &&
    record.status === 'completed' &&
    record.actualResult !== null &&
    record.strengthSnapshot !== null &&
    record.strengthSnapshot !== undefined &&
    !record.hasAbsenceAdjustment &&
    Number.isFinite(Date.parse(record.matchDate)) &&
    Number.isFinite(Date.parse(record.predictedAt)) &&
    Date.parse(record.predictedAt) < Date.parse(record.matchDate)
  )
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate));
const records = [...new Map(sourceRecords.map((record) => [record.eventId, record])).values()];

type Prediction = {
  home: number; draw: number; away: number; over25: number; btts: number;
  lambdaHome: number; lambdaAway: number;
};
type Evaluated = { record: BacktestPredictionRecord; predictions: Map<number, Prediction> };
function predict(record: BacktestPredictionRecord, factor: number): Prediction {
  const s = record.strengthSnapshot!;
  const p = calculateShrunkPoissonPrediction({
    homeAttackStrength: s.homeAttackStrength,
    homeDefenseStrength: s.homeDefenseStrength,
    awayAttackStrength: s.awayAttackStrength,
    awayDefenseStrength: s.awayDefenseStrength,
    homeSampleMatches: s.homeSampleMatches,
    awaySampleMatches: s.awaySampleMatches,
    homeRank: s.homeRank,
    awayRank: s.awayRank,
    leagueSize: s.leagueSize,
    leagueAvgHomeGoals: s.leagueAvgHomeGoals * factor,
    leagueAvgAwayGoals: s.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: s.usedLeagueBaselineFallback,
    priorMatches: 12,
  }).poisson;
  return {
    home: p.homeWinProb, draw: p.drawProb, away: p.awayWinProb,
    over25: p.over25Prob, btts: p.bttsYesProb,
    lambdaHome: p.lambdaHome, lambdaAway: p.lambdaAway,
  };
}
function outcomeIndex(record: BacktestPredictionRecord) {
  return record.actualResult!.outcome === '1' ? 0 : record.actualResult!.outcome === 'X' ? 1 : 2;
}
function rowMetrics(row: Evaluated, factor: number) {
  const p = row.predictions.get(factor)!;
  const actual = row.record.actualResult!;
  const vector = [p.home / 100, p.draw / 100, p.away / 100];
  const index = outcomeIndex(row.record);
  return {
    brier1x2: vector.reduce((sum, value, i) => sum + (value - (i === index ? 1 : 0)) ** 2, 0),
    logLoss1x2: -Math.log(Math.max(1e-6, vector[index])),
    accuracy: vector.indexOf(Math.max(...vector)) === index ? 1 : 0,
    brierOver25: (p.over25 / 100 - (actual.totalGoals >= 3 ? 1 : 0)) ** 2,
    brierBtts: (p.btts / 100 - (actual.btts ? 1 : 0)) ** 2,
    homeMae: Math.abs(p.lambdaHome - actual.homeGoals),
    awayMae: Math.abs(p.lambdaAway - actual.awayGoals),
  };
}
function aggregate(rows: Evaluated[], factor: number) {
  if (!rows.length) return null;
  const keys = ['brier1x2', 'logLoss1x2', 'accuracy', 'brierOver25', 'brierBtts', 'homeMae', 'awayMae'] as const;
  const means = Object.fromEntries(keys.map((key) => [
    key,
    rows.reduce((sum, row) => sum + rowMetrics(row, factor)[key], 0) / rows.length,
  ]));
  return {
    count: rows.length,
    brier1x2: Number(means.brier1x2.toFixed(6)),
    logLoss1x2: Number(means.logLoss1x2.toFixed(6)),
    accuracyPct: Number((means.accuracy * 100).toFixed(3)),
    brierOver25: Number(means.brierOver25.toFixed(6)),
    brierBtts: Number(means.brierBtts.toFixed(6)),
    homeGoalsMae: Number(means.homeMae.toFixed(6)),
    awayGoalsMae: Number(means.awayMae.toFixed(6)),
  };
}
const evaluated: Evaluated[] = [];
let parityMismatches = 0;
for (const record of records) {
  const predictions = new Map<number, Prediction>();
  for (const factor of CANDIDATE_FACTORS) predictions.set(factor, predict(record, factor));
  const base = predictions.get(CURRENT_FACTOR)!;
  const saved = record.adjustedPoisson;
  const parity = Math.max(
    Math.abs(base.home - saved.homeWinProb),
    Math.abs(base.draw - saved.drawProb),
    Math.abs(base.away - saved.awayWinProb),
    Math.abs(base.over25 - saved.over25Prob),
    Math.abs(base.btts - saved.bttsYesProb),
    Math.abs(base.lambdaHome - saved.lambdaHome) * 100,
    Math.abs(base.lambdaAway - saved.lambdaAway) * 100,
  );
  if (parity > 0.15) { parityMismatches++; continue; }
  evaluated.push({ record, predictions });
}
const split = Math.floor(evaluated.length * TRAINING_FRACTION);
const training = evaluated.slice(0, split);
const holdout = evaluated.slice(split);
const trainingRanking = CANDIDATE_FACTORS.map((factor) => ({
  factor,
  metrics: aggregate(training, factor),
})).sort((a, b) =>
  (a.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY) -
  (b.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY)
);
const selectedFactor = trainingRanking[0]?.factor ?? CURRENT_FACTOR;

function isoWeek(value: string) {
  const d0 = new Date(value);
  const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function pairedBootstrap(key: 'brier1x2' | 'logLoss1x2') {
  const clusters = [...new Set(holdout.map((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}`))].sort();
  if (holdout.length < 60 || clusters.length < 20) {
    return { sampleCount: holdout.length, leagueWeekClusters: clusters.length, assessment: 'Insufficient independent clusters' };
  }
  const grouped = new Map(clusters.map((cluster) => [cluster,
    holdout.filter((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}` === cluster)]));
  const diff = (row: Evaluated) => {
    const base = rowMetrics(row, CURRENT_FACTOR);
    const chosen = rowMetrics(row, selectedFactor);
    return key === 'brier1x2' ? base.brier1x2 - chosen.brier1x2 : base.logLoss1x2 - chosen.logLoss1x2;
  };
  const values = holdout.map(diff);
  let seed = key === 'brier1x2' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const selected: Evaluated[] = [];
    for (let j = 0; j < clusters.length; j++) selected.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    const differences = selected.map(diff);
    draws.push(differences.reduce((sum, value) => sum + value, 0) / differences.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: holdout.length,
    leagueWeekClusters: clusters.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsSelectedFactor: true,
  };
}
const summary = {
  method: {
    name: 'Chronological holdout tuning of the existing home-goals baseline',
    candidates: CANDIDATE_FACTORS,
    selection: 'Choose the lowest 1X2 Brier multiplier on the earliest 60% only; evaluate on the latest 40%.',
    reconstruction: 'Exact shared production Poisson function with prior=12; factor=1.00 must reproduce saved predictions within 0.15 probability points.',
    adjustment: 'Multiply only leagueAvgHomeGoals; leave away baseline, team strengths, rank adjustment, and Poisson engine unchanged.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples on holdout.',
    productionChanged: false,
  },
  sourceRecords: sourceRecords.length,
  parityEligibleRecords: evaluated.length,
  parityMismatches,
  trainingCount: training.length,
  holdoutCount: holdout.length,
  trainingRanking,
  selectedFactor,
  holdoutCandidateScores: CANDIDATE_FACTORS.map((factor) => ({ factor, metrics: aggregate(holdout, factor) })),
  selectedVsCurrent: {
    brier1x2: pairedBootstrap('brier1x2'),
    logLoss1x2: pairedBootstrap('logLoss1x2'),
  },
  failures,
};
console.log('[HOME_ADVANTAGE_WALK_FORWARD_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (evaluated.length < 100 || holdout.length < 30) throw new Error('Insufficient parity-verified home-advantage records.');
