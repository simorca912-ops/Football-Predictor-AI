import {
  getBacktestReport,
  runHistoricalWalkForwardBacktest,
} from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';


const shrinkagePriors = [0, 2, 4, 6, 8, 12, 16, 24];

function scoreRecords(records: typeof report.records, priorMatches: number) {
  const scored = records.map((record) => {
    const snapshot = record.strengthSnapshot;
    const actual = record.actualResult;
    if (!snapshot || !actual) return null;
    const { poisson } = calculateShrunkPoissonPrediction({
      homeAttackStrength: snapshot.homeAttackStrength,
      homeDefenseStrength: snapshot.homeDefenseStrength,
      awayAttackStrength: snapshot.awayAttackStrength,
      awayDefenseStrength: snapshot.awayDefenseStrength,
      homeSampleMatches: snapshot.homeSampleMatches,
      awaySampleMatches: snapshot.awaySampleMatches,
      homeRank: snapshot.homeRank,
      awayRank: snapshot.awayRank,
      leagueSize: snapshot.leagueSize,
      leagueAvgHomeGoals: snapshot.leagueAvgHomeGoals,
      leagueAvgAwayGoals: snapshot.leagueAvgAwayGoals,
      usedLeagueBaselineFallback: snapshot.usedLeagueBaselineFallback,
      priorMatches,
    });
    const yHome = actual.outcome === '1' ? 1 : 0;
    const yDraw = actual.outcome === 'X' ? 1 : 0;
    const yAway = actual.outcome === '2' ? 1 : 0;
    const pHome = poisson.homeWinProb / 100;
    const pDraw = poisson.drawProb / 100;
    const pAway = poisson.awayWinProb / 100;
    const pOver25 = poisson.over25Prob / 100;
    const pBtts = poisson.bttsYesProb / 100;
    const yOver25 = actual.totalGoals >= 3 ? 1 : 0;
    const yBtts = actual.btts ? 1 : 0;
    const actualProbability = actual.outcome === '1' ? pHome : actual.outcome === 'X' ? pDraw : pAway;
    return {
      hit1X2: (pHome >= pDraw && pHome >= pAway ? '1' : pDraw >= pAway ? 'X' : '2') === actual.outcome,
      brier1X2: (pHome - yHome) ** 2 + (pDraw - yDraw) ** 2 + (pAway - yAway) ** 2,
      logLoss1X2: -Math.log(Math.max(1e-6, actualProbability)),
      brierOver25: (pOver25 - yOver25) ** 2,
      brierBtts: (pBtts - yBtts) ** 2,
      homeLambdaError: Math.abs(poisson.lambdaHome - actual.homeGoals),
      awayLambdaError: Math.abs(poisson.lambdaAway - actual.awayGoals),
      lambdaHome: poisson.lambdaHome,
      lambdaAway: poisson.lambdaAway,
      homeWinPct: poisson.homeWinProb,
      drawPct: poisson.drawProb,
      awayWinPct: poisson.awayWinProb,
      over25Pct: poisson.over25Prob,
      bttsPct: poisson.bttsYesProb,
      highConfidence: [
        { key: 'home_win', p: poisson.homeWinProb, hit: yHome === 1 },
        { key: 'away_win', p: poisson.awayWinProb, hit: yAway === 1 },
        { key: 'over25', p: poisson.over25Prob, hit: yOver25 === 1 },
        { key: 'btts', p: poisson.bttsYesProb, hit: yBtts === 1 },
      ].filter((item) => item.p >= 80),
    };
  }).filter((item): item is NonNullable<typeof item> => item !== null);

  const mean = (key: 'brier1X2' | 'logLoss1X2' | 'brierOver25' | 'brierBtts' | 'homeLambdaError' | 'awayLambdaError' | 'lambdaHome' | 'lambdaAway' | 'homeWinPct' | 'drawPct' | 'awayWinPct' | 'over25Pct' | 'bttsPct') =>
    scored.length > 0 ? Number((scored.reduce((sum, item) => sum + item[key], 0) / scored.length).toFixed(4)) : null;
  return {
    sampleCount: scored.length,
    accuracy1X2Pct: scored.length > 0 ? Number((scored.filter((item) => item.hit1X2).length / scored.length * 100).toFixed(1)) : null,
    avgBrier1X2: mean('brier1X2'),
    avgLogLoss1X2: mean('logLoss1X2'),
    avgBrierOver25: mean('brierOver25'),
    avgBrierBtts: mean('brierBtts'),
    homeLambdaMAE: mean('homeLambdaError'),
    awayLambdaMAE: mean('awayLambdaError'),
    averagePredictions: {
      lambdaHome: mean('lambdaHome'),
      lambdaAway: mean('lambdaAway'),
      homeWinPct: mean('homeWinPct'),
      drawPct: mean('drawPct'),
      awayWinPct: mean('awayWinPct'),
      over25Pct: mean('over25Pct'),
      bttsPct: mean('bttsPct'),
    },
    compositeBrier: scored.length > 0
      ? Number((scored.reduce((sum, item) => sum + (item.brier1X2 + item.brierOver25 + item.brierBtts) / 3, 0) / scored.length).toFixed(5))
      : null,
    highConfidenceByMarket: ['home_win', 'away_win', 'over25', 'btts'].map((key) => {
      const entries = scored.flatMap((item) => item.highConfidence).filter((item) => item.key === key);
      return {
        market: key,
        count: entries.length,
        averagePredictedPct: entries.length > 0 ? Number((entries.reduce((sum, item) => sum + item.p, 0) / entries.length).toFixed(1)) : null,
        observedHitPct: entries.length > 0 ? Number((entries.filter((item) => item.hit).length / entries.length * 100).toFixed(1)) : null,
      };
    }),
  };
}

