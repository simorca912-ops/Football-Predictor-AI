import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction, computeTeamStrengths } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const CANDIDATE_DECAYS = [0.65, 0.72, 0.82, 0.90, 0.95, 0.98];
const CURRENT_DECAY = 0.82;
const TRAINING_FRACTION = 0.60;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[RECENCY_DECAY_DATA]', JSON.stringify({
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
type Evaluated = { record: BacktestPredictionRecord; predictions: Map<number, Prediction> };
function predict(record: BacktestPredictionRecord, decay: number): Prediction {
  const snapshot = record.historicalSnapshot!;
  const strength = record.strengthSnapshot!;
  const homeMatches = snapshot.home.last5Matches;
  const awayMatches = snapshot.away.last5Matches;
  const homeStrength = computeTeamStrengths({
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
  const awayStrength = computeTeamStrengths({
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
  const poisson = calculateShrunkPoissonPrediction({
    homeAttackStrength: homeStrength.rawAttackStrength,
    homeDefenseStrength: homeStrength.rawDefenseStrength,
    awayAttackStrength: awayStrength.rawAttackStrength,
    awayDefenseStrength: awayStrength.rawDefenseStrength,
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
    home: poisson.homeWinProb,
    draw: poisson.drawProb,
    away: poisson.awayWinProb,
    over25: poisson.over25Prob,
    btts: poisson.bttsYesProb,
    lambdaHome: poisson.lambdaHome,
    lambdaAway: poisson.lambdaAway,
  };
}
function outcomeIndex(record: BacktestPredictionRecord) {
  return record.actualResult!.outcome === '1' ? 0 : record.actualResult!.outcome === 'X' ? 1 : 2;
}
function rowMetrics(record: BacktestPredictionRecord, prediction: Prediction) {
  const actual = record.actualResult!;
  const probs = [prediction.home / 100, prediction.draw / 100, prediction.away / 100];
  const actualIndex = outcomeIndex(record);
  return {
    brier1x2: probs.reduce((sum, value, index) => sum + (value - (index === actualIndex ? 1 : 0)) ** 2, 0),
    logLoss1x2: -Math.log(Math.max(1e-6, probs[actualIndex])),
    accuracy: probs.indexOf(Math.max(...probs)) === actualIndex ? 1 : 0,
    brierOver25: (prediction.over25 / 100 - (actual.totalGoals >= 3 ? 1 : 0)) ** 2,
    brierBtts: (prediction.btts / 100 - (actual.btts ? 1 : 0)) ** 2,
    homeMae: Math.abs(prediction.lambdaHome - actual.homeGoals),
    awayMae: Math.abs(prediction.lambdaAway - actual.awayGoals),
  };
}
function aggregate(rows: Evaluated[], decay: number) {
  if (!rows.length) return null;
  const scores = rows.map((row) => rowMetrics(row.record, row.predictions.get(decay)!));
  const mean = (key: keyof typeof scores[number]) => scores.reduce((sum, score) => sum + score[key], 0) / scores.length;
  return {
    count: rows.length,
    brier1x2: Number(mean('brier1x2').toFixed(6)),
    logLoss1x2: Number(mean('logLoss1x2').toFixed(6)),
    accuracyPct: Number((mean('accuracy') * 100).toFixed(3)),
    brierOver25: Number(mean('brierOver25').toFixed(6)),
    brierBtts: Number(mean('brierBtts').toFixed(6)),
    homeGoalsMae: Number(mean('homeMae').toFixed(6)),
    awayGoalsMae: Number(mean('awayMae').toFixed(6)),
  };
}
const evaluated: Evaluated[] = [];
let parityMismatches = 0;
let maxBaselineDelta = 0;
for (const record of records) {
  const predictions = new Map<number, Prediction>();
  for (const decay of CANDIDATE_DECAYS) predictions.set(decay, predict(record, decay));
  const base = predictions.get(CURRENT_DECAY)!;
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
  maxBaselineDelta = Math.max(maxBaselineDelta, parity);
  if (parity > 0.15) { parityMismatches++; continue; }
  evaluated.push({ record, predictions });
}
const split = Math.floor(evaluated.length * TRAINING_FRACTION);
const training = evaluated.slice(0, split);
const holdout = evaluated.slice(split);
const trainingRanking = CANDIDATE_DECAYS.map((decay) => ({ decay, metrics: aggregate(training, decay) }))
  .sort((a, b) => (a.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY) - (b.metrics?.brier1x2 ?? Number.POSITIVE_INFINITY));
const selectedDecay = trainingRanking[0]?.decay ?? CURRENT_DECAY;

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
    const base = rowMetrics(row.record, row.predictions.get(CURRENT_DECAY)!);
    const candidate = rowMetrics(row.record, row.predictions.get(selectedDecay)!);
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
    positiveFavorsSelectedDecay: true,
  };
}
const summary = {
  method: {
    name: 'Chronological tuning of the existing recent-form exponential decay',
    candidates: CANDIDATE_DECAYS,
    selection: 'Choose the lowest 1X2 Brier decay on the earliest 60% only; evaluate on the latest 40%.',
    reconstruction: 'Rebuild saved pre-kickoff team strengths using the shared production computeTeamStrengths path; decay=0.82 must reproduce saved predictions within 0.15 probability points.',
    adjustment: 'Only exponential recency decay changes; season/venue blending, opponent strength, xG availability, rank, shrinkage prior, and Poisson distribution remain unchanged.',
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
  selectedDecay,
  holdoutCandidateScores: CANDIDATE_DECAYS.map((decay) => ({ decay, metrics: aggregate(holdout, decay) })),
  selectedVsCurrentDecay: {
    brier1x2: bootstrap('brier1x2'),
    logLoss1x2: bootstrap('logLoss1x2'),
  },
  failures,
};
console.log('[RECENCY_DECAY_WALK_FORWARD_SUMMARY]', JSON.stringify(summary, null, 2));
if (failures.length === LEAGUES.length) throw new Error('Historical data provider failed for all leagues.');
if (evaluated.length < 100 || holdout.length < 30) throw new Error('Insufficient parity-verified recency-decay records.');
