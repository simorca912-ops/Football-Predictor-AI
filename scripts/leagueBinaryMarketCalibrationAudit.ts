import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const BUFFER_MS = 6 * 60 * 60 * 1000;
const MIN_TRAINING = 50;
const MIN_PER_CLASS = 10;
const SHRINKAGE_PRIOR = 50;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[LEAGUE_BINARY_DATA]', JSON.stringify({
      league,
      evaluatedFixtures: result.evaluatedFixtures,
      addedCount: result.addedCount,
    }));
  } catch (error) {
    failures.push({ league, error: error instanceof Error ? error.message : String(error) });
  }
}

const records = getBacktestReport({ origin: 'historical_walk_forward' }).records
  .filter((record) =>
    record.recordOrigin === 'historical_walk_forward' &&
    record.status === 'completed' &&
    record.actualResult !== null &&
    Number.isFinite(Date.parse(record.matchDate)) &&
    Number.isFinite(Date.parse(record.predictedAt)) &&
    Date.parse(record.predictedAt) < Date.parse(record.matchDate)
  )
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate));
const uniqueRecords = [...new Map(records.map((record) => [record.eventId, record])).values()];

type Market = 'over15' | 'over25' | 'under35' | 'btts';
type Pair = { baseP: number; calibratedP: number; y: 0 | 1; week: string; league: string };
const labels: Record<Market, string> = {
  over15: 'Over 1.5 goals',
  over25: 'Over 2.5 goals',
  under35: 'Under 3.5 goals',
  btts: 'Both teams to score',
};
function weekKey(value: string): string {
  const date = new Date(value);
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function getY(record: BacktestPredictionRecord, market: Market): 0 | 1 {
  const actual = record.actualResult!;
  if (market === 'over15') return actual.totalGoals >= 2 ? 1 : 0;
  if (market === 'over25') return actual.totalGoals >= 3 ? 1 : 0;
  if (market === 'under35') return actual.totalGoals <= 3 ? 1 : 0;
  return actual.btts ? 1 : 0;
}
function getP(record: BacktestPredictionRecord, market: Market): number {
  const p = record.adjustedPoisson;
  if (market === 'over15') return p.over15Prob / 100;
  if (market === 'over25') return p.over25Prob / 100;
  if (market === 'under35') return p.under35Prob / 100;
  return p.bttsYesProb / 100;
}
function sigmoid(x: number): number { return 1 / (1 + Math.exp(-x)); }
function logit(p: number): number { return Math.log(p / (1 - p)); }
function fitOffset(training: Array<{ p: number; y: 0 | 1 }>): number | null {
  const positive = training.filter((sample) => sample.y === 1).length;
  const negative = training.length - positive;
  if (training.length < MIN_TRAINING || positive < MIN_PER_CLASS || negative < MIN_PER_CLASS) return null;
  const targetRate = positive / training.length;
  const meanAt = (offset: number) =>
    training.reduce((sum, sample) => sum + sigmoid(logit(sample.p) + offset), 0) / training.length;
  let low = -3;
  let high = 3;
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    if (meanAt(mid) < targetRate) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}
function metric(pairs: Pair[]) {
  if (!pairs.length) return null;
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const brier = (calibrated: boolean) => mean(pairs.map((pair) => {
    const p = calibrated ? pair.calibratedP : pair.baseP;
    return (p - pair.y) ** 2;
  }));
  const logLoss = (calibrated: boolean) => mean(pairs.map((pair) => {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, calibrated ? pair.calibratedP : pair.baseP));
    return -(pair.y ? Math.log(p) : Math.log(1 - p));
  }));
  return {
    count: pairs.length,
    poissonBrier: Number(brier(false).toFixed(6)),
    calibratedBrier: Number(brier(true).toFixed(6)),
    brierImprovement: Number((brier(false) - brier(true)).toFixed(6)),
    poissonLogLoss: Number(logLoss(false).toFixed(6)),
    calibratedLogLoss: Number(logLoss(true).toFixed(6)),
    logLossImprovement: Number((logLoss(false) - logLoss(true)).toFixed(6)),
  };
}
function clusterBootstrap(pairs: Pair[], metricName: 'brier' | 'logLoss') {
  const clusters = [...new Set(pairs.map((pair) => `${pair.league}:${pair.week}`))].sort();
  if (pairs.length < 60 || clusters.length < 30) {
    return { sampleCount: pairs.length, leagueWeekClusters: clusters.length, assessment: 'Insufficient independent clusters' };
  }
  const grouped = new Map(clusters.map((cluster) => [
    cluster,
    pairs.filter((pair) => `${pair.league}:${pair.week}` === cluster),
  ]));
  let seed = metricName === 'brier' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let iteration = 0; iteration < 3000; iteration++) {
    const selected: Pair[] = [];
    for (let i = 0; i < clusters.length; i++) {
      selected.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    }
    const values = selected.map((pair) => metricName === 'brier'
      ? (pair.baseP - pair.y) ** 2 - (pair.calibratedP - pair.y) ** 2
      : -Math.log(Math.max(1e-6, pair.y ? pair.baseP : 1 - pair.baseP)) +
        Math.log(Math.max(1e-6, pair.y ? pair.calibratedP : 1 - pair.calibratedP)));
    draws.push(values.reduce((sum, value) => sum + value, 0) / values.length);
  }
  draws.sort((a, b) => a - b);
  const values = pairs.map((pair) => metricName === 'brier'
    ? (pair.baseP - pair.y) ** 2 - (pair.calibratedP - pair.y) ** 2
    : -Math.log(Math.max(1e-6, pair.y ? pair.baseP : 1 - pair.baseP)) +
      Math.log(Math.max(1e-6, pair.y ? pair.calibratedP : 1 - pair.calibratedP)));
  return {
    sampleCount: pairs.length,
    leagueWeekClusters: clusters.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsCalibration: true,
  };
}

