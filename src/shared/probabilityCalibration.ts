import type { BacktestActualResult, PoissonPrediction } from './types.ts';

export interface BinaryCalibrationSample {
  probability: number;
  outcome: 0 | 1;
}

export interface IsotonicPoint {
  upperBound: number;
  value: number;
  weight: number;
}

export interface IsotonicCalibrator {
  points: IsotonicPoint[];
  sampleSize: number;
}

const EPSILON = 1e-6;

function clampProbability(value: number): number {
  return Math.max(EPSILON, Math.min(1 - EPSILON, value));
}

/** Pool-adjacent-violators isotonic fit. Input probabilities are clipped and sorted. */
export function fitIsotonicCalibrator(samples: BinaryCalibrationSample[]): IsotonicCalibrator | null {
  const valid = samples
    .filter((s) => Number.isFinite(s.probability) && s.probability >= 0 && s.probability <= 1 &&
      (s.outcome === 0 || s.outcome === 1))
    .map((s) => ({ x: s.probability, y: s.outcome }))
    .sort((a, b) => a.x - b.x);

  if (valid.length < 40 || new Set(valid.map((s) => s.y)).size < 2) return null;

  const blocks: Array<{ upperBound: number; sum: number; weight: number }> = [];
  for (const sample of valid) {
    blocks.push({ upperBound: sample.x, sum: sample.y, weight: 1 });
    while (blocks.length >= 2) {
      const right = blocks[blocks.length - 1];
      const left = blocks[blocks.length - 2];
      if (left.sum / left.weight <= right.sum / right.weight) break;
      blocks.splice(blocks.length - 2, 2, {
        upperBound: right.upperBound,
        sum: left.sum + right.sum,
        weight: left.weight + right.weight,
      });
    }
  }

  return {
    sampleSize: valid.length,
    points: blocks.map((block) => ({
      upperBound: block.upperBound,
      value: clampProbability(block.sum / block.weight),
      weight: block.weight,
    })),
  };
}

export function applyIsotonicCalibrator(probability: number, model: IsotonicCalibrator): number {
  const p = clampProbability(probability);
  const point = model.points.find((entry) => p <= entry.upperBound) ?? model.points[model.points.length - 1];
  return clampProbability(point.value);
}

export function binaryBrier(samples: BinaryCalibrationSample[]): number | null {
  if (samples.length === 0) return null;
  return Number((samples.reduce((sum, s) => sum + (clampProbability(s.probability) - s.outcome) ** 2, 0) / samples.length).toFixed(6));
}

export function binaryLogLoss(samples: BinaryCalibrationSample[]): number | null {
  if (samples.length === 0) return null;
  return Number((samples.reduce((sum, s) => {
    const p = clampProbability(s.probability);
    return sum - (s.outcome ? Math.log(p) : Math.log(1 - p));
  }, 0) / samples.length).toFixed(6));
}

export function trainingBaseRate(samples: BinaryCalibrationSample[]): number | null {
  if (samples.length === 0) return null;
  return samples.reduce((sum, s) => sum + s.outcome, 0) / samples.length;
}

export function calibrationBands(
  samples: BinaryCalibrationSample[],
  bounds: number[] = [0, 0.4, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 1.000001]
): Array<{ lowerPct: number; upperPct: number; count: number; predictedPct: number | null; observedPct: number | null }> {
  return bounds.slice(0, -1).map((lower, index) => {
    const upper = bounds[index + 1];
    const rows = samples.filter((s) => s.probability >= lower && s.probability < upper);
    return {
      lowerPct: Math.round(lower * 100),
      upperPct: Math.min(100, Math.round(upper * 100)),
      count: rows.length,
      predictedPct: rows.length ? Number((rows.reduce((sum, s) => sum + s.probability, 0) / rows.length * 100).toFixed(1)) : null,
      observedPct: rows.length ? Number((rows.reduce((sum, s) => sum + s.outcome, 0) / rows.length * 100).toFixed(1)) : null,
    };
  });
}

export function binarySampleFromResult(
  probability: number,
  actual: BacktestActualResult,
  market: 'draw' | 'away' | 'btts'
): BinaryCalibrationSample {
  return {
    probability: clampProbability(probability),
    outcome: market === 'draw'
      ? (actual.outcome === 'X' ? 1 : 0)
      : market === 'away'
        ? (actual.outcome === '2' ? 1 : 0)
        : (actual.btts ? 1 : 0),
  };
}

export interface PlattCalibrator {
  slope: number;
  intercept: number;
  sampleSize: number;
}

/** Regularized Platt scaling on the logit of the original probability. */
export function fitPlattCalibrator(
  samples: BinaryCalibrationSample[],
  regularization = 0.05
): PlattCalibrator | null {
  const valid = samples.filter((s) =>
    Number.isFinite(s.probability) && s.probability >= 0 && s.probability <= 1 &&
    (s.outcome === 0 || s.outcome === 1)
  );
  if (valid.length < 40 || new Set(valid.map((s) => s.outcome)).size < 2) return null;

  const logit = (p: number) => {
    const value = clampProbability(p);
    return Math.log(value / (1 - value));
  };
  const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
  let slope = 1;
  let intercept = 0;
  const rate = 0.05;
  for (let iteration = 0; iteration < 3000; iteration++) {
    let gradSlope = regularization * (slope - 1);
    let gradIntercept = regularization * intercept;
    for (const sample of valid) {
      const x = logit(sample.probability);
      const error = sigmoid(slope * x + intercept) - sample.outcome;
      gradSlope += error * x / valid.length;
      gradIntercept += error / valid.length;
    }
    slope -= rate * gradSlope;
    intercept -= rate * gradIntercept;
    slope = Math.max(0.05, Math.min(5, slope));
    intercept = Math.max(-3, Math.min(3, intercept));
  }
  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) return null;
  return { slope, intercept, sampleSize: valid.length };
}

