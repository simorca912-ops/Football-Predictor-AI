import {
  calculateShrunkPoissonPrediction,
  computeTeamStrengths,
  type StrengthInput,
} from '../poisson.ts';
import type { MatchRecord, SplitStats, PoissonPrediction } from '../types.ts';

export const ENGINE_B_VERSION = '0.2.0';
const RECENCY_DECAY = 0.82;
const GOAL_DIFF_CAP = 3;
const MAX_GOAL_DIFF_MULTIPLIER = 1.06;
const NET_DIFF_MAX = 1.2;
const NET_DIFF_LAMBDA_COEFFICIENT = 0.03;
const MAX_DAMPENING_TEMPERATURE = 1.16;
const CLOSE_LAMBDA_RELATIVE_BAND = 0.15;
const MAX_CLOSE_DRAW_BOOST = 0.035;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}
function winsorize(values: number[]): number[] {
  if (values.length < 5) return values.map((v) => clamp(v, 0, 4));
  const sorted = [...values].sort((a, b) => a - b);
  const low = quantile(sorted, 0.10);
  const high = quantile(sorted, 0.90);
  return values.map((v) => clamp(v, low, high));
}

export function robustifyRecentMatches(matches: MatchRecord[]): MatchRecord[] {
  const gf = winsorize(matches.map((m) => m.goalsFor));
  const ga = winsorize(matches.map((m) => m.goalsAgainst));
  return matches.map((match, index) => {
    const total = Math.max(0, match.goalsFor + match.goalsAgainst);
    const cappedDiff = clamp(match.goalsFor - match.goalsAgainst, -GOAL_DIFF_CAP, GOAL_DIFF_CAP);
    const cappedPairGF = (total + cappedDiff) / 2;
    const cappedPairGA = (total - cappedDiff) / 2;
    const blendedGF = 0.5 * gf[index] + 0.5 * cappedPairGF;
    const blendedGA = 0.5 * ga[index] + 0.5 * cappedPairGA;
    const blendedTotal = Math.max(0, blendedGF + blendedGA);
    const blendedDiff = clamp(blendedGF - blendedGA, -GOAL_DIFF_CAP, GOAL_DIFF_CAP);
    return {
      ...match,
      goalsFor: Number(((blendedTotal + blendedDiff) / 2).toFixed(3)),
      goalsAgainst: Number(((blendedTotal - blendedDiff) / 2).toFixed(3)),
    };
  });
}

function robustSplit(split: SplitStats | null | undefined, recent: MatchRecord[]): SplitStats | null {
  if (!split) return null;
  if (!recent.length) return { ...split };
  const stable = robustifyRecentMatches(recent);
  const avgGF = stable.reduce((sum, m) => sum + m.goalsFor, 0) / stable.length;
  const avgGA = stable.reduce((sum, m) => sum + m.goalsAgainst, 0) / stable.length;
  const oldGF = split.avgGoalsFor ?? avgGF;
  const oldGA = split.avgGoalsAgainst ?? avgGA;
  const blendedGF = 0.7 * oldGF + 0.3 * avgGF;
  const blendedGA = 0.7 * oldGA + 0.3 * avgGA;
  return {
    ...split,
    avgGoalsFor: Number(blendedGF.toFixed(3)),
    avgGoalsAgainst: Number(blendedGA.toFixed(3)),
    goalsFor: Number((blendedGF * split.played).toFixed(3)),
    goalsAgainst: Number((blendedGA * split.played).toFixed(3)),
  };
}

export function computeCappedGoalDifferenceSignal(matches: MatchRecord[]): number {
  let weightedDiff = 0;
  let weightSum = 0;
  matches.slice(-10).forEach((match, index, list) => {
    const age = list.length - 1 - index;
    const weight = Math.pow(RECENCY_DECAY, age);
    weightedDiff += clamp(match.goalsFor - match.goalsAgainst, -GOAL_DIFF_CAP, GOAL_DIFF_CAP) * weight;
    weightSum += weight;
  });
  return weightSum > 0 ? weightedDiff / weightSum : 0;
}