const leagues = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const failures: Array<{ league: string; error: string }> = [];

for (const league of leagues) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[MODEL_AUDIT_LEAGUE]', JSON.stringify({
      league,
      evaluatedFixtures: result.evaluatedFixtures,
      addedCount: result.addedCount,
      skippedDuplicateCount: result.skippedDuplicateCount,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push({ league, error: message });
    console.error('[MODEL_AUDIT_LEAGUE_FAILED]', JSON.stringify({ league, error: message }));
  }
}

const report = getBacktestReport({ origin: 'historical_walk_forward' });
const chronological = report.records
  .filter((record) => record.status === 'completed' && record.actualResult && record.strengthSnapshot)
  .sort((a, b) => new Date(a.matchDate).getTime() - new Date(b.matchDate).getTime());
const splitIndex = Math.max(1, Math.floor(chronological.length * 0.7));
const trainingRecords = chronological.slice(0, splitIndex);
const holdoutRecords = chronological.slice(splitIndex);
const trainingScores = shrinkagePriors.map((priorMatches) => ({
  priorMatches,
  metrics: scoreRecords(trainingRecords, priorMatches),
}));
const selectedShrinkage = trainingScores
  .filter((candidate) => candidate.metrics.compositeBrier !== null)
  .sort((a, b) => (a.metrics.compositeBrier ?? Infinity) - (b.metrics.compositeBrier ?? Infinity))[0];
const baselineHoldout = scoreRecords(holdoutRecords, 0);
const selectedHoldout = selectedShrinkage
  ? scoreRecords(holdoutRecords, selectedShrinkage.priorMatches)
  : null;

