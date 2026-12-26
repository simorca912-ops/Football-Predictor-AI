/**
 * Research-only empirical selector for the independent market engine.
 *
 * Inputs must be a point-in-time slice of completed, identity-verified matches.
 * The caller is responsible for obtaining the slice without look-ahead and
 * supplying a baseline from a separate, pre-kickoff reference cohort. This
 * module independently enforces timestamps, completeness, odds exclusion,
 * minimum sample size, and a conservative lower-bound edge gate.
 *
 * It does not import or call the production Poisson engine.
 */

export interface HistoricalMarketObservation {
  marketKey: string;
  kickoffUtc: string;
  observedOutcome: boolean;
  complete: boolean;
  eventId: string;
  competitionId: string;
  oddsUsed?: boolean;
}

export interface MarketEngineConfig {
  minimumSampleSize: number;
  minimumBaselineSampleSize: number;
  priorStrength: number;
  recencyHalfLifeDays: number;
  minimumConservativeEdge: number;
  zScore: number;
}

export interface MarketBaseline {
  probability: number;
  sampleSize: number;
  eventIds: readonly string[];
}

export interface MarketEstimate {
  marketKey: string;
  sampleSize: number;
  baselineSampleSize: number;
  effectiveSampleSize: number;
  baselineProbability: number;
  estimatedProbability: number;
  lowerBound95: number;
  conservativeEdge: number;
  eligible: boolean;
  reason: string | null;
}

export interface IndependentMarketSelection {
  status: 'selected' | 'abstain';
  selectedMarket: string | null;
  selectedProbability: number | null;
  estimates: MarketEstimate[];
  reason: string | null;
}

export const DEFAULT_MARKET_ENGINE_CONFIG: Readonly<MarketEngineConfig> = {
  minimumSampleSize: 100,
  minimumBaselineSampleSize: 100,
  priorStrength: 30,
  recencyHalfLifeDays: 180,
  minimumConservativeEdge: 0.01,
  zScore: 1.96,
};

