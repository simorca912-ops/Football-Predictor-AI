import {
  calculateShrunkPoissonPrediction,
  computeTeamStrengths,
  type StrengthInput,
} from '../poisson.ts';
import type { PoissonPrediction } from '../types.ts';

export const ENGINE_B_VERSION = '0.3.0';
const CLOSE_LAMBDA_ABSOLUTE_THRESHOLD = 0.25;
const MAX_CLOSE_DRAW_BOOST = 0.015;
const GENTLE_SMOOTHING_STRENGTH = 0.02;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalize3(values: [number, number, number]): [number, number, number] {
  const safe = values.map((p) => clamp(Number.isFinite(p) ? p : 0, 1e-9, 1)) as [number, number, number];
  const total = safe.reduce((sum, p) => sum + p, 0);
  return safe.map((p) => p / total) as [number, number, number];
}

/**
 * Small draw rebalancing only when the two original Poisson lambdas are
 * separated by at most 0.25 goals. The adjustment fades linearly to zero
 * at the threshold and never changes either lambda or the score matrix.
 */
export function applyCloseLambdaDrawAwareness(
  probabilities: [number, number, number],
  lambdaHome: number,
  lambdaAway: number,
): { probabilities: [number, number, number]; drawBoost: number; absoluteGap: number } {
  const normalized = normalize3(probabilities);
  const absoluteGap = Math.abs(lambdaHome - lambdaAway);
  if (!Number.isFinite(absoluteGap) || absoluteGap > CLOSE_LAMBDA_ABSOLUTE_THRESHOLD) {
    return { probabilities: normalized, drawBoost: 0, absoluteGap };
  }

  const closeness = 1 - absoluteGap / (CLOSE_LAMBDA_ABSOLUTE_THRESHOLD * 1.05);
  const drawBoost = MAX_CLOSE_DRAW_BOOST * closeness;
  const draw = normalized[1] + (1 - normalized[1]) * drawBoost;
  const nonDraw = normalized[0] + normalized[2];
  const scale = nonDraw > 0 ? (1 - draw) / nonDraw : 0.5;
  return {
    probabilities: [normalized[0] * scale, draw, normalized[2] * scale],
    drawBoost,
    absoluteGap,
  };
}

/** Shrinks only probabilities outside 40-60% very slightly toward 50%. */
function smoothBinaryProbability(probabilityPct: number): number {
  const p = clamp(probabilityPct, 0, 100);
  if (p >= 40 && p <= 60) return p;
  return Number((p + (50 - p) * GENTLE_SMOOTHING_STRENGTH).toFixed(2));
}

/**
 * Gentle final-probability smoothing. 1X2 remains a normalized vector;
 * binary markets are smoothed as complementary pairs. Lambdas and exact
 * score probabilities are intentionally left untouched.
 */
export function applyGentleProbabilitySmoothing(
  probabilities: [number, number, number],
): { probabilities: [number, number, number]; strength: number } {
  const normalized = normalize3(probabilities);
  if (Math.max(...normalized) <= 0.60) {
    return { probabilities: normalized, strength: 0 };
  }
  const mixed = normalized.map((p) =>
    p * (1 - GENTLE_SMOOTHING_STRENGTH) + (GENTLE_SMOOTHING_STRENGTH / 3)
  ) as [number, number, number];
  return { probabilities: normalize3(mixed), strength: GENTLE_SMOOTHING_STRENGTH };
}

function smoothComplementaryPair(a: number, b: number): [number, number] {
  const smoothed = smoothBinaryProbability(a);
  return [smoothed, Number((100 - smoothed).toFixed(2))];
}

