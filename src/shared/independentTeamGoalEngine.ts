/**
 * Team-conditioned goal-market estimator for the isolated research engine.
 * Uses only completed score observations, role-matched team attack/defence
 * histories, and a disjoint competition baseline. No odds or Poisson imports.
 */

export type TeamGoalSide = 'home' | 'away';
export type TeamGoalThreshold = 1 | 2;

export interface TeamGoalObservation {
  eventId: string;
  kickoffUtc: string;
  competitionId: string;
  teamId: string;
  side: TeamGoalSide;
  goalsFor: number;
  goalsAgainst: number;
  complete: boolean;
  oddsUsed?: boolean;
}

export interface TeamGoalBaseline {
  probabilityByThreshold: Record<TeamGoalThreshold, number>;
  sampleSizeByThreshold: Record<TeamGoalThreshold, number>;
  eventIdsByThreshold: Record<TeamGoalThreshold, readonly string[]>;
}

export interface TeamGoalEngineConfig {
  minimumSampleSize: number;
  minimumBaselineSampleSize: number;
  priorStrength: number;
  recencyHalfLifeDays: number;
  minimumConservativeEdge: number;
  zScore: number;
}

export interface TeamGoalMarketEstimate {
  marketKey: string;
  teamId: string;
  opponentId: string;
  threshold: TeamGoalThreshold;
  sampleSize: number;
  attackSampleSize: number;
  defenceSampleSize: number;
  baselineSampleSize: number;
  effectiveSampleSize: number;
  baselineProbability: number;
  estimatedProbability: number;
  lowerBound95: number;
  conservativeEdge: number;
  eligible: boolean;
  reason: string | null;
}

export const DEFAULT_TEAM_GOAL_ENGINE_CONFIG: Readonly<TeamGoalEngineConfig> = {
  minimumSampleSize: 100,
  minimumBaselineSampleSize: 100,
  priorStrength: 30,
  recencyHalfLifeDays: 180,
  minimumConservativeEdge: 0.01,
  zScore: 1.96,
};

