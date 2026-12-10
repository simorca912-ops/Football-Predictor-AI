import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATE_SHARED_RATES = [0, 0.05, 0.10, 0.15, 0.20, 0.25, 0.30];
const TRAINING_FRACTION = 0.60;
const MAX_GOALS = 20;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[BIVARIATE_POISSON_DATA]', JSON.stringify({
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
    !record.hasAbsenceAdjustment &&
    Number.isFinite(record.matchDate ? Date.parse(record.matchDate) : Number.NaN) &&
    Number.isFinite(Date.parse(record.predictedAt)) &&
    Date.parse(record.predictedAt) < Date.parse(record.matchDate) &&
    Number.isFinite(record.adjustedPoisson.lambdaHome) &&
    Number.isFinite(record.adjustedPoisson.lambdaAway) &&
    record.adjustedPoisson.lambdaHome > 0 &&
    record.adjustedPoisson.lambdaAway > 0
  )
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate));
const records = [...new Map(sourceRecords.map((record) => [record.eventId, record])).values()];

type Prediction = { home: number; draw: number; away: number; over25: number; btts: number };
type Evaluated = { record: BacktestPredictionRecord; predictions: Map<number, Prediction> };
function poissonPmf(lambda: number): number[] {
  const values = new Array(MAX_GOALS + 1).fill(0);
  values[0] = Math.exp(-lambda);
  for (let goals = 1; goals <= MAX_GOALS; goals++) values[goals] = values[goals - 1] * lambda / goals;
  return values;
}
function bivariatePoisson(record: BacktestPredictionRecord, sharedRate: number): Prediction {
  const lambdaHome = record.adjustedPoisson.lambdaHome;
  const lambdaAway = record.adjustedPoisson.lambdaAway;
  const shared = Math.min(lambdaHome, lambdaAway) * sharedRate;
  const homeIndependent = Math.max(0, lambdaHome - shared);
  const awayIndependent = Math.max(0, lambdaAway - shared);
  const homePmf = poissonPmf(homeIndependent);
  const awayPmf = poissonPmf(awayIndependent);
  const sharedPmf = poissonPmf(shared);
  const matrix = Array.from({ length: MAX_GOALS + 1 }, () => new Array(MAX_GOALS + 1).fill(0));
  let total = 0;
  for (let home = 0; home <= MAX_GOALS; home++) {
    for (let away = 0; away <= MAX_GOALS; away++) {
      let probability = 0;
      for (let common = 0; common <= Math.min(home, away); common++) {
        probability += homePmf[home - common] * awayPmf[away - common] * sharedPmf[common];
      }
      matrix[home][away] = probability;
      total += probability;
    }
  }
  if (!Number.isFinite(total) || total <= 0) throw new Error('Invalid bivariate Poisson score matrix.');
  let homeWin = 0, draw = 0, awayWin = 0, over25 = 0, btts = 0;
  for (let home = 0; home <= MAX_GOALS; home++) {
    for (let away = 0; away <= MAX_GOALS; away++) {
      const p = matrix[home][away] / total;
      if (home > away) homeWin += p;
      else if (home === away) draw += p;
      else awayWin += p;
      if (home + away >= 3) over25 += p;
      if (home > 0 && away > 0) btts += p;
    }
  }
  return { home: homeWin * 100, draw: draw * 100, away: awayWin * 100, over25: over25 * 100, btts: btts * 100 };
}
function actualIndex(record: BacktestPredictionRecord) {
  return record.actualResult!.outcome === '1' ? 0 : record.actualResult!.outcome === 'X' ? 1 : 2;
}
function rowScore(record: BacktestPredictionRecord, prediction: Prediction) {
  const p = [prediction.home / 100, prediction.draw / 100, prediction.away / 100];
  const index = actualIndex(record);
  return {
    brier1x2: p.reduce((sum, value, i) => sum + (value - (i === index ? 1 : 0)) ** 2, 0),
    logLoss1x2: -Math.log(Math.max(1e-6, p[index])),
    accuracy: p.indexOf(Math.max(...p)) === index ? 1 : 0,
    brierOver25: (prediction.over25 / 100 - (record.actualResult!.totalGoals >= 3 ? 1 : 0)) ** 2,
    brierBtts: (prediction.btts / 100 - (record.actualResult!.btts ? 1 : 0)) ** 2,
  };
}
function aggregate(rows: Evaluated[], sharedRate: number) {
  if (!rows.length) return null;
  const scores = rows.map((row) => rowScore(row.record, row.predictions.get(sharedRate)!));
  const mean = (key: keyof typeof scores[number]) => scores.reduce((sum, item) => sum + item[key], 0) / scores.length;
  return {
    count: rows.length,
    brier1x2: Number(mean('brier1x2').toFixed(6)),
    logLoss1x2: Number(mean('logLoss1x2').toFixed(6)),
    accuracyPct: Number((mean('accuracy') * 100).toFixed(3)),
    brierOver25: Number(mean('brierOver25').toFixed(6)),
    brierBtts: Number(mean('brierBtts').toFixed(6)),
  };
}
const evaluated: Evaluated[] = [];
let parityMismatches = 0;
let maxBaselineDelta = 0;
for (const record of records) {
  const predictions = new Map<number, Prediction>();
  for (const sharedRate of CANDIDATE_SHARED_RATES) {
    predictions.set(sharedRate, bivariatePoisson(record, sharedRate));
  }
  const p0 = predictions.get(0)!;
  const saved = record.adjustedPoisson;
  const parity = Math.max(
    Math.abs(p0.home - saved.homeWinProb),
    Math.abs(p0.draw - saved.drawProb),
    Math.abs(p0.away - saved.awayWinProb),
    Math.abs(p0.over25 - saved.over25Prob),
    Math.abs(p0.btts - saved.bttsYesProb),
  );
  maxBaselineDelta = Math.max(maxBaselineDelta, parity);
  if (parity > 0.25) { parityMismatches++; continue; }
  evaluated.push({ record, predictions });
}
const split = Math.floor(evaluated.length * TRAINING_FRACTION);
const training = evaluated.slice(0, split);
const holdout = evaluated.slice(split);
const trainingRanking = CANDIDATE_SHARED_RATES.map((rate) => ({ sharedRate: rate, metrics: aggregate(training, rate) }))
  .sort((a, b) => (a.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY) - (b.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY));