function replaceFinalProbabilities(
  prediction: PoissonPrediction,
  oneXTwo: [number, number, number],
): PoissonPrediction {
  const [homeWinProb, drawProb, awayWinProb] = oneXTwo.map((p) =>
    Number((p * 100).toFixed(2))
  ) as [number, number, number];

  const unifiedMarkets = prediction.unifiedMarkets
    ? { ...prediction.unifiedMarkets }
    : undefined;

  if (unifiedMarkets) {
    unifiedMarkets.homeWinProb = homeWinProb;
    unifiedMarkets.drawProb = drawProb;
    unifiedMarkets.awayWinProb = awayWinProb;

    [unifiedMarkets.over15Prob, unifiedMarkets.under15Prob] =
      smoothComplementaryPair(unifiedMarkets.over15Prob, unifiedMarkets.under15Prob);
    [unifiedMarkets.over25Prob, unifiedMarkets.under25Prob] =
      smoothComplementaryPair(unifiedMarkets.over25Prob, unifiedMarkets.under25Prob);
    [unifiedMarkets.over35Prob, unifiedMarkets.under35Prob] =
      smoothComplementaryPair(unifiedMarkets.over35Prob, unifiedMarkets.under35Prob);
    [unifiedMarkets.bttsYesProb, unifiedMarkets.bttsNoProb] =
      smoothComplementaryPair(unifiedMarkets.bttsYesProb, unifiedMarkets.bttsNoProb);
    [unifiedMarkets.homeScore1PlusProb, unifiedMarkets.homeZeroGoalsProb] =
      smoothComplementaryPair(unifiedMarkets.homeScore1PlusProb, unifiedMarkets.homeZeroGoalsProb ?? 0);
    [unifiedMarkets.awayScore1PlusProb, unifiedMarkets.awayZeroGoalsProb] =
      smoothComplementaryPair(unifiedMarkets.awayScore1PlusProb, unifiedMarkets.awayZeroGoalsProb ?? 0);
    [unifiedMarkets.homeOver15Prob, unifiedMarkets.homeUnder15Prob] =
      smoothComplementaryPair(unifiedMarkets.homeOver15Prob, unifiedMarkets.homeUnder15Prob);
    [unifiedMarkets.awayOver15Prob, unifiedMarkets.awayUnder15Prob] =
      smoothComplementaryPair(unifiedMarkets.awayOver15Prob, unifiedMarkets.awayUnder15Prob);
  }

  const over15Prob = smoothBinaryProbability(prediction.over15Prob);
  const over25Prob = smoothBinaryProbability(prediction.over25Prob);
  const under35Prob = smoothBinaryProbability(prediction.under35Prob);
  const bttsYesProb = smoothBinaryProbability(prediction.bttsYesProb);
  const bttsNoProb = Number((100 - bttsYesProb).toFixed(2));

  return {
    ...prediction,
    homeWinProb,
    drawProb,
    awayWinProb,
    over15Prob,
    over25Prob,
    under35Prob,
    bttsYesProb,
    bttsNoProb,
    ...(unifiedMarkets ? { unifiedMarkets } : {}),
  };
}

export interface EngineBInput {
  strengthInput: StrengthInput;
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  usedLeagueBaselineFallback: boolean;
  sampleMatches: number;
  rank: number | null;
}

export interface EngineBResult {
  engine: 'B';
  version: string;
  poisson: PoissonPrediction;
  lambdaAbsoluteGap: number;
  closeLambdaDrawBoost: number;
  smoothingStrength: number;
}

/**
 * Engine B v0.3 starts from the same unmodified team-strength and shrunk
 * Poisson calculation as Engine A, then applies only the two isolated
 * probability adjustments described above.
 */
export function calculateEngineB(input: { home: EngineBInput; away: EngineBInput; leagueSize: number }): EngineBResult {
  const home = computeTeamStrengths({ ...input.home.strengthInput, venue: 'home' });
  const away = computeTeamStrengths({ ...input.away.strengthInput, venue: 'away' });

  const baseline = calculateShrunkPoissonPrediction({
    homeAttackStrength: home.rawAttackStrength,
    homeDefenseStrength: home.rawDefenseStrength,
    awayAttackStrength: away.rawAttackStrength,
    awayDefenseStrength: away.rawDefenseStrength,
    homeSampleMatches: input.home.sampleMatches,
    awaySampleMatches: input.away.sampleMatches,
    homeRank: input.home.rank,
    awayRank: input.away.rank,
    leagueSize: input.leagueSize,
    leagueAvgHomeGoals: input.home.leagueAvgHomeGoals,
    leagueAvgAwayGoals: input.home.leagueAvgAwayGoals,
    usedLeagueBaselineFallback:
      input.home.usedLeagueBaselineFallback || input.away.usedLeagueBaselineFallback,
  }).poisson;

  const closeAdjusted = applyCloseLambdaDrawAwareness(
    [baseline.homeWinProb / 100, baseline.drawProb / 100, baseline.awayWinProb / 100],
    baseline.lambdaHome,
    baseline.lambdaAway,
  );
  const smoothed = applyGentleProbabilitySmoothing(closeAdjusted.probabilities);
  const poisson = replaceFinalProbabilities(baseline, smoothed.probabilities);

  return {
    engine: 'B',
    version: ENGINE_B_VERSION,
    poisson,
    lambdaAbsoluteGap: Number(closeAdjusted.absoluteGap.toFixed(4)),
    closeLambdaDrawBoost: Number(closeAdjusted.drawBoost.toFixed(4)),
    smoothingStrength: smoothed.strength,
  };
}
