import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const BUFFER_MS = 6 * 60 * 60 * 1000;
const MIN_TRAINING = 100;
const MIN_PER_CLASS = 30;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[BINARY_CALIBRATION_DATA]', JSON.stringify({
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

type Market = 'over15' | 'over25' | 'under35' | 'btts';
type Sample = { p: number; y: 0 | 1; week: string; league: string };
type Pair = { baseP: number; calibratedP: number; y: 0 | 1; week: string; league: string };
const marketLabels: Record<Market, string> = {
  over15: 'Over 1.5 goals',
  over25: 'Over 2.5 goals',
  under35: 'Under 3.5 goals',
  btts: 'Both teams to score',
};
const samples: Record<Market, Sample[]> = { over15: [], over25: [], under35: [], btts: [] };

function isoWeek(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function outcome(record: BacktestPredictionRecord, market: Market): 0 | 1 {
  const actual = record.actualResult!;
  if (market === 'over15') return actual.totalGoals >= 2 ? 1 : 0;
  if (market === 'over25') return actual.totalGoals >= 3 ? 1 : 0;
  if (market === 'under35') return actual.totalGoals <= 3 ? 1 : 0;
  return actual.btts ? 1 : 0;
}
function probability(record: BacktestPredictionRecord, market: Market): number {
  const p = record.adjustedPoisson;
  if (market === 'over15') return p.over15Prob / 100;
  if (market === 'over25') return p.over25Prob / 100;
  if (market === 'under35') return p.under35Prob / 100;
  return p.bttsYesProb / 100;
}
const uniqueRecords = [...new Map(records.map((record) => [record.eventId, record])).values()];
for (const record of uniqueRecords) {
  const week = isoWeek(new Date(record.matchDate));
  for (const market of Object.keys(samples) as Market[]) {
    const p = probability(record, market);
    if (!Number.isFinite(p) || p < 0 || p > 1) continue;
    samples[market].push({ p: Math.min(1 - 1e-6, Math.max(1e-6, p)), y: outcome(record, market), week, league: record.leagueSlug });
  }
}

function sigmoid(x: number): number { return 1 / (1 + Math.exp(-x)); }
function logit(p: number): number { return Math.log(p / (1 - p)); }
// Intercept-only logistic recalibration preserves probability ordering.
// The offset is fitted on prior outcomes only by matching the training event rate.
function fitOffset(training: Sample[]): number | null {
  const positives = training.filter((sample) => sample.y === 1).length;
  const negatives = training.length - positives;
  if (training.length < MIN_TRAINING || positives < MIN_PER_CLASS || negatives < MIN_PER_CLASS) return null;
  const targetRate = positives / training.length;
  const meanAt = (offset: number) =>
    training.reduce((sum, sample) => sum + sigmoid(logit(sample.p) + offset), 0) / training.length;
  let low = -3;
  let high = 3;
  for (let iteration = 0; iteration < 80; iteration++) {
    const mid = (low + high) / 2;
    if (meanAt(mid) < targetRate) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}
function score(pairs: Pair[]) {
  if (!pairs.length) return null;
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const brier = (p: number) => mean(pairs.map((pair) => (p === 0 ? pair.baseP : pair.calibratedP) - pair.y)
    .map((value) => value * value));
  const logLoss = (p: number) => mean(pairs.map((pair) => {
    const probability = Math.min(1 - 1e-6, Math.max(1e-6, p === 0 ? pair.baseP : pair.calibratedP));
    return -(pair.y ? Math.log(probability) : Math.log(1 - probability));
  }));
  return {
    count: pairs.length,
    poissonBrier: Number(brier(0).toFixed(6)),
    calibratedBrier: Number(brier(1).toFixed(6)),
    brierImprovement: Number((brier(0) - brier(1)).toFixed(6)),
    poissonLogLoss: Number(logLoss(0).toFixed(6)),
    calibratedLogLoss: Number(logLoss(1).toFixed(6)),
    logLossImprovement: Number((logLoss(0) - logLoss(1)).toFixed(6)),
    poissonMeanPct: Number((mean(pairs.map((pair) => pair.baseP)) * 100).toFixed(3)),
    calibratedMeanPct: Number((mean(pairs.map((pair) => pair.calibratedP)) * 100).toFixed(3)),
    observedRatePct: Number((mean(pairs.map((pair) => pair.y)) * 100).toFixed(3)),
  };
}
function clusteredBootstrap(pairs: Pair[], metric: 'brier' | 'logLoss') {
  const weeks = [...new Set(pairs.map((pair) => `${pair.league}:${pair.week}`))].sort();
  if (pairs.length < 60 || weeks.length < 30) {
    return { sampleCount: pairs.length, leagueWeekClusters: weeks.length, assessment: 'Insufficient sample' };
  }
  const grouped = new Map(weeks.map((cluster) => [cluster, pairs.filter((pair) => `${pair.league}:${pair.week}` === cluster)]));
  let seed = metric === 'brier' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let iteration = 0; iteration < 3000; iteration++) {
    const selected: Pair[] = [];
    for (let i = 0; i < weeks.length; i++) selected.push(...grouped.get(weeks[Math.floor(random() * weeks.length)])!);
    const diffs = selected.map((pair) => metric === 'brier'
      ? (pair.baseP - pair.y) ** 2 - (pair.calibratedP - pair.y) ** 2
      : -Math.log(Math.max(1e-6, pair.y ? pair.baseP : 1 - pair.baseP)) +
        Math.log(Math.max(1e-6, pair.y ? pair.calibratedP : 1 - pair.calibratedP)));
    draws.push(diffs.reduce((sum, value) => sum + value, 0) / diffs.length);
  }
  draws.sort((a, b) => a - b);
  const values = pairs.map((pair) => metric === 'brier'
    ? (pair.baseP - pair.y) ** 2 - (pair.calibratedP - pair.y) ** 2
    : -Math.log(Math.max(1e-6, pair.y ? pair.baseP : 1 - pair.baseP)) +
      Math.log(Math.max(1e-6, pair.y ? pair.calibratedP : 1 - pair.calibratedP)));
  return {
    sampleCount: pairs.length,
    weekClusters: weeks.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsCalibration: true,
  };
}

const results = [];
for (const market of Object.keys(samples) as Market[]) {
  const marketSamples = samples[market];
  const pairs: Pair[] = [];
  let eligibleTargets = 0;
  let maxTraining = 0;
  let offsets: number[] = [];
  for (const targetRecord of uniqueRecords) {
    const targetTime = Date.parse(targetRecord.matchDate);
    const target = marketSamples.find((sample) =>
      sample.league === targetRecord.leagueSlug &&
      sample.week === isoWeek(new Date(targetRecord.matchDate))
    );
    void target;
    const trainingRecords = uniqueRecords.filter((record) =>
      record.eventId !== targetRecord.eventId &&
      Date.parse(record.matchDate) + BUFFER_MS <= targetTime &&
      Date.parse(record.predictedAt) < Date.parse(record.matchDate)
    );
    const training = trainingRecords.flatMap((record) => {
      const p = probability(record, market);
      if (!Number.isFinite(p) || p < 0 || p > 1) return [];
      return [{ p: Math.min(1 - 1e-6, Math.max(1e-6, p)), y: outcome(record, market),
        week: isoWeek(new Date(record.matchDate)), league: record.leagueSlug }];
    });
    maxTraining = Math.max(maxTraining, training.length);
    const offset = fitOffset(training);
    if (offset === null) continue;
    eligibleTargets++;
    offsets.push(offset);
    const p = probability(targetRecord, market);
    if (!Number.isFinite(p) || p < 0 || p > 1) continue;
    const baseP = Math.min(1 - 1e-6, Math.max(1e-6, p));
    pairs.push({
      baseP,
      calibratedP: sigmoid(logit(baseP) + offset),
      y: outcome(targetRecord, market),
      week: isoWeek(new Date(targetRecord.matchDate)),
      league: targetRecord.leagueSlug,
    });
  }
  results.push({
    market,
    label: marketLabels[market],
    eligibleTargets,
    maxTrainingSamples: maxTraining,
    pairedTargets: pairs.length,
    averageFittedLogitOffset: offsets.length ? Number((offsets.reduce((sum, value) => sum + value, 0) / offsets.length).toFixed(5)) : null,
    overall: score(pairs),
    clusteredBootstrap: {
      brier: clusteredBootstrap(pairs, 'brier'),
      logLoss: clusteredBootstrap(pairs, 'logLoss'),
    },
    byLeague: LEAGUES.map((league) => ({
      league,
      metrics: score(pairs.filter((pair) => pair.league === league)),
    })),
  });
}

const summary = {
  method: {
    name: 'Pooled prior-only intercept logistic recalibration for binary goal markets',
    training: 'All five leagues pooled; each training match must be completed at least six hours before target kickoff; frozen pre-kickoff target predictions.',
    minimum: { total: MIN_TRAINING, positive: MIN_PER_CLASS, negative: MIN_PER_CLASS },
    evaluation: 'Expanding walk-forward, paired on identical eligible targets; 3,000 league-week cluster bootstrap resamples.',
    markets: Object.keys(marketLabels),
    productionChanged: false,
  },
  historicalRecords: uniqueRecords.length,
  results,
  failures,
};
console.log('[BINARY_MARKET_CALIBRATION_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
