import type { PoissonPrediction } from '../src/shared/types.ts';
import {
  evaluateLearningPrediction,
  loadAllPredictions,
  loadAllResults,
  marketsFromPoisson,
  type LearningMarketProbabilities,
  type LearningResultRecord,
} from './learningResultEvaluation.ts';
import {
  loadLearningPredictionStore,
  type LearningPredictionRecord,
} from './learningPredictionStore.ts';
import { loadLearningResultStore } from './learningResultEvaluation.ts';

const HALF_LIFE_DAYS = 180;
const GLOBAL_SHRINK = 80;
const LEAGUE_SHRINK = 35;
const CONTEXT_SHRINK = 30;
const MIN_CONTEXT_WEIGHT = 25;
const MAX_LAMBDA_LOG_CORRECTION = 0.12;
const CALIBRATION_GLOBAL_PRIOR = 250;
const CALIBRATION_BIN_PRIOR = 120;
const MIN_CALIBRATION_HISTORY = 150;
const MIN_CALIBRATION_BIN = 100;
const MAX_BINARY_OFFSET = 0.75;
const MAX_1X2_CLASS_OFFSET = 0.15;
const EPS = 1e-7;

let cloudHistory: ShadowHistory = { predictions: [], results: [] };
let cloudOnlyHistory = false;

export async function refreshSelfLearningShadowHistory(requireCloud = false): Promise<{ predictions: number; results: number }> {
  const [predictionState, resultState] = await Promise.all([loadAllPredictions(requireCloud), loadAllResults(requireCloud)]);
  if (predictionState.limitReached || resultState.limitReached) {
    throw new Error('Cloud learning ledger is truncated; refusing to train shadow models from incomplete history.');
  }
  cloudHistory = { predictions: predictionState.records, results: resultState.records };
  cloudOnlyHistory = requireCloud;
  return { predictions: cloudHistory.predictions.length, results: cloudHistory.results.length };
}

function currentShadowHistory(): ShadowHistory {
  if (cloudOnlyHistory) return cloudHistory;
  const predictions = new Map<string, LearningPredictionRecord>();
  for (const record of [...cloudHistory.predictions, ...loadLearningPredictionStore().records]) {
    if (!predictions.has(record.id)) predictions.set(record.id, record);
  }
  const results = new Map<string, LearningResultRecord>();
  for (const record of [...cloudHistory.results, ...loadLearningResultStore().records]) {
    const existing = results.get(record.id);
    if (!existing || (record.status === 'completed' && existing.status !== 'completed')) results.set(record.id, record);
  }
  return { predictions: [...predictions.values()], results: [...results.values()] };
}


export const SELF_LEARNING_SHADOW_VERSION = 'self-learning-shadow-live-v1';

export interface SelfLearningShadowPrediction {
  schemaVersion: 1;
  version: typeof SELF_LEARNING_SHADOW_VERSION;
  predictedAt: string;
  kickoffAt: string;
  captureSource?: 'interactive' | 'scheduled_worker';
  lambdaB: { home: number; away: number };
  lambdaC: { home: number; away: number };
  corrections: {
    home: { global: number; league: number; context: number; effectiveN: number };
    away: { global: number; league: number; context: number; effectiveN: number };
  };
  cMarkets: LearningMarketProbabilities;
  dMarkets: LearningMarketProbabilities;
  dCalibrationHistory: { oneXTwo: number; over25: number; btts: number };
}

export interface ShadowHistory {
  predictions: LearningPredictionRecord[];
  results: LearningResultRecord[];
}

