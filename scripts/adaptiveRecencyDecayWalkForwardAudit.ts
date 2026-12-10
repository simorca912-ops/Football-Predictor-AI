import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction, computeTeamStrengths } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATES = [0.65, 0.72, 0.82, 0.90, 0.95, 0.98];
const CURRENT_DECAY = 0.82;
const MIN_TRAINING = 100;
const MIN_ADVANTAGE = 0.001;
const BUFFER_MS = 6 * 60 * 60 * 1000;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[ADAPTIVE_RECENCY_DATA]', JSON.stringify({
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

type Prediction = { home: number; draw: number; away: number; over25: number; btts: number; lambdaHome: number; lambdaAway: number };
type Row = { record: BacktestPredictionRecord; predictions: Map<number, Prediction> };
function predict(record: BacktestPredictionRecord, decay: number): Prediction {
  const snapshot = record.historicalSnapshot!;
  const strength = record.strengthSnapshot!;
  const homeMatches = snapshot.home.last5Matches;
  const awayMatches = snapshot.away.last5Matches;
  const home = computeTeamStrengths({
    last5Matches: homeMatches,
    venueMatchesLast5: homeMatches.filter((match) => match.isHome),
    seasonVenueSplit: snapshot.home.seasonHome,
    seasonOverallSplit: snapshot.home.seasonOverall,
    leagueAvgScoredForVenue: strength.leagueAvgHomeGoals,
    leagueAvgConcededForVenue: strength.leagueAvgAwayGoals,
    congestionPenaltyFactor: 1,
    venue: 'home',
    recencyDecay: decay,
  });
  const away = computeTeamStrengths({
    last5Matches: awayMatches,
    venueMatchesLast5: awayMatches.filter((match) => !match.isHome),
    seasonVenueSplit: snapshot.away.seasonAway,
    seasonOverallSplit: snapshot.away.seasonOverall,
    leagueAvgScoredForVenue: strength.leagueAvgAwayGoals,
    leagueAvgConcededForVenue: strength.leagueAvgHomeGoals,
    congestionPenaltyFactor: 1,
    venue: 'away',
    recencyDecay: decay,
  });
  const p = calculateShrunkPoissonPrediction({
    homeAttackStrength: home.rawAttackStrength,
    homeDefenseStrength: home.rawDefenseStrength,
    awayAttackStrength: away.rawAttackStrength,
    awayDefenseStrength: away.rawDefenseStrength,
    homeSampleMatches: strength.homeSampleMatches,
    awaySampleMatches: strength.awaySampleMatches,
    homeRank: strength.homeRank,
    awayRank: strength.awayRank,
    leagueSize: strength.leagueSize,
    leagueAvgHomeGoals: strength.leagueAvgHomeGoals,
    leagueAvgAwayGoals: strength.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: strength.usedLeagueBaselineFallback,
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
function brier(record: BacktestPredictionRecord, p: Prediction) {
  const probs = [p.home / 100, p.draw / 100, p.away / 100];
  const actual = outcomeIndex(record);
  return probs.reduce((sum, value, index) => sum + (value - (index === actual ? 1 : 0)) ** 2, 0);
}
function score(record: BacktestPredictionRecord, p: Prediction) {
  const actual = record.actualResult!;
  const probs = [p.home / 100, p.draw / 100, p.away / 100];
  const index = outcomeIndex(record);
  return {
    brier1x2: brier(record, p),
    logLoss1x2: -Math.log(Math.max(1e-6, probs[index])),
    accuracy: probs.indexOf(Math.max(...probs)) === index ? 1 : 0,
    brierOver25: (p.over25 / 100 - (actual.totalGoals >= 3 ? 1 : 0)) ** 2,
    brierBtts: (p.btts / 100 - (actual.btts ? 1 : 0)) ** 2,
    homeMae: Math.abs(p.lambdaHome - actual.homeGoals),
    awayMae: Math.abs(p.lambdaAway - actual.awayGoals),
  };
}
const rows: Row[] = [];
let parityMismatches = 0;
for (const record of records) {
  const predictions = new Map<number, Prediction>();
  for (const decay of CANDIDATES) predictions.set(decay, predict(record, decay));
  const baseline = predictions.get(CURRENT_DECAY)!;
  const saved = record.adjustedPoisson;
  const parity = Math.max(
    Math.abs(baseline.home - saved.homeWinProb),
    Math.abs(baseline.draw - saved.drawProb),
    Math.abs(baseline.away - saved.awayWinProb),
    Math.abs(baseline.over25 - saved.over25Prob),
    Math.abs(baseline.btts - saved.bttsYesProb),
    Math.abs(baseline.lambdaHome - saved.lambdaHome) * 100,
    Math.abs(baseline.lambdaAway - saved.lambdaAway) * 100,
  );
  if (parity > 0.15) { parityMismatches++; continue; }
  rows.push({ record, predictions });
}
const pairs: Array<Row & { selectedDecay: number }> = [];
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
  const ranking = CANDIDATES.map((decay) => ({
    decay,
    brier: training.reduce((sum, row) => sum + brier(row.record, row.predictions.get(decay)!), 0) / training.length,
  }));
  const baselineScore = ranking.find((item) => item.decay === CURRENT_DECAY)!.brier;
  const best = [...ranking].sort((a, b) => a.brier - b.brier)[0];
  const selectedDecay = baselineScore - best.brier >= MIN_ADVANTAGE ? best.decay : CURRENT_DECAY;
  pairs.push({ ...target, selectedDecay });
  counts.set(selectedDecay, (counts.get(selectedDecay) ?? 0) + 1);
}
function mean(values: number[]) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
function aggregate(adaptive: boolean) {
  if (!pairs.length) return null;
  const scores = pairs.map((row) => score(row.record, row.predictions.get(adaptive ? row.selectedDecay : CURRENT_DECAY)!));
  const avg = (key: keyof typeof scores[number]) => mean(scores.map((item) => item[key]));
  return {
    count: pairs.length,
    brier1x2: Number(avg('brier1x2').toFixed(6)),
    logLoss1x2: Number(avg('logLoss1x2').toFixed(6)),
    accuracyPct: Number((avg('accuracy') * 100).toFixed(3)),
    brierOver25: Number(avg('brierOver25').toFixed(6)),
    brierBtts: Number(avg('brierBtts').toFixed(6)),
    homeGoalsMae: Number(avg('homeMae').toFixed(6)),
    awayGoalsMae: Number(avg('awayMae').toFixed(6)),
  };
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
    const base = score(row.record, row.predictions.get(CURRENT_DECAY)!);
    const adaptive = score(row.record, row.predictions.get(row.selectedDecay)!);
    return key === 'brier1x2' ? base.brier1x2 - adaptive.brier1x2 : base.logLoss1x2 - adaptive.logLoss1x2;
  };
  const values = pairs.map(difference);
  let seed = key === 'brier1x2' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const sample: typeof pairs = [];
    for (let j = 0; j < clusters.length; j++) sample.push(...grouped.get(clusters[Math.floor(random() * clusters.length)])!);
    draws.push(mean(sample.map(difference)));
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
    name: 'Expanding-window adaptive recent-form decay',
    candidates: CANDIDATES,
    training: 'At each target, only earlier completed records with a six-hour buffer are eligible.',
    selection: `Minimum ${MIN_TRAINING} prior matches; switch from current 0.82 only if the best prior-only Brier advantage is at least ${MIN_ADVANTAGE}.`,
    reconstruction: 'Shared production computeTeamStrengths and calculateShrunkPoissonPrediction paths; current decay=0.82 parity checked.',
    uncertainty: '3,000 paired league-week cluster bootstrap resamples.',
    productionChanged: false,
  },
  sourceRecords: sourceRecords.length,
  parityEligibleRecords: rows.length,
  parityMismatches,
  eligibleTargets,
  pairedTargets: pairs.length,
  selectedDecayCounts: Object.fromEntries([...counts.entries()].sort((a, b) => a[0] - b[0])),
  currentDecayMetrics: aggregate(false),
  adaptiveDecayMetrics: aggregate(true),
  pairedBootstrap: {
    brier1x2: bootstrap('brier1x2'),
    logLoss1x2: bootstrap('logLoss1x2'),
  },
  failures,
};
console.log('[ADAPTIVE_RECENCY_DECAY_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (pairs.length < 60) throw new Error(`Insufficient adaptive recency targets: ${pairs.length}`);