const selectedRate = trainingRanking[0]?.sharedRate ?? 0;

function isoWeek(value: string) {
  const d0 = new Date(value);
  const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function bootstrap(key: 'brier1x2' | 'logLoss1x2') {
  const clusters = [...new Set(holdout.map((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}`))].sort();
  if (holdout.length < 60 || clusters.length < 20) return { sampleCount: holdout.length, leagueWeekClusters: clusters.length, assessment: 'Insufficient independent clusters' };
  const grouped = new Map(clusters.map((cluster) => [cluster,
    holdout.filter((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}` === cluster)]));
  const difference = (row: Evaluated) => {
    const base = rowScore(row.record, row.predictions.get(0)!);
    const candidate = rowScore(row.record, row.predictions.get(selectedRate)!);
    return key === 'brier1x2' ? base.brier1x2 - candidate.brier1x2 : base.logLoss1x2 - candidate.logLoss1x2;
  };
  const values = holdout.map(difference);
  let seed = key === 'brier1x2' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const sample: Evaluated[] = [];
    for (let j = 0; j < clusters.length; j++) sample.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    const diffs = sample.map(difference);
    draws.push(diffs.reduce((sum, value) => sum + value, 0) / diffs.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: holdout.length,
    leagueWeekClusters: clusters.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsSelectedRate: true,
  };
}
const summary = {
  method: {
    name: 'Bivariate Poisson shared-goal component, chronological holdout',
    candidates: CANDIDATE_SHARED_RATES,
    construction: 'X=U+W, Y=V+W with independent Poisson U,V,W; marginals preserve saved home and away expected goals.',
    selection: 'Choose the lowest 1X2 Brier shared component on the earliest 60% only; evaluate on the latest 40%.',
    baselineParity: 'SharedRate=0 must reproduce independent Poisson markets within 0.25 probability points.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples on holdout.',
    productionChanged: false,
  },
  sourceRecords: sourceRecords.length,
  parityEligibleRecords: evaluated.length,
  parityMismatches,
  maxBaselineDeltaPp: Number(maxBaselineDelta.toFixed(4)),
  trainingCount: training.length,
  holdoutCount: holdout.length,
  trainingRanking,
  selectedSharedRate: selectedRate,
  holdoutCandidateScores: CANDIDATE_SHARED_RATES.map((rate) => ({ sharedRate: rate, metrics: aggregate(holdout, rate) })),
  selectedVsIndependentPoisson: {
    brier1x2: bootstrap('brier1x2'),
    logLoss1x2: bootstrap('logLoss1x2'),
  },
  failures,
};
console.log('[BIVARIATE_POISSON_WALK_FORWARD_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (evaluated.length < 100 || holdout.length < 30) throw new Error('Insufficient parity-verified bivariate Poisson records.');