function validTimestamp(value: string): number | null {
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function wilsonLowerBound(successes: number, trials: number, z: number): number {
  if (trials <= 0) return 0;
  const p = successes / trials;
  const z2 = z * z;
  const denominator = 1 + z2 / trials;
  const centre = p + z2 / (2 * trials);
  const margin = z * Math.sqrt((p * (1 - p) / trials) + (z2 / (4 * trials * trials)));
  return Math.max(0, (centre - margin) / denominator);
}

function clampProbability(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function estimateIndependentMarket(
  marketKey: string,
  observations: readonly HistoricalMarketObservation[],
  targetKickoffUtc: string,
  competitionId: string,
  baseline: MarketBaseline,
  config: MarketEngineConfig = DEFAULT_MARKET_ENGINE_CONFIG,
): MarketEstimate {
  const targetTime = validTimestamp(targetKickoffUtc);
  if (!targetTime) {
    return { marketKey, sampleSize: 0, baselineSampleSize: baseline.sampleSize, effectiveSampleSize: 0, baselineProbability: baseline.probability, estimatedProbability: 0, lowerBound95: 0, conservativeEdge: 0, eligible: false, reason: 'invalid_target_kickoff' };
  }
  if (!Number.isFinite(baseline.probability) || baseline.probability < 0 || baseline.probability > 1 || !Number.isInteger(baseline.sampleSize) || baseline.sampleSize < 0 || !Array.isArray(baseline.eventIds) || baseline.eventIds.length !== baseline.sampleSize || new Set(baseline.eventIds).size !== baseline.eventIds.length || baseline.eventIds.some((id) => typeof id !== 'string' || !id.trim())) throw new Error('Invalid independent market baseline');
  const baselineProbability = baseline.probability;
  if (!Number.isInteger(config.minimumSampleSize) || !Number.isInteger(config.minimumBaselineSampleSize) || config.minimumBaselineSampleSize < 1 || config.minimumSampleSize < 1 ||
      !Number.isFinite(config.priorStrength) || config.priorStrength <= 0 ||
      !Number.isFinite(config.recencyHalfLifeDays) || config.recencyHalfLifeDays <= 0 ||
      !Number.isFinite(config.minimumConservativeEdge) || config.minimumConservativeEdge < 0 ||
      !Number.isFinite(config.zScore) || config.zScore <= 0) {
    throw new Error('Invalid independent market engine configuration');
  }

  const seen = new Set<string>();
  const usable: Array<{ outcome: boolean; weight: number }> = [];
  for (const row of observations) {
    if (row.marketKey !== marketKey || !row.complete || row.oddsUsed === true) continue;
    if (!row.eventId || seen.has(row.eventId)) continue;
    if (row.competitionId !== competitionId) continue;
    const kickoff = validTimestamp(row.kickoffUtc);
    if (kickoff === null || kickoff >= targetTime) continue;
    seen.add(row.eventId);
    const ageDays = (targetTime - kickoff) / 86_400_000;
    const weight = Math.pow(0.5, ageDays / config.recencyHalfLifeDays);
    usable.push({ outcome: row.observedOutcome, weight });
  }

  const sampleSize = usable.length;
  const baselineIds = new Set(baseline.eventIds);
  if ([...seen].some((eventId) => baselineIds.has(eventId))) {
    return { marketKey, sampleSize, baselineSampleSize: baseline.sampleSize, effectiveSampleSize: 0, baselineProbability, estimatedProbability: baselineProbability, lowerBound95: 0, conservativeEdge: -baselineProbability, eligible: false, reason: 'overlapping_baseline_cohort' };
  }
  const weightSum = usable.reduce((sum, row) => sum + row.weight, 0);
  const weightSquareSum = usable.reduce((sum, row) => sum + row.weight * row.weight, 0);
  const effectiveSampleSize = weightSquareSum > 0 ? (weightSum * weightSum) / weightSquareSum : 0;
  const weightedSuccesses = usable.reduce((sum, row) => sum + (row.outcome ? row.weight : 0), 0);
  const posteriorProbability = weightSum > 0
    ? (weightedSuccesses + config.priorStrength * baselineProbability) / (weightSum + config.priorStrength)
    : baselineProbability;
  const lowerBound95 = wilsonLowerBound(
    clampProbability(posteriorProbability) * effectiveSampleSize,
    effectiveSampleSize,
    config.zScore,
  );
  const conservativeEdge = lowerBound95 - baselineProbability;

  if (baseline.sampleSize < config.minimumBaselineSampleSize) {
    return { marketKey, sampleSize, baselineSampleSize: baseline.sampleSize, effectiveSampleSize, baselineProbability, estimatedProbability: posteriorProbability, lowerBound95, conservativeEdge, eligible: false, reason: 'insufficient_baseline_sample' };
  }
  if (sampleSize < config.minimumSampleSize) {
    return { marketKey, sampleSize, baselineSampleSize: baseline.sampleSize, effectiveSampleSize, baselineProbability, estimatedProbability: posteriorProbability, lowerBound95, conservativeEdge, eligible: false, reason: 'insufficient_sample' };
  }
  if (effectiveSampleSize < config.minimumSampleSize * 0.7) {
    return { marketKey, sampleSize, baselineSampleSize: baseline.sampleSize, effectiveSampleSize, baselineProbability, estimatedProbability: posteriorProbability, lowerBound95, conservativeEdge, eligible: false, reason: 'insufficient_effective_sample' };
  }
  if (conservativeEdge < config.minimumConservativeEdge) {
    return { marketKey, sampleSize, baselineSampleSize: baseline.sampleSize, effectiveSampleSize, baselineProbability, estimatedProbability: posteriorProbability, lowerBound95, conservativeEdge, eligible: false, reason: 'no_conservative_edge' };
  }

  return { marketKey, sampleSize, baselineSampleSize: baseline.sampleSize, effectiveSampleSize, baselineProbability, estimatedProbability: posteriorProbability, lowerBound95, conservativeEdge, eligible: true, reason: null };
}

export function selectIndependentMarket(
  marketKeys: readonly string[],
  observations: readonly HistoricalMarketObservation[],
  targetKickoffUtc: string,
  competitionId: string,
  baselinesByMarket: Readonly<Record<string, MarketBaseline>>,
  config: MarketEngineConfig = DEFAULT_MARKET_ENGINE_CONFIG,
): IndependentMarketSelection {
  const uniqueKeys = [...new Set(marketKeys)].filter(Boolean);
  const estimates = uniqueKeys
    .filter((key) => baselinesByMarket[key] !== undefined)
    .map((key) => estimateIndependentMarket(key, observations, targetKickoffUtc, competitionId, baselinesByMarket[key], config))
    .sort((a, b) => b.conservativeEdge - a.conservativeEdge || b.lowerBound95 - a.lowerBound95 || a.marketKey.localeCompare(b.marketKey));
  const selected = estimates.find((estimate) => estimate.eligible);
  if (!selected) {
    return { status: 'abstain', selectedMarket: null, selectedProbability: null, estimates, reason: estimates.length ? 'no_market_passed_conservative_gate' : 'no_candidate_markets' };
  }
  return {
    status: 'selected',
    selectedMarket: selected.marketKey,
    selectedProbability: selected.estimatedProbability,
    estimates,
    reason: null,
  };
}
