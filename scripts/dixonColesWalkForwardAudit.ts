import {
  getBacktestReport,
  runHistoricalWalkForwardBacktest,
} from '../server/footballData.ts';
import {
  calculateDixonColesMarketProbabilities,
  DIXON_COLES_MIN_LOW_SCORE_SAMPLE,
  DIXON_COLES_MIN_SAMPLE,
  estimateDixonColesRho,
  selectHistoricalDixonColesTrainingSamples,
} from '../src/shared/dixonColes.ts';

const leagues = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const failures: Array<{ league: string; error: string }> = [];

for (const league of leagues) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[DIXON_COLES_DATASET]', JSON.stringify({
      league,
      evaluatedFixtures: result.evaluatedFixtures,
      addedCount: result.addedCount,
      skippedDuplicateCount: result.skippedDuplicateCount,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push({ league, error: message });
    console.error('[DIXON_COLES_DATASET_FAILED]', JSON.stringify({ league, error: message }));
  }
}

const report = getBacktestReport({ origin: 'historical_walk_forward' });
const records = report.records
  .filter((record) =>
    record.recordOrigin === 'historical_walk_forward' &&
    record.status === 'completed' &&
    record.actualResult &&
    Number.isFinite(Date.parse(record.matchDate)) &&
    Number.isFinite(Date.parse(record.predictedAt))
  )
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate));

type Pair = {
  baseline: { brier1x2: number; logLoss1x2: number; brierOver25: number; brierBtts: number; hit1x2: number };
  dixonColes: { brier1x2: number; logLoss1x2: number; brierOver25: number; brierBtts: number; hit1x2: number };
  rho: number;
  trainingCount: number;
  lowScoreTrainingCount: number;
};

const byLeague: Array<Record<string, unknown>> = [];
const allPairs: Pair[] = [];

for (const league of leagues) {
  const leagueRecords = records.filter((record) => record.leagueSlug === league);
  const pairs: Pair[] = [];
  let targetsWithEnoughSamples = 0;
  let targetsWithEstimatedRho = 0;
  let maxTrainingCount = 0;

  for (const target of leagueRecords) {
    const kickoffMs = Date.parse(target.matchDate);
    const actual = target.actualResult;
    if (!actual) continue;

    const training = selectHistoricalDixonColesTrainingSamples(
      leagueRecords,
      league,
      kickoffMs,
      target.eventId
    );
    maxTrainingCount = Math.max(maxTrainingCount, training.length);
    const lowScoreTrainingCount = training.filter(
      (sample) => sample.homeGoals <= 1 && sample.awayGoals <= 1
    ).length;
    if (training.length < DIXON_COLES_MIN_SAMPLE ||
        lowScoreTrainingCount < DIXON_COLES_MIN_LOW_SCORE_SAMPLE) continue;
    targetsWithEnoughSamples++;

    const estimate = estimateDixonColesRho(
      training,
      target.adjustedPoisson.lambdaHome,
      target.adjustedPoisson.lambdaAway
    );
    if (!estimate) continue;
    targetsWithEstimatedRho++;

    const dc = calculateDixonColesMarketProbabilities(
      target.adjustedPoisson.lambdaHome,
      target.adjustedPoisson.lambdaAway,
      estimate.rho
    );
    if (!dc) continue;

    const base = target.adjustedPoisson;
    const actualIndex = actual.outcome === '1' ? 0 : actual.outcome === 'X' ? 1 : 2;
    const baselineVector = [base.homeWinProb, base.drawProb, base.awayWinProb].map((p) => p / 100);
    const dcVector = [dc.home, dc.draw, dc.away].map((p) => p / 100);
    const yOver25 = actual.totalGoals >= 3 ? 1 : 0;
    const yBtts = actual.btts ? 1 : 0;
    const brier = (vector: number[]) =>
      vector.reduce((sum, p, index) => sum + (p - (index === actualIndex ? 1 : 0)) ** 2, 0);
    const safeLogLoss = (vector: number[]) => -Math.log(Math.max(1e-6, vector[actualIndex]));
    const baselineOver = base.over25Prob / 100;
    const baselineBtts = base.bttsYesProb / 100;
    const dcOver = dc.o25 / 100;
    const dcBtts = dc.btts / 100;

    pairs.push({
      baseline: {
        brier1x2: brier(baselineVector),
        logLoss1x2: safeLogLoss(baselineVector),
        brierOver25: (baselineOver - yOver25) ** 2,
        brierBtts: (baselineBtts - yBtts) ** 2,
        hit1x2: baselineVector.indexOf(Math.max(...baselineVector)) === actualIndex ? 1 : 0,
      },
      dixonColes: {
        brier1x2: brier(dcVector),
        logLoss1x2: safeLogLoss(dcVector),
        brierOver25: (dcOver - yOver25) ** 2,
        brierBtts: (dcBtts - yBtts) ** 2,
        hit1x2: dcVector.indexOf(Math.max(...dcVector)) === actualIndex ? 1 : 0,
      },
      rho: estimate.rho,
      trainingCount: estimate.sampleSize,
      lowScoreTrainingCount: estimate.lowScoreSampleSize,
    });
  }

  allPairs.push(...pairs);
  const mean = (values: number[]) => values.length
    ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(5))
    : null;
  byLeague.push({
    league,
    completedHistoricalRecords: leagueRecords.length,
    targetsWithAtLeast60And20Samples: targetsWithEnoughSamples,
    targetsWithNonZeroEstimatedRho: targetsWithEstimatedRho,
    evaluablePairedTargets: pairs.length,
    maxPriorTrainingSamples: maxTrainingCount,
    averageRho: mean(pairs.map((pair) => pair.rho)),
    poisson: {
      brier1x2: mean(pairs.map((pair) => pair.baseline.brier1x2)),
      logLoss1x2: mean(pairs.map((pair) => pair.baseline.logLoss1x2)),
      brierOver25: mean(pairs.map((pair) => pair.baseline.brierOver25)),
      brierBtts: mean(pairs.map((pair) => pair.baseline.brierBtts)),
      accuracy1x2Pct: mean(pairs.map((pair) => pair.baseline.hit1x2 * 100)),
    },
    dixonColes: {
      brier1x2: mean(pairs.map((pair) => pair.dixonColes.brier1x2)),
      logLoss1x2: mean(pairs.map((pair) => pair.dixonColes.logLoss1x2)),
      brierOver25: mean(pairs.map((pair) => pair.dixonColes.brierOver25)),
      brierBtts: mean(pairs.map((pair) => pair.dixonColes.brierBtts)),
      accuracy1x2Pct: mean(pairs.map((pair) => pair.dixonColes.hit1x2 * 100)),
    },
  });
}

