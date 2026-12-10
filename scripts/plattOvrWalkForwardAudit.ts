import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import {
  applyPlattOvr1X2,
  fitPlattOvr1X2,
  type PlattOvr1X2Sample,
} from '../src/shared/probabilityCalibration.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const COMPLETION_BUFFER_MS = 6 * 60 * 60 * 1000;
const failures: Array<{ league: string; error: string }> = [];

for (const league of LEAGUES) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[PLATT_WALK_FORWARD_DATA]', JSON.stringify({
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
    record.actualResult &&
    Number.isFinite(Date.parse(record.matchDate)) &&
    Number.isFinite(Date.parse(record.predictedAt)) &&
    Date.parse(record.predictedAt) < Date.parse(record.matchDate) &&
    [record.adjustedPoisson.homeWinProb, record.adjustedPoisson.drawProb, record.adjustedPoisson.awayWinProb]
      .every((p) => Number.isFinite(p) && p >= 0 && p <= 100)
  )
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate));

function asTrainingSample(record: BacktestPredictionRecord): PlattOvr1X2Sample | null {
  const actual = record.actualResult;
  if (!actual || !['1', 'X', '2'].includes(actual.outcome)) return null;
  const probabilities = [
    record.adjustedPoisson.homeWinProb,
    record.adjustedPoisson.drawProb,
    record.adjustedPoisson.awayWinProb,
  ];
  const sum = probabilities.reduce((total, p) => total + p, 0);
  if (!Number.isFinite(sum) || sum <= 0) return null;
  return {
    probabilities: probabilities.map((p) => p / sum) as [number, number, number],
    outcome: actual.outcome,
  };
}

function eligiblePriorRecords(target: BacktestPredictionRecord): BacktestPredictionRecord[] {
  const targetKickoff = Date.parse(target.matchDate);
  return records.filter((record) =>
    record.leagueSlug === target.leagueSlug &&
    record.eventId !== target.eventId &&
    Date.parse(record.matchDate) + COMPLETION_BUFFER_MS <= targetKickoff &&
    Date.parse(record.predictedAt) < Date.parse(record.matchDate)
  );
}

type ScorePair = {
  poissonBrier: number;
  plattBrier: number;
  poissonLogLoss: number;
  plattLogLoss: number;
  poissonHit: number;
  plattHit: number;
};

const perLeague: Array<Record<string, unknown>> = [];
const allPairs: ScorePair[] = [];
const pooledPairs: ScorePair[] = [];
type TemperaturePair = { poissonBrier: number; calibratedBrier: number; poissonLogLoss: number; calibratedLogLoss: number; poissonHit: number; calibratedHit: number };
const temperaturePairs: TemperaturePair[] = [];
let pooledEligibleTargets = 0;
let pooledFitTargets = 0;
let pooledMaxClassCounts = { '1': 0, X: 0, '2': 0 };

function eligiblePooledPriorRecords(target: BacktestPredictionRecord): BacktestPredictionRecord[] {
  const targetKickoff = Date.parse(target.matchDate);
  return records.filter((record) =>
    record.eventId !== target.eventId &&
    Date.parse(record.matchDate) + COMPLETION_BUFFER_MS <= targetKickoff &&
    Date.parse(record.predictedAt) < Date.parse(record.matchDate)
  );
}

function applyTemperature(probabilities: [number, number, number], temperature: number): [number, number, number] {
  const weights = probabilities.map((p) => Math.exp(Math.log(Math.max(1e-6, p)) / temperature));
  const total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map((value) => value / total) as [number, number, number];
}

function fitTemperature(samples: PlattOvr1X2Sample[]): number {
  let bestTemperature = 1;
  let bestLoss = Number.POSITIVE_INFINITY;
  for (let step = 50; step <= 250; step += 1) {
    const temperature = step / 100;
    let loss = 0;
    for (const sample of samples) {
      const index = sample.outcome === '1' ? 0 : sample.outcome === 'X' ? 1 : 2;
      loss -= Math.log(Math.max(1e-6, applyTemperature(sample.probabilities, temperature)[index]));
    }
    if (loss < bestLoss) {
      bestLoss = loss;
      bestTemperature = temperature;
    }
  }
  return bestTemperature;
}

