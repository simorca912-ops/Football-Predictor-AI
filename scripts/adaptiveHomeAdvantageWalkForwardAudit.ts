import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATES = [0.90, 0.95, 1.00, 1.05, 1.10, 1.15];
const CURRENT_FACTOR = 1.00;
const MIN_TRAINING = 100;
const MIN_ADVANTAGE = 0.001;
const BUFFER_MS = 6 * 60 * 60 * 1000;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[ADAPTIVE_HOME_DATA]', JSON.stringify({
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

type Prediction = { home: number; draw: number; away: number; over25: number; btts: number; lambdaHome: number; lambdaAway: number };
type Row = { record: BacktestPredictionRecord; predictions: Map<number, Prediction> };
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
function brier(record: BacktestPredictionRecord, prediction: Prediction) {
  const probs = [prediction.home / 100, prediction.draw / 100, prediction.away / 100];
  const actual = outcomeIndex(record);
  return probs.reduce((sum, value, index) => sum + (value - (index === actual ? 1 : 0)) ** 2, 0);
}
type SelectedRow = Row & { selectedFactor: number };
function metrics(rows: SelectedRow[], factorFor: (row: SelectedRow) => number) {
  if (!rows.length) return null;
  const scores = rows.map((row) => {
    const p = row.predictions.get(factorFor(row))!;
    const actual = row.record.actualResult!;
    const probs = [p.home / 100, p.draw / 100, p.away / 100];
    const actualOutcome = outcomeIndex(row.record);
    return {
      brier1x2: brier(row.record, p),
      logLoss1x2: -Math.log(Math.max(1e-6, probs[actualOutcome])),
      accuracy: probs.indexOf(Math.max(...probs)) === actualOutcome ? 1 : 0,
      brierOver25: (p.over25 / 100 - (actual.totalGoals >= 3 ? 1 : 0)) ** 2,
      brierBtts: (p.btts / 100 - (actual.btts ? 1 : 0)) ** 2,
      homeMae: Math.abs(p.lambdaHome - actual.homeGoals),
      awayMae: Math.abs(p.lambdaAway - actual.awayGoals),
    };
  });
  const avg = (key: keyof typeof scores[number]) => scores.reduce((sum, row) => sum + row[key], 0) / scores.length;
  return {
    count: rows.length,
    brier1x2: Number(avg('brier1x2').toFixed(6)),
    logLoss1x2: Number(avg('logLoss1x2').toFixed(6)),
    accuracyPct: Number((avg('accuracy') * 100).toFixed(3)),
    brierOver25: Number(avg('brierOver25').toFixed(6)),
    brierBtts: Number(avg('brierBtts').toFixed(6)),
    homeGoalsMae: Number(avg('homeMae').toFixed(6)),
    awayGoalsMae: Number(avg('awayMae').toFixed(6)),
  };
}
const rows: Row[] = [];
let parityMismatches = 0;
for (const record of records) {
  const predictions = new Map<number, Prediction>();
  for (const factor of CANDIDATES) predictions.set(factor, predict(record, factor));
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
  rows.push({ record, predictions });
}
const pairs: Array<Row & { selectedFactor: number }> = [];
const counts = new Map<number, number>();
let eligibleTargets = 0;
for (const target of rows) {
  const kickoff = Date.parse(target.record.matchDate);
  const training = rows.filter((candidate) =>
    candidate.record.eventId !== target.record.eventId &&
    Date.parse(candidate.record.matchDate) + BUFFER_MS <= kickoff
  );
  if (training.length < MIN_TRAINING) continue;
  eligibleTargets++;
  const scores = CANDIDATES.map((factor) => ({
    factor,
    brier: training.reduce((sum, row) => sum + brier(row.record, row.predictions.get(factor)!), 0) / training.length,
  }));
  const baseScore = scores.find((item) => item.factor === CURRENT_FACTOR)!.brier;
  const best = [...scores].sort((a, b) => a.brier - b.brier)[0];
  const selectedFactor = baseScore - best.brier >= MIN_ADVANTAGE ? best.factor : CURRENT_FACTOR;
  pairs.push({ ...target, selectedFactor });
  counts.set(selectedFactor, (counts.get(selectedFactor) ?? 0) + 1);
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
function bootstrap(key: 'brier1x2' | 'logLoss1x2') {
  const clusters = [...new Set(pairs.map((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}`))].sort();
  if (pairs.length < 60 || clusters.length < 30) return { sampleCount: pairs.length, leagueWeekClusters: clusters.length, assessment: 'Insufficient independent clusters' };
  const grouped = new Map(clusters.map((cluster) => [cluster,
    pairs.filter((row) => `${row.record.leagueSlug}:${isoWeek(row.record.matchDate)}` === cluster)]));
  const difference = (row: typeof pairs[number]) => {
    const base = row.predictions.get(CURRENT_FACTOR)!;
    const adaptive = row.predictions.get(row.selectedFactor)!;
    if (key === 'brier1x2') return brier(row.record, base) - brier(row.record, adaptive);
    const actual = outcomeIndex(row.record);
    return -Math.log(Math.max(1e-6, [base.home, base.draw, base.away][actual] / 100)) +
      Math.log(Math.max(1e-6, [adaptive.home, adaptive.draw, adaptive.away][actual] / 100));
  };
  const values = pairs.map(difference);
  let seed = key === 'brier1x2' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const sample: typeof pairs = [];
    for (let j = 0; j < clusters.length; j++) sample.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    const diffs = sample.map(difference);
    draws.push(diffs.reduce((sum, value) => sum + value, 0) / diffs.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: pairs.length,
    leagueWeekClusters: clusters.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsAdaptive: true,
  };
}
const summary = {
  method: {
    name: 'Expanding-window adaptive home advantage factor',
    candidates: CANDIDATES,
    training: 'At each target, choose only from prior completed matches; six-hour completion buffer.',
    selection: `Minimum ${MIN_TRAINING} prior matches; change from factor 1.00 only when historical Brier advantage >= ${MIN_ADVANTAGE}.`,
    reconstruction: 'Exact shared Poisson function, prior=12; factor=1.00 parity checked against saved predictions.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples.',
    productionChanged: false,
  },
  sourceRecords: sourceRecords.length,
  parityEligibleRecords: rows.length,
  parityMismatches,
  eligibleTargets,
  pairedTargets: pairs.length,
  selectedFactorCounts: Object.fromEntries([...counts.entries()].sort((a, b) => a[0] - b[0])),
  currentFactorMetrics: metrics(pairs, () => CURRENT_FACTOR),
  adaptiveFactorMetrics: metrics(pairs, (row) => row.selectedFactor),
  pairedBootstrap: {
    brier1x2: bootstrap('brier1x2'),
    logLoss1x2: bootstrap('logLoss1x2'),
  },
  failures,
};
console.log('[ADAPTIVE_HOME_ADVANTAGE_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (pairs.length < 60) throw new Error(`Insufficient adaptive home advantage targets: ${pairs.length}`);