/** Positive values mean the home side has the stronger combined attack/defense profile. */
export function computeNetStrengthDifferential(home: { attackStrength: number; defenseStrength: number },
  away: { attackStrength: number; defenseStrength: number }): number {
  const values = [home.attackStrength, home.defenseStrength, away.attackStrength, away.defenseStrength];
  if (values.some((v) => !Number.isFinite(v) || v <= 0)) return 0;
  const homeIndex = Math.log(home.attackStrength) - Math.log(home.defenseStrength);
  const awayIndex = Math.log(away.attackStrength) - Math.log(away.defenseStrength);
  return clamp(homeIndex - awayIndex, -NET_DIFF_MAX, NET_DIFF_MAX);
}

/** Softens only the 1X2 vector; goal-market probabilities remain those of the adjusted Poisson matrix. */
export function applyAntiOverconfidenceDampener(
  probabilities: [number, number, number],
): { probabilities: [number, number, number]; temperature: number } {
  const normalized = normalize3(probabilities);
  const maxProbability = Math.max(...normalized);
  const strength = clamp((maxProbability - 0.60) / 0.25, 0, 1);
  const temperature = 1 + strength * (MAX_DAMPENING_TEMPERATURE - 1);
  if (temperature <= 1.000001) return { probabilities: normalized, temperature: 1 };
  const softened = normalized.map((p) => Math.exp(Math.log(Math.max(1e-9, p)) / temperature));
  const total = softened.reduce((sum, p) => sum + p, 0);
  return { probabilities: softened.map((p) => p / total) as [number, number, number], temperature };
}

function normalize3(values: [number, number, number]): [number, number, number] {
  const safe = values.map((p) => clamp(Number.isFinite(p) ? p : 0, 1e-9, 1)) as [number, number, number];
  const total = safe.reduce((sum, p) => sum + p, 0);
  return safe.map((p) => p / total) as [number, number, number];
}

export function applyCloseLambdaDrawAwareness(
  probabilities: [number, number, number],
  lambdaHome: number,
  lambdaAway: number,
): { probabilities: [number, number, number]; drawBoost: number; closeness: number } {
  const normalized = normalize3(probabilities);
  const averageLambda = Math.max(0.01, (lambdaHome + lambdaAway) / 2);
  const relativeGap = Math.abs(lambdaHome - lambdaAway) / averageLambda;
  const closeness = clamp(1 - relativeGap / CLOSE_LAMBDA_RELATIVE_BAND, 0, 1);
  const drawBoost = MAX_CLOSE_DRAW_BOOST * closeness;
  if (drawBoost <= 0) return { probabilities: normalized, drawBoost: 0, closeness };
  const draw = normalized[1] + (1 - normalized[1]) * drawBoost;
  const nonDraw = normalized[0] + normalized[2];
  const scale = nonDraw > 0 ? (1 - draw) / nonDraw : 0.5;
  return { probabilities: [normalized[0] * scale, draw, normalized[2] * scale], drawBoost, closeness };
}