function timestamp(value: string): number | null {
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function lowerBound(successes: number, trials: number, z: number): number {
  if (trials <= 0) return 0;
  const p = Math.max(0, Math.min(1, successes / trials));
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const centre = p + z2 / (2 * trials);
  const margin = z * Math.sqrt(p * (1 - p) / trials + z2 / (4 * trials * trials));
  return Math.max(0, (centre - margin) / denominator);
}

function emptyEstimate(
  marketKey: string,
  teamId: string,
  opponentId: string,
  threshold: TeamGoalThreshold,
  baselineProbability: number,
  baselineSampleSize: number,
  reason: string,
): TeamGoalMarketEstimate {
  return {
    marketKey, teamId, opponentId, threshold,
    sampleSize: 0, attackSampleSize: 0, defenceSampleSize: 0,
    baselineSampleSize, effectiveSampleSize: 0, baselineProbability,
    estimatedProbability: baselineProbability, lowerBound95: 0,
    conservativeEdge: -baselineProbability, eligible: false, reason,
  };
}

export function estimateTeamGoalMarket(
  side: TeamGoalSide,
  threshold: TeamGoalThreshold,
  teamId: string,
  opponentId: string,
  observations: readonly TeamGoalObservation[],
  targetKickoffUtc: string,
  competitionId: string,
  baseline: TeamGoalBaseline,
  config: TeamGoalEngineConfig = DEFAULT_TEAM_GOAL_ENGINE_CONFIG,
): TeamGoalMarketEstimate {
  const marketKey = `${side}_team_over_${threshold - 1}_5`;
  const baselineProbability = baseline.probabilityByThreshold[threshold];
  const baselineSampleSize = baseline.sampleSizeByThreshold[threshold];
  const baselineIds = baseline.eventIdsByThreshold[threshold];
  const targetTime = timestamp(targetKickoffUtc);

  if (!targetTime) return emptyEstimate(marketKey, teamId, opponentId, threshold, baselineProbability, baselineSampleSize, 'invalid_target_kickoff');
  if (!teamId || !opponentId || teamId === opponentId || !competitionId) {
    return emptyEstimate(marketKey, teamId, opponentId, threshold, baselineProbability, baselineSampleSize, 'invalid_team_identity');
  }
  if (!Number.isFinite(baselineProbability) || baselineProbability < 0 || baselineProbability > 1 ||
      !Number.isInteger(baselineSampleSize) || baselineSampleSize < 0 ||
      !Array.isArray(baselineIds) || baselineIds.length !== baselineSampleSize ||
      new Set(baselineIds).size !== baselineIds.length || baselineIds.some((id) => !id?.trim())) {
    throw new Error('Invalid team-goal baseline');
  }
  if (!Number.isInteger(config.minimumSampleSize) || config.minimumSampleSize < 1 ||
      !Number.isInteger(config.minimumBaselineSampleSize) || config.minimumBaselineSampleSize < 1 ||
      !Number.isFinite(config.priorStrength) || config.priorStrength <= 0 ||
      !Number.isFinite(config.recencyHalfLifeDays) || config.recencyHalfLifeDays <= 0 ||
      !Number.isFinite(config.minimumConservativeEdge) || config.minimumConservativeEdge < 0 ||
      !Number.isFinite(config.zScore) || config.zScore <= 0) {
    throw new Error('Invalid team-goal engine configuration');
  }

  const seen = new Set<string>();
  const samples: Array<{ eventId: string; outcome: boolean; weight: number; source: 'attack' | 'defence' }> = [];
  for (const row of observations) {
    if (!row.complete || row.oddsUsed === true || row.competitionId !== competitionId) continue;
    const isAttack = row.teamId === teamId && row.side === side;
    const isDefence = row.teamId === opponentId && row.side === (side === 'home' ? 'away' : 'home');
    if (!isAttack && !isDefence) continue;
    if (!row.eventId || seen.has(`${row.teamId}:${row.eventId}`)) continue;
    const kickoff = timestamp(row.kickoffUtc);
    if (kickoff === null || kickoff >= targetTime) continue;
    if (![row.goalsFor, row.goalsAgainst].every((n) => Number.isInteger(n) && n >= 0)) continue;
    seen.add(`${row.teamId}:${row.eventId}`);
    const ageDays = (targetTime - kickoff) / 86_400_000;
    const weight = Math.pow(0.5, ageDays / config.recencyHalfLifeDays);
    samples.push({
      eventId: row.eventId,
      outcome: (isAttack ? row.goalsFor : row.goalsAgainst) >= threshold,
      weight,
      source: isAttack ? 'attack' : 'defence',
    });
  }

  const baselineIdSet = new Set(baselineIds);
  if (samples.some((sample) => baselineIdSet.has(sample.eventId))) {
    return emptyEstimate(marketKey, teamId, opponentId, threshold, baselineProbability, baselineSampleSize, 'overlapping_baseline_cohort');
  }

  const attackSamples = samples.filter((sample) => sample.source === 'attack');
  const defenceSamples = samples.filter((sample) => sample.source === 'defence');
  const weightSum = samples.reduce((sum, sample) => sum + sample.weight, 0);
  const weightSquares = samples.reduce((sum, sample) => sum + sample.weight * sample.weight, 0);
  const effectiveSampleSize = weightSquares > 0 ? weightSum * weightSum / weightSquares : 0;
  const weightedSuccesses = samples.reduce((sum, sample) => sum + (sample.outcome ? sample.weight : 0), 0);
  const estimatedProbability = weightSum > 0
    ? (weightedSuccesses + config.priorStrength * baselineProbability) / (weightSum + config.priorStrength)
    : baselineProbability;
  const lowerBound95 = lowerBound(estimatedProbability * effectiveSampleSize, effectiveSampleSize, config.zScore);
  const conservativeEdge = lowerBound95 - baselineProbability;
  const base = {
    marketKey, teamId, opponentId, threshold,
    sampleSize: samples.length,
    attackSampleSize: attackSamples.length,
    defenceSampleSize: defenceSamples.length,
    baselineSampleSize, effectiveSampleSize, baselineProbability,
    estimatedProbability, lowerBound95, conservativeEdge,
  };

  if (baselineSampleSize < config.minimumBaselineSampleSize) return { ...base, eligible: false, reason: 'insufficient_baseline_sample' };
  if (attackSamples.length < Math.ceil(config.minimumSampleSize / 2) ||
      defenceSamples.length < Math.ceil(config.minimumSampleSize / 2)) {
    return { ...base, eligible: false, reason: 'insufficient_team_or_opponent_history' };
  }
  if (samples.length < config.minimumSampleSize || effectiveSampleSize < config.minimumSampleSize * 0.7) {
    return { ...base, eligible: false, reason: 'insufficient_effective_sample' };
  }
  if (conservativeEdge < config.minimumConservativeEdge) return { ...base, eligible: false, reason: 'no_conservative_edge' };
  return { ...base, eligible: true, reason: null };
}