for (const target of records) {
  const prior = eligiblePooledPriorRecords(target);
  const samples = prior.flatMap((record) => {
    const sample = asTrainingSample(record);
    return sample ? [sample] : [];
  });
  const classCounts = {
    '1': samples.filter((sample) => sample.outcome === '1').length,
    X: samples.filter((sample) => sample.outcome === 'X').length,
    '2': samples.filter((sample) => sample.outcome === '2').length,
  };
  pooledMaxClassCounts = {
    '1': Math.max(pooledMaxClassCounts['1'], classCounts['1']),
    X: Math.max(pooledMaxClassCounts.X, classCounts.X),
    '2': Math.max(pooledMaxClassCounts['2'], classCounts['2']),
  };
  if (classCounts['1'] < 40 || classCounts.X < 40 || classCounts['2'] < 40) continue;
  pooledEligibleTargets++;
  const model = fitPlattOvr1X2(samples);
  if (!model) continue;
  pooledFitTargets++;
  const temperature = fitTemperature(samples);
  const actual = target.actualResult;
  if (!actual) continue;
  const raw = [
    target.adjustedPoisson.homeWinProb / 100,
    target.adjustedPoisson.drawProb / 100,
    target.adjustedPoisson.awayWinProb / 100,
  ] as [number, number, number];
  const sum = raw.reduce((total, p) => total + p, 0);
  if (sum <= 0 || !Number.isFinite(sum)) continue;
  const baseline = raw.map((p) => p / sum) as [number, number, number];
  const calibrated = applyPlattOvr1X2(baseline, model);
  const temperatureCalibrated = applyTemperature(baseline, temperature);
  const actualIndex = actual.outcome === '1' ? 0 : actual.outcome === 'X' ? 1 : 2;
  const oneHot = [0, 1, 2].map((index) => index === actualIndex ? 1 : 0);
  const brier = (probabilities: number[]) =>
    probabilities.reduce((total, p, index) => total + (p - oneHot[index]) ** 2, 0);
  const logLoss = (probabilities: number[]) => -Math.log(Math.max(1e-6, probabilities[actualIndex]));
  pooledPairs.push({
    poissonBrier: brier(baseline),
    plattBrier: brier(calibrated),
    poissonLogLoss: logLoss(baseline),
    plattLogLoss: logLoss(calibrated),
    poissonHit: baseline.indexOf(Math.max(...baseline)) === actualIndex ? 1 : 0,
    plattHit: calibrated.indexOf(Math.max(...calibrated)) === actualIndex ? 1 : 0,
  });
  temperaturePairs.push({
    poissonBrier: brier(baseline),
    calibratedBrier: brier(temperatureCalibrated),
    poissonLogLoss: logLoss(baseline),
    calibratedLogLoss: logLoss(temperatureCalibrated),
    poissonHit: baseline.indexOf(Math.max(...baseline)) === actualIndex ? 1 : 0,
    calibratedHit: temperatureCalibrated.indexOf(Math.max(...temperatureCalibrated)) === actualIndex ? 1 : 0,
  });
}

