import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATES = [0, 4, 8, 12, 16, 20, 24, 30];
const CURRENT_PRIOR = 12;
const MIN_PRIOR_RECORDS = 100;
const MIN_BRIER_ADVANTAGE = 0.001;
const COMPLETION_BUFFER_MS = 6 * 60 * 60 * 1000;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[ADAPTIVE_SHRINKAGE_DATA]', JSON.stringify({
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
type Pair = { record: BacktestPredictionRecord; base: Prediction; adaptive: Prediction; selectedPrior: number };
function predict(record: BacktestPredictionRecord, priorMatches: number): Prediction {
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
    leagueAvgHomeGoals: s.leagueAvgHomeGoals,
    leagueAvgAwayGoals: s.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: s.usedLeagueBaselineFallback,
    priorMatches,
  }).poisson;
  return {
    home: p.homeWinProb, draw: p.drawProb, away: p.awayWinProb,
    over25: p.over25Prob, btts: p.bttsYesProb,
    lambdaHome: p.lambdaHome, lambdaAway: p.lambdaAway,
  };
}
function actualIndex(record: BacktestPredictionRecord) {
  return record.actualResult!.outcome === '1' ? 0 : record.actualResult!.outcome === 'X' ? 1 : 2;
}
function brier(record: BacktestPredictionRecord, prediction: Prediction) {
  const p = [prediction.home / 100, prediction.draw / 100, prediction.away / 100];
  const y = actualIndex(record);
  return p.reduce((sum, value, index) => sum + (value - (index === y ? 1 : 0)) ** 2, 0);
}
function choosePrior(training: BacktestPredictionRecord[]): { prior: number; scores: Array<{ prior: number; brier: number }> } {
  const scores = CANDIDATES.map((prior) => ({
    prior,
    brier: training.reduce((sum, record) => sum + brier(record, predict(record, prior)), 0) / training.length,
  }));
  const currentScore = scores.find((item) => item.prior === CURRENT_PRIOR)!.brier;
  const best = [...scores].sort((a, b) => a.brier - b.brier)[0];
  return {
    prior: currentScore - best.brier >= MIN_BRIER_ADVANTAGE ? best.prior : CURRENT_PRIOR,
    scores,
  };
}
const pairs: Pair[] = [];
const priorCounts = new Map<number, number>();
let eligibleTargets = 0;
let parityMismatches = 0;
for (const target of records) {
  const targetTime = Date.parse(target.matchDate);
  const training = records.filter((candidate) =>
    candidate.eventId !== target.eventId &&
    Date.parse(candidate.matchDate) + COMPLETION_BUFFER_MS <= targetTime &&
    Date.parse(candidate.predictedAt) < Date.parse(candidate.matchDate)
  );
  if (training.length < MIN_PRIOR_RECORDS) continue;
  eligibleTargets++;
  const choice = choosePrior(training);
  const base = predict(target, CURRENT_PRIOR);
  const saved = target.adjustedPoisson;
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
  const adaptive = predict(target, choice.prior);
  pairs.push({ record: target, base, adaptive, selectedPrior: choice.prior });
  priorCounts.set(choice.prior, (priorCounts.get(choice.prior) ?? 0) + 1);
}
function mean(values: number[]) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function metrics(key: 'brier1x2' | 'logLoss1x2' | 'over25' | 'btts' | 'homeMae' | 'awayMae', rows = pairs) {
  if (!rows.length) return null;
  const value = (pair: Pair, adaptive: boolean) => {
    const prediction = adaptive ? pair.adaptive : pair.base;
    const actual = pair.record.actualResult!;
    if (key === 'brier1x2') return brier(pair.record, prediction);
    if (key === 'logLoss1x2') {
      const p = [prediction.home / 100, prediction.draw / 100, prediction.away / 100][actualIndex(pair.record)];
      return -Math.log(Math.max(1e-6, p));
    }
    if (key === 'over25') return (prediction.over25 / 100 - (actual.totalGoals >= 3 ? 1 : 0)) ** 2;
    if (key === 'btts') return (prediction.btts / 100 - (actual.btts ? 1 : 0)) ** 2;
    if (key === 'homeMae') return Math.abs(prediction.lambdaHome - actual.homeGoals);
    return Math.abs(prediction.lambdaAway - actual.awayGoals);
  };
  const base = mean(rows.map((pair) => value(pair, false)));
  const adaptive = mean(rows.map((pair) => value(pair, true)));
  return { count: rows.length, currentPrior12: Number(base.toFixed(6)), adaptivePrior: Number(adaptive.toFixed(6)), improvement: Number((base - adaptive).toFixed(6)) };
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
function clusteredBootstrap(key: 'brier1x2' | 'logLoss1x2') {
  const clusters = [...new Set(pairs.map((pair) => `${pair.record.leagueSlug}:${isoWeek(pair.record.matchDate)}`))].sort();
  if (pairs.length < 60 || clusters.length < 30) return { sampleCount: pairs.length, leagueWeekClusters: clusters.length, assessment: 'Insufficient independent clusters' };
  const grouped = new Map(clusters.map((cluster) => [cluster,
    pairs.filter((pair) => `${pair.record.leagueSlug}:${isoWeek(pair.record.matchDate)}` === cluster)]));
  const diff = (pair: Pair) => key === 'brier1x2'
    ? brier(pair.record, pair.base) - brier(pair.record, pair.adaptive)
    : -Math.log(Math.max(1e-6, [pair.base.home, pair.base.draw, pair.base.away][actualIndex(pair.record)] / 100)) +
      Math.log(Math.max(1e-6, [pair.adaptive.home, pair.adaptive.draw, pair.adaptive.away][actualIndex(pair.record)] / 100));
  const values = pairs.map(diff);
  let seed = key === 'brier1x2' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const sample: Pair[] = [];
    for (let j = 0; j < clusters.length; j++) sample.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    const diffs = sample.map(diff);
    draws.push(mean(diffs));
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: pairs.length,
    leagueWeekClusters: clusters.length,
    meanImprovement: Number(mean(values).toFixed(6)),
    ci95: [Number(draws[74].toFixed(6)), Number(draws[2924].toFixed(6))],
    positiveFavorsAdaptive: true,
  };
}
const summary = {
  method: {
    name: 'Expanding-window adaptive shrinkage prior selection',
    candidates: CANDIDATES,
    training: 'At each target, choose from prior matches only; every training fixture completed at least six hours before target kickoff.',
    selection: `Minimum ${MIN_PRIOR_RECORDS} prior matches; switch from current prior 12 only when candidate training Brier advantage is at least ${MIN_BRIER_ADVANTAGE}.`,
    exclusions: 'Pre-kickoff historical records with full strength snapshots and no absence adjustment only.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples.',
    productionChanged: false,
  },
  sourceRecords: sourceRecords.length,
  eligibleTargets,
  parityVerifiedTargets: pairs.length,
  parityMismatches,
  selectedPriorCounts: Object.fromEntries([...priorCounts.entries()].sort((a, b) => a[0] - b[0])),
  metrics: {
    brier1x2: metrics('brier1x2'),
    logLoss1x2: metrics('logLoss1x2'),
    brierOver25: metrics('over25'),
    brierBtts: metrics('btts'),
    homeGoalsMae: metrics('homeMae'),
    awayGoalsMae: metrics('awayMae'),
  },
  pairedBootstrap: {
    brier1x2: clusteredBootstrap('brier1x2'),
    logLoss1x2: clusteredBootstrap('logLoss1x2'),
  },
  failures,
};
console.log('[ADAPTIVE_SHRINKAGE_WALK_FORWARD_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (pairs.length < 60) throw new Error(`Insufficient adaptive paired targets: ${pairs.length}`);