function dateMs(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function contextBucket(lambda: number): 'low' | 'mid' | 'high' {
  return lambda < 1 ? 'low' : lambda < 1.6 ? 'mid' : 'high';
}

function weightedResidual(
  history: Array<{ record: LearningPredictionRecord; result: LearningResultRecord }>,
  side: 'home' | 'away',
  targetKickoff: number,
  predicate?: (item: { record: LearningPredictionRecord; result: LearningResultRecord }) => boolean
): { mean: number; effectiveN: number } {
  let weighted = 0;
  let weightSum = 0;
  for (const item of history) {
    if (predicate && !predicate(item)) continue;
    const kickoff = dateMs(item.record.kickoffAt);
    const ageDays = Math.max(0, (targetKickoff - kickoff) / 86_400_000);
    const weight = Math.pow(2, -ageDays / HALF_LIFE_DAYS);
    const lambda = side === 'home'
      ? item.record.rawAdjustedPoisson.lambdaHome
      : item.record.rawAdjustedPoisson.lambdaAway;
    const actual = side === 'home' ? item.result.homeScore : item.result.awayScore;
    if (!Number.isFinite(lambda) || lambda <= 0 || typeof actual !== 'number') continue;
    weighted += (actual - lambda) * weight;
    weightSum += weight;
  }
  return { mean: weightSum ? weighted / weightSum : 0, effectiveN: weightSum };
}

function residualCorrection(
  history: Array<{ record: LearningPredictionRecord; result: LearningResultRecord }>,
  leagueSlug: string,
  side: 'home' | 'away',
  lambda: number,
  targetKickoff: number
) {
  const global = weightedResidual(history, side, targetKickoff);
  const league = weightedResidual(history, side, targetKickoff,
    (item) => item.record.leagueSlug === leagueSlug);
  const bucket = contextBucket(lambda);
  const context = weightedResidual(history, side, targetKickoff, (item) =>
    item.record.leagueSlug === leagueSlug &&
    contextBucket(side === 'home'
      ? item.record.rawAdjustedPoisson.lambdaHome
      : item.record.rawAdjustedPoisson.lambdaAway) === bucket
  );
  const globalCorrection = global.mean * global.effectiveN / (global.effectiveN + GLOBAL_SHRINK);
  const leagueCorrection = league.mean * league.effectiveN / (league.effectiveN + LEAGUE_SHRINK);
  const contextCorrection = context.effectiveN >= MIN_CONTEXT_WEIGHT
    ? context.mean * context.effectiveN / (context.effectiveN + CONTEXT_SHRINK)
    : 0;
  const correction = Math.max(-MAX_LAMBDA_LOG_CORRECTION,
    Math.min(MAX_LAMBDA_LOG_CORRECTION, globalCorrection + leagueCorrection + contextCorrection));
  return {
    correction,
    parts: {
      global: globalCorrection,
      league: leagueCorrection,
      context: contextCorrection,
      effectiveN: context.effectiveN,
    },
  };
}

function poissonDistribution(lambda: number, maxGoals = 15): number[] {
  const values = [Math.exp(-lambda)];
  for (let i = 1; i <= maxGoals; i++) values.push(values[i - 1] * lambda / i);
  const total = values.reduce((sum, value) => sum + value, 0);
  return values.map((value) => value / total);
}

export function marketsFromLambdas(lambdaHome: number, lambdaAway: number): LearningMarketProbabilities {
  const home = poissonDistribution(Math.max(.05, Math.min(8, lambdaHome)));
  const away = poissonDistribution(Math.max(.05, Math.min(8, lambdaAway)));
  let homeWin = 0, draw = 0, awayWin = 0, under25 = 0;
  for (let h = 0; h < home.length; h++) {
    for (let a = 0; a < away.length; a++) {
      const p = home[h] * away[a];
      if (h > a) homeWin += p;
      else if (h === a) draw += p;
      else awayWin += p;
      if (h + a <= 2) under25 += p;
    }
  }
  const over25 = 1 - under25;
  const bttsYes = (1 - home[0]) * (1 - away[0]);
  return {
    homeWin: homeWin * 100, draw: draw * 100, awayWin: awayWin * 100,
    over25: over25 * 100, under25: under25 * 100,
    bttsYes: bttsYes * 100, bttsNo: (1 - bttsYes) * 100,
  };
}

function sigmoid(value: number): number {
  const x = Math.max(-30, Math.min(30, value));
  return 1 / (1 + Math.exp(-x));
}

function logit(value: number): number {
  const p = Math.max(EPS, Math.min(1 - EPS, value));
  return Math.log(p / (1 - p));
}

function solveBinaryOffset(probabilities: number[], outcomes: number[]): number {
  if (!probabilities.length) return 0;
  const logits = probabilities.map(logit);
  const targetRate = outcomes.reduce((sum, value) => sum + value, 0) / outcomes.length;
  let low = -MAX_BINARY_OFFSET, high = MAX_BINARY_OFFSET;
  for (let iteration = 0; iteration < 70; iteration++) {
    const middle = (low + high) / 2;
    const mean = logits.reduce((sum, value) => sum + sigmoid(value + middle), 0) / logits.length;
    if (mean < targetRate) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

function fitBinaryCalibration(probabilitiesPct: number[], outcomes: number[]) {
  const probabilities = probabilitiesPct.map((value) => value / 100);
  const count = probabilities.length;
  if (count < MIN_CALIBRATION_HISTORY) return { bins: [0, 0, 0, 0, 0], count };
  const rawGlobal = solveBinaryOffset(probabilities, outcomes);
  const global = rawGlobal * count / (count + CALIBRATION_GLOBAL_PRIOR);
  const bins = [0, 0, 0, 0, 0];
  const binCounts = [0, 0, 0, 0, 0];
  for (let bin = 0; bin < 5; bin++) {
    const selected = probabilities.map((p, index) => ({ p, y: outcomes[index] }))
      .filter((item) => item.p >= bin * .2 && item.p < (bin + 1) * .2);
    binCounts[bin] = selected.length;
    if (selected.length < MIN_CALIBRATION_BIN) {
      bins[bin] = global;
      continue;
    }
    const rawLocal = solveBinaryOffset(selected.map((item) => item.p), selected.map((item) => item.y));
    const shrink = selected.length / (selected.length + CALIBRATION_BIN_PRIOR);
    bins[bin] = Math.max(-MAX_BINARY_OFFSET,
      Math.min(MAX_BINARY_OFFSET, global + shrink * (rawLocal - rawGlobal)));
  }
  return { bins, count, binCounts };
}

function applyBinaryCalibration(probabilityPct: number, state: ReturnType<typeof fitBinaryCalibration>): number {
  const probability = Math.max(EPS, Math.min(1 - EPS, probabilityPct / 100));
  const bin = Math.min(4, Math.floor(probability * 5));
  return sigmoid(logit(probability) + state.bins[bin]) * 100;
}

function fit1X2Calibration(probabilitiesPct: number[][], outcomes: number[][]) {
  const count = probabilitiesPct.length;
  const bias = [0, 0, 0];
  if (count < MIN_CALIBRATION_HISTORY) return { bias, count, iterations: 0 };
  const logits = probabilitiesPct.map((row) => row.map((p) => Math.log(Math.max(EPS, p / 100))));
  const penalty = CALIBRATION_GLOBAL_PRIOR;
  let iterations = 0;
  for (iterations = 1; iterations <= 60; iterations++) {
    const q = logits.map((row) => {
      const values = row.map((value, i) => value + bias[i]);
      const max = Math.max(...values);
      const exp = values.map((value) => Math.exp(value - max));
      const sum = exp.reduce((a, b) => a + b, 0);
      return exp.map((value) => value / sum);
    });
    const gradient = [0, 0, 0];
    const hessian = Array.from({ length: 3 }, () => [0, 0, 0]);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 3; c++) {
        gradient[c] += q[i][c] - outcomes[i][c];
        for (let d = 0; d < 3; d++) {
          hessian[c][d] += (c === d ? q[i][c] : 0) - q[i][c] * q[i][d];
        }
      }
    }
    for (let c = 0; c < 3; c++) {
      gradient[c] += penalty * bias[c];
      hessian[c][c] += penalty;
    }
    // Solve the 3x3 Newton system with pivoted Gaussian elimination.
    const matrix = hessian.map((row, i) => [...row, gradient[i]]);
    for (let col = 0; col < 3; col++) {
      let pivot = col;
      for (let row = col + 1; row < 3; row++) {
        if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row;
      }
      [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
      const divisor = matrix[col][col] || 1;
      for (let j = col; j < 4; j++) matrix[col][j] /= divisor;
      for (let row = 0; row < 3; row++) {
        if (row === col) continue;
        const factor = matrix[row][col];
        for (let j = col; j < 4; j++) matrix[row][j] -= factor * matrix[col][j];
      }
    }
    const step = matrix.map((row) => row[3]);
    for (let c = 0; c < 3; c++) bias[c] -= step[c];
    const mean = (bias[0] + bias[1] + bias[2]) / 3;
    for (let c = 0; c < 3; c++) bias[c] = Math.max(-MAX_1X2_CLASS_OFFSET,
      Math.min(MAX_1X2_CLASS_OFFSET, bias[c] - mean));
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return { bias, count, iterations };
}

function apply1X2Calibration(probabilitiesPct: number[], state: ReturnType<typeof fit1X2Calibration>): number[] {
  const values = probabilitiesPct.map((p, i) => Math.log(Math.max(EPS, p / 100)) + state.bias[i]);
  const max = Math.max(...values);
  const exp = values.map((value) => Math.exp(value - max));
  const total = exp.reduce((sum, value) => sum + value, 0);
  return exp.map((value) => value / total * 100);
}

function actualTargets(homeGoals: number, awayGoals: number): number[] {
  return [
    homeGoals > awayGoals ? 1 : 0,
    homeGoals === awayGoals ? 1 : 0,
    homeGoals < awayGoals ? 1 : 0,
    homeGoals + awayGoals >= 3 ? 1 : 0,
    homeGoals > 0 && awayGoals > 0 ? 1 : 0,
  ];
}

function resultHistory(
  predictions: LearningPredictionRecord[],
  results: LearningResultRecord[],
  targetKickoff: number
) {
  const resultById = new Map(results
    .filter((item) => item.status === 'completed' && item.completedAt &&
      dateMs(item.completedAt) < targetKickoff && Number.isInteger(item.homeScore) &&
      Number.isInteger(item.awayScore))
    .map((item) => [item.id, item]));
  return predictions.flatMap((record) => {
    const kickoff = dateMs(record.kickoffAt);
    const predicted = dateMs(record.predictedAt);
    const result = resultById.get(record.id);
    if (!result || result.kickoffAt !== record.kickoffAt ||
        result.leagueSlug !== record.leagueSlug || result.eventId !== record.eventId ||
        !Number.isFinite(kickoff) || kickoff >= targetKickoff ||
        !Number.isFinite(predicted) || predicted >= kickoff ||
        !Number.isFinite(dateMs(result.completedAt!)) || dateMs(result.completedAt!) < kickoff) return [];
    return [{ record, result }];
  });
}

export function buildSelfLearningShadowPrediction(input: {
  leagueSlug: string;
  kickoffAt: string;
  predictedAt: string;
  rawAdjustedPoisson: PoissonPrediction;
  captureSource?: 'interactive' | 'scheduled_worker';
  history: ShadowHistory;
}): SelfLearningShadowPrediction {
  const targetKickoff = dateMs(input.kickoffAt);
  const predictedAt = dateMs(input.predictedAt);
  if (!Number.isFinite(targetKickoff) || !Number.isFinite(predictedAt) || predictedAt >= targetKickoff) {
    throw new Error('Shadow predictions must be timestamped before kickoff.');
  }
  const history = resultHistory(input.history.predictions, input.history.results, targetKickoff);
  const lambdaB = {
    home: Math.max(.05, input.rawAdjustedPoisson.lambdaHome),
    away: Math.max(.05, input.rawAdjustedPoisson.lambdaAway),
  };
  const home = residualCorrection(history, input.leagueSlug, 'home', lambdaB.home, targetKickoff);
  const away = residualCorrection(history, input.leagueSlug, 'away', lambdaB.away, targetKickoff);
  const lambdaC = {
    home: lambdaB.home * Math.exp(home.correction),
    away: lambdaB.away * Math.exp(away.correction),
  };
  const cMarkets = marketsFromLambdas(lambdaC.home, lambdaC.away);

  const calibrationHistory = history.flatMap(({ record, result }) => {
    const shadow = record.researchShadow;
    if (!shadow || shadow.version !== SELF_LEARNING_SHADOW_VERSION || !shadow.cMarkets) return [];
    return [{
      markets: shadow.cMarkets,
      targets: actualTargets(result.homeScore!, result.awayScore!),
    }];
  });
  const oneXTwo = fit1X2Calibration(
    calibrationHistory.map((item) => [item.markets.homeWin, item.markets.draw, item.markets.awayWin]),
    calibrationHistory.map((item) => item.targets.slice(0, 3))
  );
  const over25 = fitBinaryCalibration(
    calibrationHistory.map((item) => item.markets.over25),
    calibrationHistory.map((item) => item.targets[3])
  );
  const btts = fitBinaryCalibration(
    calibrationHistory.map((item) => item.markets.bttsYes),
    calibrationHistory.map((item) => item.targets[4])
  );
  const calibrated1X2 = apply1X2Calibration(
    [cMarkets.homeWin, cMarkets.draw, cMarkets.awayWin], oneXTwo
  );
  const dMarkets: LearningMarketProbabilities = {
    homeWin: calibrated1X2[0], draw: calibrated1X2[1], awayWin: calibrated1X2[2],
    over25: applyBinaryCalibration(cMarkets.over25, over25),
    under25: 100 - applyBinaryCalibration(cMarkets.over25, over25),
    bttsYes: applyBinaryCalibration(cMarkets.bttsYes, btts),
    bttsNo: 100 - applyBinaryCalibration(cMarkets.bttsYes, btts),
  };
  return {
    schemaVersion: 1,
    version: SELF_LEARNING_SHADOW_VERSION,
    predictedAt: input.predictedAt,
    kickoffAt: input.kickoffAt,
    captureSource: input.captureSource ?? 'interactive',
    lambdaB, lambdaC,
    corrections: { home: home.parts, away: away.parts },
    cMarkets, dMarkets,
    dCalibrationHistory: {
      oneXTwo: oneXTwo.count, over25: over25.count, btts: btts.count,
    },
  };
}

export function buildCurrentSelfLearningShadowPrediction(input: {
  leagueSlug: string;
  kickoffAt: string;
  predictedAt: string;
  rawAdjustedPoisson: PoissonPrediction;
  captureSource?: 'interactive' | 'scheduled_worker';
}): SelfLearningShadowPrediction {
  return buildSelfLearningShadowPrediction({
    ...input,
    history: currentShadowHistory(),
  });
}

export function computeExpectedCalibrationError(
  values: Array<{ probabilityPct: number; outcome: boolean }>,
  binCount = 10
): number | null {
  if (!values.length) return null;
  const bins = Array.from({ length: Math.max(1, Math.floor(binCount)) }, () => ({
    count: 0, probability: 0, observed: 0,
  }));
  for (const value of values) {
    if (!Number.isFinite(value.probabilityPct) || value.probabilityPct < 0 || value.probabilityPct > 100) continue;
    const probability = value.probabilityPct / 100;
    const index = Math.min(bins.length - 1, Math.floor(probability * bins.length));
    bins[index].count++;
    bins[index].probability += probability;
    bins[index].observed += value.outcome ? 1 : 0;
  }
  const validCount = bins.reduce((sum, bin) => sum + bin.count, 0);
  if (!validCount) return null;
  return bins.reduce((sum, bin) => bin.count
    ? sum + (bin.count / validCount) * Math.abs(bin.probability / bin.count - bin.observed / bin.count)
    : sum, 0);
}

export function selectCompletedShadowPredictions(
  predictions: LearningPredictionRecord[],
  results: LearningResultRecord[]
): Array<{ record: LearningPredictionRecord; result: LearningResultRecord }> {
  const byId = new Map(results
    .filter((result) => result.status === 'completed')
    .map((result) => [result.id, result]));
  return predictions.flatMap((record) => {
    const result = byId.get(record.id);
    const kickoff = dateMs(record.kickoffAt);
    const predicted = dateMs(record.predictedAt);
    const completedAt = result?.completedAt ? dateMs(result.completedAt) : NaN;
    if (!result || result.kickoffAt !== record.kickoffAt ||
        result.leagueSlug !== record.leagueSlug || result.eventId !== record.eventId ||
        !Number.isInteger(result.homeScore) || result.homeScore! < 0 ||
        !Number.isInteger(result.awayScore) || result.awayScore! < 0 ||
        !Number.isFinite(kickoff) || !Number.isFinite(predicted) || predicted >= kickoff ||
        !Number.isFinite(completedAt) || completedAt < kickoff) return [];
    return [{ record, result }];
  });
}

export async function getSelfLearningShadowReport(): Promise<{
  version: string;
  predictions: number;
  completed: number;
  pending: number;
  metrics: Record<string, Record<string, {
    count: number;
    accuracyPct: number | null;
    brier: number | null;
    logLoss: number | null;
    ece: number | null;
  }>>;
}> {
  await refreshSelfLearningShadowHistory();
  const history = currentShadowHistory();
  const predictions = history.predictions
    .filter((record) => record.researchShadow?.version === SELF_LEARNING_SHADOW_VERSION &&
      record.researchShadow.captureSource === 'scheduled_worker');
  const completed = selectCompletedShadowPredictions(predictions, history.results);
  const models: Record<string, (record: LearningPredictionRecord) => LearningMarketProbabilities> = {
    A: (record) => marketsFromPoisson(record.baselinePoisson),
    B: (record) => marketsFromPoisson(record.rawAdjustedPoisson),
    C: (record) => record.researchShadow!.cMarkets,
    D: (record) => record.researchShadow!.dMarkets,
  };
  const metrics: Record<string, Record<string, {
    count: number; accuracyPct: number | null; brier: number | null;
    logLoss: number | null; ece: number | null;
  }>> = {};
  for (const [model, getMarkets] of Object.entries(models)) {
    const values = completed.map(({ record, result }) =>
      evaluateLearningPrediction(getMarkets(record), result.homeScore!, result.awayScore!));
    const summarize = (key: keyof LearningMarketProbabilities) => {
      const marketValues = values.map((value) => value.markets[key]);
      if (!marketValues.length) return {
        count: 0, accuracyPct: null, brier: null, logLoss: null, ece: null,
      };
      return {
        count: marketValues.length,
        accuracyPct: marketValues.filter((value) => value.hit).length / marketValues.length * 100,
        brier: marketValues.reduce((sum, value) => sum + value.brierScore, 0) / marketValues.length,
        logLoss: marketValues.reduce((sum, value) => sum + value.logLoss, 0) / marketValues.length,
        ece: computeExpectedCalibrationError(marketValues.map((value) => ({
          probabilityPct: value.probabilityPct, outcome: value.outcome,
        }))),
      };
    };
    metrics[model] = {
      homeWin: summarize('homeWin'), draw: summarize('draw'), awayWin: summarize('awayWin'),
      over25: summarize('over25'), under25: summarize('under25'),
      bttsYes: summarize('bttsYes'), bttsNo: summarize('bttsNo'),
    };
  }
  return {
    version: SELF_LEARNING_SHADOW_VERSION,
    predictions: predictions.length,
    completed: completed.length,
    pending: predictions.length - completed.length,
    metrics,
  };
}