export function applyPlattCalibrator(probability: number, model: PlattCalibrator): number {
  const p = clampProbability(probability);
  const logit = Math.log(p / (1 - p));
  const z = Math.max(-20, Math.min(20, model.slope * logit + model.intercept));
  return clampProbability(1 / (1 + Math.exp(-z)));
}


export interface PlattOvr1X2Sample {
  probabilities: [number, number, number];
  outcome: '1' | 'X' | '2';
}

export interface PlattOvr1X2Calibrator {
  models: [PlattCalibrator, PlattCalibrator, PlattCalibrator];
  sampleSize: number;
  classCounts: { '1': number; X: number; '2': number };
}

/** Fit three one-vs-rest Platt models for home/draw/away, then normalize at application time. */
export function fitPlattOvr1X2(
  samples: PlattOvr1X2Sample[],
  regularization = 0.05
): PlattOvr1X2Calibrator | null {
  const valid = samples.filter((sample) =>
    sample.probabilities.length === 3 &&
    sample.probabilities.every((p) => Number.isFinite(p) && p >= 0 && p <= 1) &&
    (sample.outcome === '1' || sample.outcome === 'X' || sample.outcome === '2')
  );
  const classCounts = {
    '1': valid.filter((sample) => sample.outcome === '1').length,
    X: valid.filter((sample) => sample.outcome === 'X').length,
    '2': valid.filter((sample) => sample.outcome === '2').length,
  };
  if (classCounts['1'] < 40 || classCounts.X < 40 || classCounts['2'] < 40) return null;
  const outcomes = ['1', 'X', '2'] as const;
  const models = outcomes.map((outcome, index) =>
    fitPlattCalibrator(valid.map((sample) => ({
      probability: sample.probabilities[index],
      outcome: sample.outcome === outcome ? 1 : 0,
    })), regularization)
  );
  if (models.some((model) => model === null)) return null;
  return {
    models: models as [PlattCalibrator, PlattCalibrator, PlattCalibrator],
    sampleSize: valid.length,
    classCounts,
  };
}

/** Apply OVR Platt to 1X2 only. Returns normalized probabilities summing to one. */
export function applyPlattOvr1X2(
  probabilities: [number, number, number],
  model: PlattOvr1X2Calibrator
): [number, number, number] {
  const calibrated = probabilities.map((probability, index) =>
    applyPlattCalibrator(probability, model.models[index])
  ) as [number, number, number];
  const total = calibrated.reduce((sum, probability) => sum + probability, 0);
  if (!Number.isFinite(total) || total <= 0) return probabilities;
  return calibrated.map((probability) => probability / total) as [number, number, number];
}


/** Replace only the 1X2 probability fields; every goal-model field is preserved verbatim. */
export function applyPlattOvr1X2ToPrediction(
  prediction: PoissonPrediction,
  model: PlattOvr1X2Calibrator
): PoissonPrediction {
  const [homeWinProb, drawProb, awayWinProb] = applyPlattOvr1X2([
    prediction.homeWinProb / 100,
    prediction.drawProb / 100,
    prediction.awayWinProb / 100,
  ], model);
  const calibrated1X2 = {
    homeWinProb: Number((homeWinProb * 100).toFixed(2)),
    drawProb: Number((drawProb * 100).toFixed(2)),
    awayWinProb: Number((awayWinProb * 100).toFixed(2)),
  };
  return {
    ...prediction,
    ...calibrated1X2,
    ...(prediction.unifiedMarkets
      ? { unifiedMarkets: { ...prediction.unifiedMarkets, ...calibrated1X2 } }
      : {}),
  };
}

/** Feature-flag gate: disabled or unavailable calibration returns the exact original prediction. */
export function applyOptionalPlattOvr1X2(
  prediction: PoissonPrediction,
  enabled: boolean,
  model: PlattOvr1X2Calibrator | null
): PoissonPrediction {
  if (!enabled || !model) return prediction;
  return applyPlattOvr1X2ToPrediction(prediction, model);
}


export interface PlattTrainingRecord {
  recordOrigin: string;
  status: string;
  actualResult: { outcome: '1' | 'X' | '2' } | null;
  matchDate: string;
  predictedAt: string;
  adjustedPoisson: Pick<PoissonPrediction, 'homeWinProb' | 'drawProb' | 'awayWinProb'>;
}

/** Select only genuine, completed pre-kickoff records strictly before the target kickoff. */
export function selectPlattOvr1X2TrainingSamples(
  records: PlattTrainingRecord[],
  targetKickoffMs: number
): PlattOvr1X2Sample[] {
  if (!Number.isFinite(targetKickoffMs)) return [];
  return records.flatMap((record) => {
    if (
      record.recordOrigin !== 'pre_kickoff_saved' ||
      record.status !== 'completed' ||
      !record.actualResult ||
      !['1', 'X', '2'].includes(record.actualResult.outcome)
    ) return [];
    const matchTime = Date.parse(record.matchDate);
    const predictionTime = Date.parse(record.predictedAt);
    const probabilities = [
      record.adjustedPoisson.homeWinProb,
      record.adjustedPoisson.drawProb,
      record.adjustedPoisson.awayWinProb,
    ];
    if (
      !Number.isFinite(matchTime) || matchTime >= targetKickoffMs ||
      !Number.isFinite(predictionTime) || predictionTime >= matchTime ||
      !probabilities.every((p) => Number.isFinite(p) && p >= 0 && p <= 100)
    ) return [];
    return [{
      probabilities: probabilities.map((p) => p / 100) as [number, number, number],
      outcome: record.actualResult.outcome,
    }];
  });
}