function replace1X2(prediction: PoissonPrediction, probabilities: [number, number, number]): PoissonPrediction {
  const [homeWinProb, drawProb, awayWinProb] = probabilities.map((p) => Number((p * 100).toFixed(2))) as [number, number, number];
  return {
    ...prediction,
    homeWinProb, drawProb, awayWinProb,
    ...(prediction.unifiedMarkets ? {
      unifiedMarkets: { ...prediction.unifiedMarkets, homeWinProb, drawProb, awayWinProb },
    } : {}),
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
  homeCappedGoalDifference: number;
  awayCappedGoalDifference: number;
  homeOutlierAdjustedMatches: number;
  awayOutlierAdjustedMatches: number;
  netStrengthDifferential: number;
  dampeningTemperature: number;
  closeLambdaDrawBoost: number;
  lambdaGapRelative: number;
}

export function calculateEngineB(input: { home: EngineBInput; away: EngineBInput; leagueSize: number }): EngineBResult {
  const prepare = (side: EngineBInput, venue: 'home' | 'away') => {
    const source = side.strengthInput;
    const recent = source.last10Matches?.length ? source.last10Matches : source.last5Matches;
    const cappedGD = computeCappedGoalDifferenceSignal(recent);
    const adjustedRecent = robustifyRecentMatches(source.last5Matches);
    const adjustedLong = source.last10Matches?.length ? robustifyRecentMatches(source.last10Matches) : undefined;
    const adjustedVenue5 = robustifyRecentMatches(source.venueMatchesLast5);
    const adjustedVenue10 = source.venueMatchesLast10?.length
      ? robustifyRecentMatches(source.venueMatchesLast10)
      : undefined;
    const strength = computeTeamStrengths({
      ...source,
      last5Matches: adjustedRecent,
      last10Matches: adjustedLong,
      venueMatchesLast5: adjustedVenue5,
      venueMatchesLast10: adjustedVenue10,
      seasonVenueSplit: robustSplit(source.seasonVenueSplit, source.venueMatchesLast10?.length ? source.venueMatchesLast10 : source.venueMatchesLast5),
      seasonOverallSplit: robustSplit(source.seasonOverallSplit, recent),
      venue,
    });
    const multiplier = clamp(Math.exp(0.012 * cappedGD), 1 / MAX_GOAL_DIFF_MULTIPLIER, MAX_GOAL_DIFF_MULTIPLIER);
    return {
      attackStrength: strength.rawAttackStrength * multiplier,
      defenseStrength: strength.rawDefenseStrength / multiplier,
      cappedGD,
      adjustedCount: adjustedRecent.filter((m, i) =>
        m.goalsFor !== source.last5Matches[i]?.goalsFor ||
        m.goalsAgainst !== source.last5Matches[i]?.goalsAgainst
      ).length,
    };
  };
  const home = prepare(input.home, 'home');
  const away = prepare(input.away, 'away');
  const netStrengthDifferential = computeNetStrengthDifferential(home, away);
  // Symmetric, bounded tilt: the better combined side gains lambda while the
  // opponent loses the same log-scale amount. A near-zero gap barely moves either side.
  const netTilt = Math.exp(NET_DIFF_LAMBDA_COEFFICIENT * netStrengthDifferential);
  const poisson = calculateShrunkPoissonPrediction({
    homeAttackStrength: home.attackStrength * Math.sqrt(netTilt),
    homeDefenseStrength: home.defenseStrength / Math.sqrt(netTilt),
    awayAttackStrength: away.attackStrength / Math.sqrt(netTilt),
    awayDefenseStrength: away.defenseStrength * Math.sqrt(netTilt),
    homeSampleMatches: input.home.sampleMatches,
    awaySampleMatches: input.away.sampleMatches,
    homeRank: input.home.rank,
    awayRank: input.away.rank,
    leagueSize: input.leagueSize,
    leagueAvgHomeGoals: input.home.leagueAvgHomeGoals,
    leagueAvgAwayGoals: input.home.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: input.home.usedLeagueBaselineFallback || input.away.usedLeagueBaselineFallback,
  }).poisson;
  const lambdaAverage = (poisson.lambdaHome + poisson.lambdaAway) / 2;
  const lambdaGapRelative = Math.abs(poisson.lambdaHome - poisson.lambdaAway) / Math.max(0.01, lambdaAverage);
  const drawAdjusted = applyCloseLambdaDrawAwareness([
    poisson.homeWinProb / 100, poisson.drawProb / 100, poisson.awayWinProb / 100,
  ], poisson.lambdaHome, poisson.lambdaAway);
  const dampened = applyAntiOverconfidenceDampener(drawAdjusted.probabilities);
  const adjustedPoisson = replace1X2(poisson, dampened.probabilities);
  return {
    engine: 'B', version: ENGINE_B_VERSION, poisson: adjustedPoisson,
    homeCappedGoalDifference: Number(home.cappedGD.toFixed(3)),
    awayCappedGoalDifference: Number(away.cappedGD.toFixed(3)),
    homeOutlierAdjustedMatches: home.adjustedCount,
    awayOutlierAdjustedMatches: away.adjustedCount,
    netStrengthDifferential: Number(netStrengthDifferential.toFixed(4)),
    dampeningTemperature: Number(dampened.temperature.toFixed(4)),
    closeLambdaDrawBoost: Number(drawAdjusted.drawBoost.toFixed(4)),
    lambdaGapRelative: Number(lambdaGapRelative.toFixed(4)),
  };
}