for (const league of LEAGUES) {
  const targets = records.filter((record) => record.leagueSlug === league);
  const pairs: ScorePair[] = [];
  let maxTraining = 0;
  let eligibleTargets = 0;
  let fitTargets = 0;
  const classTrainingCounts = { '1': 0, X: 0, '2': 0 };

  for (const target of targets) {
    const prior = eligiblePriorRecords(target);
    maxTraining = Math.max(maxTraining, prior.length);
    const samples = prior.flatMap((record) => {
      const sample = asTrainingSample(record);
      return sample ? [sample] : [];
    });
    const classCounts = {
      '1': samples.filter((sample) => sample.outcome === '1').length,
      X: samples.filter((sample) => sample.outcome === 'X').length,
      '2': samples.filter((sample) => sample.outcome === '2').length,
    };
    if (classCounts['1'] < 40 || classCounts.X < 40 || classCounts['2'] < 40) continue;
    eligibleTargets++;
    const model = fitPlattOvr1X2(samples);
    if (!model) continue;
    fitTargets++;

    const actual = target.actualResult;
    if (!actual) continue;
    const raw = [
      target.adjustedPoisson.homeWinProb / 100,
      target.adjustedPoisson.drawProb / 100,
      target.adjustedPoisson.awayWinProb / 100,
    ] as [number, number, number];
    const sum = raw.reduce((total, p) => total + p, 0);
    if (sum <= 0 || !Number.isFinite(sum)) continue;
    const baseline = raw.map((p) => p / sum) as [number, number, number];
    const calibrated = applyPlattOvr1X2(baseline, model);
    const actualIndex = actual.outcome === '1' ? 0 : actual.outcome === 'X' ? 1 : 2;
    const oneHot = [0, 1, 2].map((index) => index === actualIndex ? 1 : 0);
    const brier = (probabilities: number[]) =>
      probabilities.reduce((total, p, index) => total + (p - oneHot[index]) ** 2, 0);
    const logLoss = (probabilities: number[]) => -Math.log(Math.max(1e-6, probabilities[actualIndex]));
    pairs.push({
      poissonBrier: brier(baseline),
      plattBrier: brier(calibrated),
      poissonLogLoss: logLoss(baseline),
      plattLogLoss: logLoss(calibrated),
      poissonHit: baseline.indexOf(Math.max(...baseline)) === actualIndex ? 1 : 0,
      plattHit: calibrated.indexOf(Math.max(...calibrated)) === actualIndex ? 1 : 0,
    });
    classTrainingCounts['1'] = Math.max(classTrainingCounts['1'], classCounts['1']);
    classTrainingCounts.X = Math.max(classTrainingCounts.X, classCounts.X);
    classTrainingCounts['2'] = Math.max(classTrainingCounts['2'], classCounts['2']);
  }

  allPairs.push(...pairs);
  const mean = (values: number[]) => values.length
    ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6))
    : null;
  perLeague.push({
    league,
    completedHistoricalTargets: targets.length,
    maxPriorTrainingSamples: maxTraining,
    targetsMeeting40PerClass: eligibleTargets,
    fittedTargets: fitTargets,
    pairedTargets: pairs.length,
    maxObservedClassTrainingCounts: classTrainingCounts,
    poisson: {
      brier1x2: mean(pairs.map((pair) => pair.poissonBrier)),
      logLoss1x2: mean(pairs.map((pair) => pair.poissonLogLoss)),
      accuracyPct: mean(pairs.map((pair) => pair.poissonHit * 100)),
    },
    platt: {
      brier1x2: mean(pairs.map((pair) => pair.plattBrier)),
      logLoss1x2: mean(pairs.map((pair) => pair.plattLogLoss)),
      accuracyPct: mean(pairs.map((pair) => pair.plattHit * 100)),
    },
  });
}

function bootstrap(key: 'brier' | 'logLoss') {
  if (allPairs.length < 30) return { sampleCount: allPairs.length, assessment: 'Insufficient paired sample' };
  const values = allPairs.map((pair) =>
    key === 'brier'
      ? pair.poissonBrier - pair.plattBrier
      : pair.poissonLogLoss - pair.plattLogLoss
  );
  let seed = key === 'brier' ? 0x71c3a51d : 0x19b42e77;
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
    sampleCount: values.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [
      Number(draws[Math.floor(draws.length * 0.025)].toFixed(6)),
      Number(draws[Math.floor(draws.length * 0.975)].toFixed(6)),
    ],
    positiveFavorsPlatt: true,
  };
}

function bootstrapTemperature(key: 'brier' | 'logLoss') {
  if (temperaturePairs.length < 30) return { sampleCount: temperaturePairs.length, assessment: 'Insufficient paired sample' };
  const values = temperaturePairs.map((pair) =>
    key === 'brier'
      ? pair.poissonBrier - pair.calibratedBrier
      : pair.poissonLogLoss - pair.calibratedLogLoss
  );
  let seed = key === 'brier' ? 0x2a17c9e1 : 0x5d83a4b7;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: number[] = [];
  for (let iteration = 0; iteration < 3000; iteration++) {
    let total = 0;
    for (let index = 0; index < values.length; index++) total += values[Math.floor(random() * values.length)];
    draws.push(total / values.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: values.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [
      Number(draws[Math.floor(draws.length * 0.025)].toFixed(6)),
      Number(draws[Math.floor(draws.length * 0.975)].toFixed(6)),
    ],
  };
}

function bootstrapForPairs(pairs: ScorePair[], key: 'brier' | 'logLoss') {
  if (pairs.length < 30) return { sampleCount: pairs.length, assessment: 'Insufficient paired sample' };
  const values = pairs.map((pair) =>
    key === 'brier'
      ? pair.poissonBrier - pair.plattBrier
      : pair.poissonLogLoss - pair.plattLogLoss
  );
  let seed = key === 'brier' ? 0x3a9f17c1 : 0x6b21d8e3;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: number[] = [];
  for (let iteration = 0; iteration < 3000; iteration++) {
    let total = 0;
    for (let index = 0; index < values.length; index++) total += values[Math.floor(random() * values.length)];
    draws.push(total / values.length);
  }
  draws.sort((a, b) => a - b);
  return {
    sampleCount: values.length,
    meanImprovement: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)),
    ci95: [
      Number(draws[Math.floor(draws.length * 0.025)].toFixed(6)),
      Number(draws[Math.floor(draws.length * 0.975)].toFixed(6)),
    ],
  };
}

