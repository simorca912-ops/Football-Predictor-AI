import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATE_PRIORS = [0, 4, 8, 12, 16, 20, 24, 30];
const TRAINING_FRACTION = 0.60;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[SHRINKAGE_DATA]', JSON.stringify({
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
  home: number; draw: number; away: number;
  over25: number; btts: number; lambdaHome: number; lambdaAway: number;
};
type Evaluated = { record: BacktestPredictionRecord; predictions: Map<number, Prediction> };

function predict(record: BacktestPredictionRecord, priorMatches: number): Prediction {
  const s = record.strengthSnapshot!;
  const result = calculateShrunkPoissonPrediction({
    homeAttackStrength: s.homeAttackStrength,
    homeDefenseStrength: s.homeDefenseStrength,
    awayAttackStrength: s.awayAttackStrength,
    awayDefenseStrength: s.awayDefenseStrength,
    homeSampleMatches: s.homeSampleMatches,
    awaySampleMatches: s.awaySampleMatches,
    homeRank: s.homeRank,
    awayRank: s.awayRank,
    leagueSize: s.leagueSize,
    leagueAvgHomeGoals: s.leagueAvgHomeGoals,
    leagueAvgAwayGoals: s.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: s.usedLeagueBaselineFallback,
    priorMatches,
  }).poisson;
  return {
    home: result.homeWinProb,
    draw: result.drawProb,
    away: result.awayWinProb,
    over25: result.over25Prob,
    btts: result.bttsYesProb,
    lambdaHome: result.lambdaHome,
    lambdaAway: result.lambdaAway,
  };
}
function maxParityDelta(a: Prediction, b: Prediction): number {
  return Math.max(
    Math.abs(a.home - b.home), Math.abs(a.draw - b.draw), Math.abs(a.away - b.away),
    Math.abs(a.over25 - b.over25), Math.abs(a.btts - b.btts),
    Math.abs(a.lambdaHome - b.lambdaHome) * 100,
    Math.abs(a.lambdaAway - b.lambdaAway) * 100,
  );
}
const evaluated: Evaluated[] = [];
let parityMismatches = 0;
for (const record of records) {
  const predictions = new Map<number, Prediction>();
  for (const prior of CANDIDATE_PRIORS) predictions.set(prior, predict(record, prior));
  const parity = maxParityDelta(predictions.get(12)!, {
    home: record.adjustedPoisson.homeWinProb,
    draw: record.adjustedPoisson.drawProb,
    away: record.adjustedPoisson.awayWinProb,
    over25: record.adjustedPoisson.over25Prob,
    btts: record.adjustedPoisson.bttsYesProb,
    lambdaHome: record.adjustedPoisson.lambdaHome,
    lambdaAway: record.adjustedPoisson.lambdaAway,
  });
  if (parity > 0.15) {
    parityMismatches++;
    continue;
  }
  evaluated.push({ record, predictions });
}

const splitIndex = Math.floor(evaluated.length * TRAINING_FRACTION);
const training = evaluated.slice(0, splitIndex);
const holdout = evaluated.slice(splitIndex);
const actualIndex = (record: BacktestPredictionRecord) =>
  record.actualResult!.outcome === '1' ? 0 : record.actualResult!.outcome === 'X' ? 1 : 2;