const results = [];
for (const market of Object.keys(labels) as Market[]) {
  const pairs: Pair[] = [];
  let eligibleTargets = 0;
  let maxTraining = 0;
  for (const target of uniqueRecords) {
    const kickoff = Date.parse(target.matchDate);
    const training = uniqueRecords.filter((candidate) =>
      candidate.leagueSlug === target.leagueSlug &&
      candidate.eventId !== target.eventId &&
      Date.parse(candidate.matchDate) + BUFFER_MS <= kickoff &&
      Date.parse(candidate.predictedAt) < Date.parse(candidate.matchDate)
    ).flatMap((record) => {
      const p = getP(record, market);
      if (!Number.isFinite(p) || p <= 0 || p >= 1) return [];
      return [{ p, y: getY(record, market) }];
    });
    maxTraining = Math.max(maxTraining, training.length);
    const rawOffset = fitOffset(training);
    if (rawOffset === null) continue;
    eligibleTargets++;
    const targetP = getP(target, market);
    if (!Number.isFinite(targetP) || targetP <= 0 || targetP >= 1) continue;
    const reliability = training.length / (training.length + SHRINKAGE_PRIOR);
    const shrunkOffset = rawOffset * reliability;
    pairs.push({
      baseP: targetP,
      calibratedP: sigmoid(logit(targetP) + shrunkOffset),
      y: getY(target, market),
      week: weekKey(target.matchDate),
      league: target.leagueSlug,
    });
  }
  results.push({
    market,
    label: labels[market],
    eligibleTargets,
    maxSameLeagueTrainingSamples: maxTraining,
    pairedTargets: pairs.length,
    overall: metric(pairs),
    clusteredBootstrap: {
      brier: clusterBootstrap(pairs, 'brier'),
      logLoss: clusterBootstrap(pairs, 'logLoss'),
    },
    byLeague: LEAGUES.map((league) => ({
      league,
      metrics: metric(pairs.filter((pair) => pair.league === league)),
    })),
  });
}
const summary = {
  method: {
    name: 'Same-league prior-only intercept logistic recalibration with fixed shrinkage',
    training: 'Same league only; each prior fixture completed at least six hours before target kickoff.',
    minimum: { total: MIN_TRAINING, positive: MIN_PER_CLASS, negative: MIN_PER_CLASS },
    shrinkage: 'Offset multiplied by n/(n+50); fixed before evaluating targets.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples.',
    productionChanged: false,
  },
  historicalRecords: uniqueRecords.length,
  results,
  failures,
};
console.log('[LEAGUE_BINARY_CALIBRATION_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