function pairedBootstrap(
  pairs: Pair[],
  metric: 'brier1x2' | 'logLoss1x2' | 'brierOver25' | 'brierBtts'
) {
  if (pairs.length < 30) return { sampleCount: pairs.length, assessment: 'عينة غير كافية للاستدلال الإحصائي' };
  const values = pairs.map((pair) => pair.baseline[metric] - pair.dixonColes[metric]);
  let seed = 0x2a91f03d;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: number[] = [];
  for (let iteration = 0; iteration < 3000; iteration++) {
    let total = 0;
    for (let index = 0; index < values.length; index++) {
      total += values[Math.floor(random() * values.length)];
    }
    draws.push(total / values.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: pairs.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [
      Number(draws[Math.floor(draws.length * 0.025)].toFixed(6)),
      Number(draws[Math.floor(draws.length * 0.975)].toFixed(6)),
    ],
    interpretation: 'Positive improvement favors Dixon-Coles; the 95% interval must exclude zero to support a directional improvement.',
  };
}

const summary = {
  methodology: {
    training: 'Same-league historical walk-forward records only; each prior fixture is admitted after kickoff + six hours.',
    target: 'Target fixture excluded; its saved prediction must be pre-kickoff.',
    estimator: 'Rho estimated separately for every target using only eligible prior fixtures.',
    minimum: { totalSamples: DIXON_COLES_MIN_SAMPLE, lowScoreSamples: DIXON_COLES_MIN_LOW_SCORE_SAMPLE },
    comparison: 'Paired on exactly the same targets where a non-zero Dixon-Coles estimate and valid market distribution exist.',
    poissonEngineChanged: false,
  },
  historicalRecords: records.length,
  pairedTargets: allPairs.length,
  perLeague: byLeague,
  pairedBootstrap: {
    resamples: 3000,
    brier1x2: pairedBootstrap(allPairs, 'brier1x2'),
    logLoss1x2: pairedBootstrap(allPairs, 'logLoss1x2'),
    brierOver25: pairedBootstrap(allPairs, 'brierOver25'),
    brierBtts: pairedBootstrap(allPairs, 'brierBtts'),
  },
  failures,
};
console.log('[DIXON_COLES_WALK_FORWARD_SUMMARY]', JSON.stringify(summary, null, 2));

if (failures.length === leagues.length) {
  throw new Error('Historical data provider failed for every requested league.');
}
if (allPairs.length === 0) {
  throw new Error('No eligible paired Dixon-Coles targets; inspect historical coverage and minimum-sample gates.');
}