const summary = {
  method: {
    model: 'One-vs-rest Platt scaling applied only to 1X2 probabilities',
    training: 'Same-league historical walk-forward records only; each training fixture is admitted after kickoff + six hours',
    target: 'Target excluded; target prediction is frozen pre-kickoff',
    minimumTraining: 'At least 40 observed examples per class (home/draw/away) before each target',
    holdout: 'Expanding-window walk-forward; no random split and no holdout fitting',
    poissonLambdasAndGoalMarketsChanged: false,
  },
  records: records.length,
  pairedTargets: allPairs.length,
  perLeague,
  pooledTemperatureScalingWalkForward: {
    method: 'Research-only single-temperature softmax scaling; temperature fitted on prior pooled five-league samples only.',
    pairedTargets: temperaturePairs.length,
    poissonBrier1x2: temperaturePairs.length ? Number((temperaturePairs.reduce((s, p) => s + p.poissonBrier, 0) / temperaturePairs.length).toFixed(6)) : null,
    temperatureBrier1x2: temperaturePairs.length ? Number((temperaturePairs.reduce((s, p) => s + p.calibratedBrier, 0) / temperaturePairs.length).toFixed(6)) : null,
    poissonLogLoss1x2: temperaturePairs.length ? Number((temperaturePairs.reduce((s, p) => s + p.poissonLogLoss, 0) / temperaturePairs.length).toFixed(6)) : null,
    temperatureLogLoss1x2: temperaturePairs.length ? Number((temperaturePairs.reduce((s, p) => s + p.calibratedLogLoss, 0) / temperaturePairs.length).toFixed(6)) : null,
    poissonAccuracyPct: temperaturePairs.length ? Number((temperaturePairs.reduce((s, p) => s + p.poissonHit, 0) / temperaturePairs.length * 100).toFixed(3)) : null,
    temperatureAccuracyPct: temperaturePairs.length ? Number((temperaturePairs.reduce((s, p) => s + p.calibratedHit, 0) / temperaturePairs.length * 100).toFixed(3)) : null,
    bootstrapBrier: bootstrapTemperature('brier'),
    bootstrapLogLoss: bootstrapTemperature('logLoss'),
  },
  pooledCrossLeagueWalkForward: {
    method: 'Research-only pooled calibration across the five leagues; all training fixtures must be at least six hours before each target kickoff.',
    minimumTraining: 'At least 40 prior examples in each 1X2 class.',
    targetsMeetingMinimum: pooledEligibleTargets,
    fittedTargets: pooledFitTargets,
    pairedTargets: pooledPairs.length,
    maxPriorClassCounts: pooledMaxClassCounts,
    poissonBrier1x2: pooledPairs.length ? Number((pooledPairs.reduce((s, p) => s + p.poissonBrier, 0) / pooledPairs.length).toFixed(6)) : null,
    plattBrier1x2: pooledPairs.length ? Number((pooledPairs.reduce((s, p) => s + p.plattBrier, 0) / pooledPairs.length).toFixed(6)) : null,
    poissonLogLoss1x2: pooledPairs.length ? Number((pooledPairs.reduce((s, p) => s + p.poissonLogLoss, 0) / pooledPairs.length).toFixed(6)) : null,
    plattLogLoss1x2: pooledPairs.length ? Number((pooledPairs.reduce((s, p) => s + p.plattLogLoss, 0) / pooledPairs.length).toFixed(6)) : null,
    poissonAccuracyPct: pooledPairs.length ? Number((pooledPairs.reduce((s, p) => s + p.poissonHit, 0) / pooledPairs.length * 100).toFixed(3)) : null,
    plattAccuracyPct: pooledPairs.length ? Number((pooledPairs.reduce((s, p) => s + p.plattHit, 0) / pooledPairs.length * 100).toFixed(3)) : null,
    bootstrapBrier: bootstrapForPairs(pooledPairs, 'brier'),
    bootstrapLogLoss: bootstrapForPairs(pooledPairs, 'logLoss'),
  },
  pairedBootstrap3000: {
    brier1x2: bootstrap('brier'),
    logLoss1x2: bootstrap('logLoss'),
  },
  failures,
};
console.log('[PLATT_WALK_FORWARD_SUMMARY]', JSON.stringify(summary, null, 2));

if (failures.length === LEAGUES.length) {
  throw new Error('Historical data provider failed for every requested league.');
}
