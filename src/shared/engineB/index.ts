import {
  calculateShrunkPoissonPrediction,
  computeTeamStrengths,
  type StrengthInput,
} from '../poisson.ts';
import type { MatchRecord, SplitStats, PoissonPrediction } from '../types.ts';

export const ENGINE_B_VERSION = '0.1.0';
const RECENCY_DECAY = 0.82;
const GOAL_DIFF_CAP = 3;
const MAX_GOAL_DIFF_MULTIPLIER = 1.06;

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

/**
 * Pure preprocessing: cap each match's goal difference at +/-3, then blend
 * that score pair with winsorized GF/GA to reduce one-match blowouts.
 * The source MatchRecord objects are never mutated.
 */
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
    // Re-project after blending so the final values, not only the intermediate
    // capped pair, are guaranteed to respect the +/-3 goal-difference bound.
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

/** Recency-weighted, capped goal-difference signal in goals per match. */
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
}

/**
 * Engine B is an offline research wrapper. It reuses A's frozen lambda/matrix
 * implementation only after independently robustifying B's strength inputs.
 * It has no database, network, cache, or production-store dependencies.
 */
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
      // A's defenseStrength is conceded-goal pressure, so lower is stronger defense.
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
  const poisson = calculateShrunkPoissonPrediction({
    homeAttackStrength: home.attackStrength,
    homeDefenseStrength: home.defenseStrength,
    awayAttackStrength: away.attackStrength,
    awayDefenseStrength: away.defenseStrength,
    homeSampleMatches: input.home.sampleMatches,
    awaySampleMatches: input.away.sampleMatches,
    homeRank: input.home.rank,
    awayRank: input.away.rank,
    leagueSize: input.leagueSize,
    leagueAvgHomeGoals: input.home.leagueAvgHomeGoals,
    leagueAvgAwayGoals: input.home.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: input.home.usedLeagueBaselineFallback || input.away.usedLeagueBaselineFallback,
  }).poisson;
  return {
    engine: 'B',
    version: ENGINE_B_VERSION,
    poisson,
    homeCappedGoalDifference: Number(home.cappedGD.toFixed(3)),
    awayCappedGoalDifference: Number(away.cappedGD.toFixed(3)),
    homeOutlierAdjustedMatches: home.adjustedCount,
    awayOutlierAdjustedMatches: away.adjustedCount,
  };
}