function pairedHoldoutComparison(records: typeof report.records, candidatePrior: number) {
  const pairs = records.flatMap((record) => {
    const snapshot = record.strengthSnapshot;
    const actual = record.actualResult;
    if (!snapshot || !actual) return [];
    const score = (priorMatches: number) => {
      const { poisson } = calculateShrunkPoissonPrediction({
        homeAttackStrength: snapshot.homeAttackStrength,
        homeDefenseStrength: snapshot.homeDefenseStrength,
        awayAttackStrength: snapshot.awayAttackStrength,
        awayDefenseStrength: snapshot.awayDefenseStrength,
        homeSampleMatches: snapshot.homeSampleMatches,
        awaySampleMatches: snapshot.awaySampleMatches,
        homeRank: snapshot.homeRank,
        awayRank: snapshot.awayRank,
        leagueSize: snapshot.leagueSize,
        leagueAvgHomeGoals: snapshot.leagueAvgHomeGoals,
        leagueAvgAwayGoals: snapshot.leagueAvgAwayGoals,
        usedLeagueBaselineFallback: snapshot.usedLeagueBaselineFallback,
        priorMatches,
      });
      const probabilities = [poisson.homeWinProb, poisson.drawProb, poisson.awayWinProb].map((p) => p / 100);
      const actualIndex = actual.outcome === '1' ? 0 : actual.outcome === 'X' ? 1 : 2;
      const actualProbability = Math.max(1e-6, probabilities[actualIndex]);
      return {
        hit: probabilities.indexOf(Math.max(...probabilities)) === actualIndex ? 1 : 0,
        brier: probabilities.reduce((sum, p, index) => sum + (p - (index === actualIndex ? 1 : 0)) ** 2, 0),
        logLoss: -Math.log(actualProbability),
        homeMae: Math.abs(poisson.lambdaHome - actual.homeGoals),
        awayMae: Math.abs(poisson.lambdaAway - actual.awayGoals),
      };
    };
    return [{ baseline: score(0), candidate: score(candidatePrior) }];
  });

  if (pairs.length < 30) return { sampleCount: pairs.length, assessment: 'عينة غير كافية لاختبار الدلالة' };
  let seed = 0x71c3a5d9;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const metricKeys = ['accuracy', 'brier', 'logLoss', 'homeMae', 'awayMae'] as const;
  const differences = (key: typeof metricKeys[number]) => pairs.map(({ baseline, candidate }) => {
    if (key === 'accuracy') return candidate.hit - baseline.hit;
    if (key === 'brier') return baseline.brier - candidate.brier;
    if (key === 'logLoss') return baseline.logLoss - candidate.logLoss;
    if (key === 'homeMae') return baseline.homeMae - candidate.homeMae;
    return baseline.awayMae - candidate.awayMae;
  });
  const bootstrap = (values: number[]) => {
    const draws: number[] = [];
    for (let iteration = 0; iteration < 2000; iteration++) {
      let total = 0;
      for (let i = 0; i < values.length; i++) total += values[Math.floor(random() * values.length)];
      draws.push(total / values.length);
    }
    draws.sort((a, b) => a - b);
    return {
      meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(5)),
      ci95: [Number(draws[Math.floor(draws.length * 0.025)].toFixed(5)), Number(draws[Math.floor(draws.length * 0.975)].toFixed(5))],
    };
  };
  const metrics = Object.fromEntries(metricKeys.map((key) => [key, bootstrap(differences(key))]));
  const significantMetrics = metricKeys.filter((key) => metrics[key].ci95[0] > 0);
  return {
    sampleCount: pairs.length,
    comparison: `prior=${candidatePrior} selected on chronological training only versus prior=0 baseline`,
    bootstrapResamples: 2000,
    interpretation: 'positive improvement favors selected shrinkage; 95% CI lower bound above zero indicates evidence of improvement for that metric',
    metrics,
    significantMetrics,
  };
}
const selectedPriorHoldoutSignificance = selectedShrinkage
  ? pairedHoldoutComparison(holdoutRecords, selectedShrinkage.priorMatches)
  : null;

const summary = {
  totalRecords: report.totalRecords,
  completedCount: report.completedCount,
  accuracy1X2Pct: report.accuracy1X2Pct,
  avgBrierScore1X2: report.avgBrierScore1X2,
  avgLogLoss1X2: report.avgLogLoss1X2,
  avgBrierOver25: report.avgBrierOver25,
  avgBrierBtts: report.avgBrierBtts,
  homeLambdaMAE: report.homeLambdaMAE,
  awayLambdaMAE: report.awayLambdaMAE,
  calibrationByMarket: report.calibrationByMarket.map((market) => ({
    market: market.labelAr,
    buckets: market.buckets
      .filter((bucket) => bucket.sampleCount > 0)
      .map((bucket) => ({
        range: `${bucket.lowerBoundPct}-${bucket.upperBoundPct}%`,
        n: bucket.sampleCount,
        predicted: bucket.averagePredictedPct,
        observed: bucket.observedHitPct,
      })),
  })),
  shrinkageValidation: {
    method: 'sample-size-aware shrinkage toward neutral team strength (1.0)',
    trainingCount: trainingRecords.length,
    holdoutCount: holdoutRecords.length,
    selectedPriorMatches: selectedShrinkage?.priorMatches ?? null,
    trainingScores,
    baselineHoldout,
    selectedShrinkageHoldout: selectedHoldout,
    selectedPriorHoldoutSignificance,
  },
  failures,
};
console.log('[MODEL_AUDIT_SUMMARY]', JSON.stringify(summary, null, 2));

if (report.completedCount < 60) {
  throw new Error(
    `Insufficient independent historical sample: ${report.completedCount} completed fixtures; at least 60 are required.`
  );
}
if (failures.length === leagues.length) {
  throw new Error('Historical data provider failed for every requested league.');
}
