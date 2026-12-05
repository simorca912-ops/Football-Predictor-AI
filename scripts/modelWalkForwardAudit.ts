import {
  getBacktestReport,
  runHistoricalWalkForwardBacktest,
} from '../server/footballData.ts';
import { applyLeagueRankAdjustment, calculatePoissonPrediction, shrinkTeamStrength } from '../src/shared/poisson.ts';


const shrinkagePriors = [0, 2, 4, 6, 8, 12, 16, 24];

function scoreRecords(records: typeof report.records, priorMatches: number) {
  const scored = records.map((record) => {
    const snapshot = record.strengthSnapshot;
    const actual = record.actualResult;
    if (!snapshot || !actual) return null;
    const homeRankAdjusted = applyLeagueRankAdjustment({
      attackStrength: shrinkTeamStrength(snapshot.homeAttackStrength, snapshot.homeSampleMatches, priorMatches),
      defenseStrength: shrinkTeamStrength(snapshot.homeDefenseStrength, snapshot.homeSampleMatches, priorMatches),
      teamRank: snapshot.homeRank,
      opponentRank: snapshot.awayRank,
      leagueSize: snapshot.leagueSize,
    });
    const awayRankAdjusted = applyLeagueRankAdjustment({
      attackStrength: shrinkTeamStrength(snapshot.awayAttackStrength, snapshot.awaySampleMatches, priorMatches),
      defenseStrength: shrinkTeamStrength(snapshot.awayDefenseStrength, snapshot.awaySampleMatches, priorMatches),
      teamRank: snapshot.awayRank,
      opponentRank: snapshot.homeRank,
      leagueSize: snapshot.leagueSize,
    });
    const poisson = calculatePoissonPrediction({
      homeAttackStrength: homeRankAdjusted.attackStrength,
      homeDefenseStrength: homeRankAdjusted.defenseStrength,
      awayAttackStrength: awayRankAdjusted.attackStrength,
      awayDefenseStrength: awayRankAdjusted.defenseStrength,
      leagueAvgHomeGoals: snapshot.leagueAvgHomeGoals,
      leagueAvgAwayGoals: snapshot.leagueAvgAwayGoals,
      usedLeagueBaselineFallback: snapshot.usedLeagueBaselineFallback,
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

const leagues = ['eng.1', 'esp.1', 'ger.1'];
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