function metric(rows: Evaluated[], prior: number) {
  if (!rows.length) return null;
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const brier1x2 = rows.map(({ record, predictions }) => {
    const p = predictions.get(prior)!;
    const values = [p.home / 100, p.draw / 100, p.away / 100];
    const y = actualIndex(record);
    return values.reduce((sum, value, index) => sum + (value - (index === y ? 1 : 0)) ** 2, 0);
  });
  const logLoss1x2 = rows.map(({ record, predictions }) => {
    const p = predictions.get(prior)!;
    const values = [p.home / 100, p.draw / 100, p.away / 100];
    return -Math.log(Math.max(1e-6, values[actualIndex(record)]));
  });
  const hit = rows.map(({ record, predictions }) => {
    const p = predictions.get(prior)!;
    const values = [p.home, p.draw, p.away];
    return values.indexOf(Math.max(...values)) === actualIndex(record) ? 1 : 0;
  });
  const over25Brier = rows.map(({ record, predictions }) => {
    const p = predictions.get(prior)!.over25 / 100;
    return (p - (record.actualResult!.totalGoals >= 3 ? 1 : 0)) ** 2;
  });
  const bttsBrier = rows.map(({ record, predictions }) => {
    const p = predictions.get(prior)!.btts / 100;
    return (p - (record.actualResult!.btts ? 1 : 0)) ** 2;
  });
  const homeMae = rows.map(({ record, predictions }) =>
    Math.abs(predictions.get(prior)!.lambdaHome - record.actualResult!.homeGoals));
  const awayMae = rows.map(({ record, predictions }) =>
    Math.abs(predictions.get(prior)!.lambdaAway - record.actualResult!.awayGoals));
  return {
    count: rows.length,
    brier1x2: Number(mean(brier1x2).toFixed(6)),
    logLoss1x2: Number(mean(logLoss1x2).toFixed(6)),
    accuracyPct: Number((mean(hit) * 100).toFixed(3)),
    brierOver25: Number(mean(over25Brier).toFixed(6)),
    brierBtts: Number(mean(bttsBrier).toFixed(6)),
    homeGoalsMae: Number(mean(homeMae).toFixed(6)),
    awayGoalsMae: Number(mean(awayMae).toFixed(6)),
  };
}
const trainingScores = CANDIDATE_PRIORS.map((prior) => ({
  prior,
  metrics: metric(training, prior),
})).sort((a, b) =>
  (a.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY) -
  (b.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY)
);
const selectedPrior = trainingScores[0]?.prior ?? 12;

function isoWeek(value: string): string {
  const d0 = new Date(value);
  const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function clusteredPairedBootstrap(metricKey: 'brier1x2' | 'logLoss1x2') {
  const baselinePrior = 12;
  const clusters = [...new Set(holdout.map(({ record }) => `${record.leagueSlug}:${isoWeek(record.matchDate)}`))].sort();
  if (holdout.length < 60 || clusters.length < 30) {
    return { sampleCount: holdout.length, leagueWeekClusters: clusters.length, assessment: 'Insufficient independent clusters' };
  }
  const grouped = new Map(clusters.map((cluster) => [
    cluster,
    holdout.filter(({ record }) => `${record.leagueSlug}:${isoWeek(record.matchDate)}` === cluster),
  ]));
  const difference = (row: Evaluated) => {
    const base = metric([row], baselinePrior)!;
    const candidate = metric([row], selectedPrior)!;
    return metricKey === 'brier1x2'
      ? base.brier1x2 - candidate.brier1x2
      : base.logLoss1x2 - candidate.logLoss1x2;
  };
  const values = holdout.map(difference);
  let seed = metricKey === 'brier1x2' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let iteration = 0; iteration < 3000; iteration++) {
    const selected: Evaluated[] = [];
    for (let i = 0; i < clusters.length; i++) {
      selected.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    }
    const diffs = selected.map(difference);
    draws.push(diffs.reduce((sum, value) => sum + value, 0) / diffs.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: holdout.length,
    leagueWeekClusters: clusters.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsSelectedPrior: true,
  };
}

const holdoutScores = CANDIDATE_PRIORS.map((prior) => ({
  prior,
  metrics: metric(holdout, prior),
}));
const summary = {
  method: {
    name: 'Nested chronological holdout comparison of team-strength shrinkage priors',
    candidates: CANDIDATE_PRIORS,
    selection: 'Choose the lowest 1X2 Brier candidate on the earliest 60% of eligible records only; evaluate once on the latest 40%.',
    reconstruction: 'Recompute via the exact shared production calculateShrunkPoissonPrediction path; require prior=12 parity within 0.15 probability points.',
    exclusions: 'Only pre-kickoff historical records with full strength snapshots and no absence adjustment are included.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples on holdout.',
    productionChanged: false,
  },
  sourceRecords: sourceRecords.length,
  parityEligibleRecords: evaluated.length,
  parityMismatches,
  trainingCount: training.length,
  holdoutCount: holdout.length,
  trainingCandidateScores: trainingScores,
  selectedPrior,
  holdoutCandidateScores: holdoutScores,
  selectedVsCurrentPrior: {
    brier1x2: clusteredPairedBootstrap('brier1x2'),
    logLoss1x2: clusteredPairedBootstrap('logLoss1x2'),
  },
  failures,
};
console.log('[SHRINKAGE_PRIOR_WALK_FORWARD_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (evaluated.length < 100 || holdout.length < 30) {
  throw new Error(`Insufficient parity-verified holdout records: eligible=${evaluated.length}, holdout=${holdout.length}`);
}
