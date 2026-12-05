import {
  getBacktestReport,
  runHistoricalWalkForwardBacktest,
} from '../server/footballData.ts';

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
