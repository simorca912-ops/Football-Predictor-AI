import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[POISSON_RELIABILITY_DATA]', JSON.stringify({
      league,
      evaluatedFixtures: result.evaluatedFixtures,
      addedCount: result.addedCount,
      skippedDuplicateCount: result.skippedDuplicateCount,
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
    Date.parse(record.predictedAt) < Date.parse(record.matchDate) &&
    [record.adjustedPoisson.homeWinProb, record.adjustedPoisson.drawProb,
      record.adjustedPoisson.awayWinProb, record.adjustedPoisson.over25Prob,
      record.adjustedPoisson.bttsYesProb].every((value) =>
        Number.isFinite(value) && value >= 0 && value <= 100)
  )
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate));

type MarketKey = 'home_win' | 'draw' | 'away_win' | 'over25' | 'btts';
type Observation = {
  eventId: string;
  league: string;
  week: string;
  predicted: number;
  observed: 0 | 1;
};
const labels: Record<MarketKey, string> = {
  home_win: 'Home win',
  draw: 'Draw',
  away_win: 'Away win',
  over25: 'Over 2.5',
  btts: 'Both teams to score',
};
const observations: Record<MarketKey, Observation[]> = {
  home_win: [], draw: [], away_win: [], over25: [], btts: [],
};

function isoWeek(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

const seen = new Set<string>();
for (const record of records) {
  if (seen.has(record.eventId) || !record.actualResult) continue;
  seen.add(record.eventId);
  const actual = record.actualResult;
  const p = record.adjustedPoisson;
  const probs = [p.homeWinProb, p.drawProb, p.awayWinProb];
  const sum = probs.reduce((total, value) => total + value, 0);
  if (!Number.isFinite(sum) || sum <= 0 || Math.abs(sum - 100) > 2) continue;
  const date = new Date(record.matchDate);
  const week = isoWeek(date);
  const add = (key: MarketKey, predictedPct: number, observed: boolean) => {
    observations[key].push({
      eventId: record.eventId,
      league: record.leagueSlug,
      week,
      predicted: predictedPct / 100,
      observed: observed ? 1 : 0,
    });
  };
  add('home_win', probs[0] / sum * 100, actual.outcome === '1');
  add('draw', probs[1] / sum * 100, actual.outcome === 'X');
  add('away_win', probs[2] / sum * 100, actual.outcome === '2');
  add('over25', p.over25Prob, actual.totalGoals >= 3);
  add('btts', p.bttsYesProb, actual.btts);
}

function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}
function score(rows: Observation[]) {
  if (!rows.length) return null;
  const brier = mean(rows.map((row) => (row.predicted - row.observed) ** 2))!;
  const logLoss = mean(rows.map((row) => -Math.log(Math.max(1e-6, Math.min(1 - 1e-6,
    row.observed ? row.predicted : 1 - row.predicted)))))!;
  const predictedMean = mean(rows.map((row) => row.predicted))!;
  const observedMean = mean(rows.map((row) => row.observed))!;
  const bins = Array.from({ length: 10 }, (_, index) => {
    const lower = index / 10;
    const upper = (index + 1) / 10;
    const bucket = rows.filter((row) => row.predicted >= lower &&
      (index === 9 ? row.predicted <= upper : row.predicted < upper));
    return {
      range: `${Math.round(lower * 100)}-${Math.round(upper * 100)}%`,
      count: bucket.length,
      meanPredictedPct: mean(bucket.map((row) => row.predicted * 100)),
      observedPct: mean(bucket.map((row) => row.observed * 100)),
    };
  }).filter((bucket) => bucket.count > 0);
  const ece = bins.reduce((total, bin) =>
    total + (bin.count / rows.length) * Math.abs((bin.meanPredictedPct! - bin.observedPct!) / 100), 0);
  return {
    count: rows.length,
    brier: Number(brier.toFixed(6)),
    logLoss: Number(logLoss.toFixed(6)),
    meanPredictedPct: Number((predictedMean * 100).toFixed(3)),
    observedRatePct: Number((observedMean * 100).toFixed(3)),
    calibrationGapPp: Number(((observedMean - predictedMean) * 100).toFixed(3)),
    expectedCalibrationError: Number(ece.toFixed(6)),
    bins,
  };
}

// Resample whole UTC match-weeks, not individual matches, to reduce dependence
// between fixtures played in the same match week.
function clusteredBootstrap(rows: Observation[], key: 'gap' | 'brier' | 'logLoss') {
  const weeks = [...new Set(rows.map((row) => `${row.league}:${row.week}`))].sort();
  if (rows.length < 60 || weeks.length < 30) {
    return { sampleCount: rows.length, leagueWeekClusters: weeks.length, assessment: 'Insufficient sample for clustered interval' };
  }
  const grouped = new Map(weeks.map((cluster) => [cluster, rows.filter((row) => `${row.league}:${row.week}` === cluster)]));
  let seed = key === 'gap' ? 0x71c3a51d : key === 'brier' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: number[] = [];
  for (let iteration = 0; iteration < 3000; iteration++) {
    const sample: Observation[] = [];
    for (let i = 0; i < weeks.length; i++) {
      const selected = weeks[Math.floor(random() * weeks.length)];
      sample.push(...grouped.get(selected)!);
    }
    const value = key === 'gap'
      ? mean(sample.map((row) => row.observed - row.predicted))!
      : key === 'brier'
        ? mean(sample.map((row) => (row.predicted - row.observed) ** 2))!
        : mean(sample.map((row) => -Math.log(Math.max(1e-6, Math.min(1 - 1e-6,
            row.observed ? row.predicted : 1 - row.predicted)))))!;
    draws.push(value);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: rows.length,
    leagueWeekClusters: weeks.length,
    ci95: key === 'gap'
      ? [Number((draws[74] * 100).toFixed(3)), Number((draws[2924] * 100).toFixed(3))]
      : [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    unit: key === 'gap' ? 'percentage points' : key,
  };
}

const marketResults = Object.entries(observations).map(([key, rows]) => ({
  market: key,
  label: labels[key as MarketKey],
  overall: score(rows),
  clusteredBootstrap: {
    calibrationGap: clusteredBootstrap(rows, 'gap'),
    brier: clusteredBootstrap(rows, 'brier'),
    logLoss: clusteredBootstrap(rows, 'logLoss'),
  },
  byLeague: LEAGUES.map((league) => ({
    league,
    metrics: score(rows.filter((row) => row.league === league)),
  })),
}));

const summary = {
  methodology: {
    predictionSnapshot: 'Saved adjusted Poisson probabilities only; no post-kickoff prediction accepted.',
    targetEligibility: 'Completed historical walk-forward records with unique event IDs.',
    calibration: 'Ten fixed-width probability bins; ECE weighted by bin sample count.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples; 95% percentile interval.',
    productionChanged: false,
  },
  recordsFetched: records.length,
  uniqueEligibleMatches: seen.size,
  marketResults,
  failures,
};
console.log('[POISSON_MARKET_RELIABILITY_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) {
  throw new Error('Historical data provider failed for every requested league.');
}
if (seen.size < 60) {
  throw new Error(`Insufficient unique eligible matches for reliability audit: ${seen.size}`);
}
