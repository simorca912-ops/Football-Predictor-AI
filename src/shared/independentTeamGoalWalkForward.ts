/**
 * Strict chronological walk-forward evaluation for team-conditioned goal markets.
 * Only fixtures strictly earlier than each target kickoff can enter its history.
 */

import {
  estimateTeamGoalMarket,
  type TeamGoalEngineConfig,
  type TeamGoalMarketEstimate,
  DEFAULT_TEAM_GOAL_ENGINE_CONFIG,
} from './independentTeamGoalEngine.ts';
import {
  buildTeamGoalResearchBundle,
  type IndependentEspnFixture,
} from '../../server/independentEspnHistory.ts';

export interface TeamGoalWalkForwardMarketMetrics {
  marketKey: string;
  predictions: number;
  baselineN: number;
  accuracy: number | null;
  baselineAccuracy: number | null;
  accuracyLift: number | null;
  accuracyWilson95: [number, number] | null;
  brier: number | null;
  baselineBrier: number | null;
  brierSkill: number | null;
  logLoss: number | null;
  baselineLogLoss: number | null;
  logLossSkill: number | null;
  ece: number | null;
  baselineEce: number | null;
  abstentions: number;
  insufficientHistory: number;
  noConservativeEdge: number;
  abstentionReasons: Record<string, number>;
  maxAttackHistory: number;
  maxDefenceHistory: number;
  maxCombinedHistory: number;
  maxBaselineHistory: number;
  meanPredictedProbability: number | null;
  observedFrequency: number | null;
}

export interface TeamGoalWalkForwardReport {
  source: 'ESPN';
  method: 'strict_chronological_team_conditioned_walk_forward';
  fixtureCount: number;
  marketMetrics: TeamGoalWalkForwardMarketMetrics[];
  predictions: Array<{
    eventId: string;
    kickoffUtc: string;
    competitionId: string;
    marketKey: string;
    probability: number;
    baselineProbability: number;
    actual: boolean;
    sampleSize: number;
    attackSampleSize: number;
    defenceSampleSize: number;
    baselineSampleSize: number;
  }>;
}

type ScoredPrediction = { p: number; baseline: number; actual: number };

function clampProbability(value: number): number {
  return Math.min(1 - 1e-12, Math.max(1e-12, value));
}

function logLoss(rows: readonly ScoredPrediction[], key: 'p' | 'baseline'): number | null {
  if (!rows.length) return null;
  return rows.reduce((sum, row) => {
    const p = clampProbability(row[key]);
    return sum - (row.actual * Math.log(p) + (1 - row.actual) * Math.log(1 - p));
  }, 0) / rows.length;
}

function brier(rows: readonly ScoredPrediction[], key: 'p' | 'baseline'): number | null {
  if (!rows.length) return null;
  return rows.reduce((sum, row) => sum + (row[key] - row.actual) ** 2, 0) / rows.length;
}

function ece(rows: readonly ScoredPrediction[], key: 'p' | 'baseline', bins = 10): number | null {
  if (!rows.length) return null;
  let total = 0;
  for (let bin = 0; bin < bins; bin++) {
    const low = bin / bins;
    const high = (bin + 1) / bins;
    const selected = rows.filter((row) => row[key] >= low && (bin === bins - 1 ? row[key] <= high : row[key] < high));
    if (!selected.length) continue;
    const confidence = selected.reduce((sum, row) => sum + row[key], 0) / selected.length;
    const observed = selected.reduce((sum, row) => sum + row.actual, 0) / selected.length;
    total += selected.length / rows.length * Math.abs(confidence - observed);
  }
  return total;
}

function wilson(successes: number, n: number): [number, number] | null {
  if (!n) return null;
  const z = 1.96;
  const p = successes / n;
  const z2 = z * z;
  const denominator = 1 + z2 / n;
  const centre = p + z2 / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) / n) + z2 / (4 * n * n));
  return [Math.max(0, (centre - margin) / denominator), Math.min(1, (centre + margin) / denominator)];
}

function metrics(
  marketKey: string,
  rows: readonly ScoredPrediction[],
  abstentions: number,
  insufficientHistory: number,
  noConservativeEdge: number,
  diagnostics: { reasons: Record<string, number>; maxAttack: number; maxDefence: number; maxCombined: number; maxBaseline: number },
): TeamGoalWalkForwardMarketMetrics {
  const n = rows.length;
  const hits = rows.filter((row) => (row.p >= 0.5) === (row.actual === 1)).length;
  const baselineHits = rows.filter((row) => (row.baseline >= 0.5) === (row.actual === 1)).length;
  const candidateBrier = brier(rows, 'p');
  const baselineBrier = brier(rows, 'baseline');
  const candidateLogLoss = logLoss(rows, 'p');
  const baselineLogLoss = logLoss(rows, 'baseline');
  return {
    marketKey,
    predictions: n,
    baselineN: n,
    accuracy: n ? hits / n : null,
    baselineAccuracy: n ? baselineHits / n : null,
    accuracyLift: n ? (hits - baselineHits) / n : null,
    accuracyWilson95: wilson(hits, n),
    brier: candidateBrier,
    baselineBrier,
    brierSkill: candidateBrier !== null && baselineBrier !== null && baselineBrier > 0
      ? 1 - candidateBrier / baselineBrier : null,
    logLoss: candidateLogLoss,
    baselineLogLoss,
    logLossSkill: candidateLogLoss !== null && baselineLogLoss !== null && baselineLogLoss > 0
      ? 1 - candidateLogLoss / baselineLogLoss : null,
    ece: ece(rows, 'p'),
    baselineEce: ece(rows, 'baseline'),
    abstentions,
    insufficientHistory,
    noConservativeEdge,
    abstentionReasons: diagnostics.reasons,
    maxAttackHistory: diagnostics.maxAttack,
    maxDefenceHistory: diagnostics.maxDefence,
    maxCombinedHistory: diagnostics.maxCombined,
    maxBaselineHistory: diagnostics.maxBaseline,
    meanPredictedProbability: n ? rows.reduce((sum, row) => sum + row.p, 0) / n : null,
    observedFrequency: n ? rows.reduce((sum, row) => sum + row.actual, 0) / n : null,
  };
}

/**
 * Evaluates four team-goal markets. A market contributes a prediction only when
 * the configured minimum histories, independent baseline and conservative edge
 * gates all pass. All other fixtures remain explicit abstentions.
 */
export function runTeamGoalWalkForward(
  fixtures: readonly IndependentEspnFixture[],
  config: TeamGoalEngineConfig = DEFAULT_TEAM_GOAL_ENGINE_CONFIG,
): TeamGoalWalkForwardReport {
  const unique = new Map<string, IndependentEspnFixture>();
  for (const fixture of fixtures) {
    if (fixture.eventId && !unique.has(fixture.eventId)) unique.set(fixture.eventId, fixture);
  }
  const ordered = [...unique.values()].sort((a, b) =>
    a.kickoffUtc.localeCompare(b.kickoffUtc) || a.eventId.localeCompare(b.eventId));
  const keys = ['home_team_over_0_5', 'home_team_over_1_5', 'away_team_over_0_5', 'away_team_over_1_5'];
  const rowsByMarket = new Map<string, ScoredPrediction[]>(keys.map((key) => [key, []]));
  const predictions: TeamGoalWalkForwardReport['predictions'] = [];
  const counts = new Map(keys.map((key) => [key, { abstentions: 0, insufficientHistory: 0, noConservativeEdge: 0, reasons: {} as Record<string, number>, maxAttack: 0, maxDefence: 0, maxCombined: 0, maxBaseline: 0 }]));

  for (const target of ordered) {
    const bundle = buildTeamGoalResearchBundle(ordered, target);
    for (const side of ['home', 'away'] as const) {
      const teamId = side === 'home' ? target.homeTeamId : target.awayTeamId;
      const opponentId = side === 'home' ? target.awayTeamId : target.homeTeamId;
      const baseline = side === 'home' ? bundle.homeBaseline : bundle.awayBaseline;
      for (const threshold of [1, 2] as const) {
        const estimate: TeamGoalMarketEstimate = estimateTeamGoalMarket(
          side, threshold, teamId, opponentId, bundle.observations,
          target.kickoffUtc, target.competitionId, baseline, config,
        );
        const counter = counts.get(estimate.marketKey)!;
        counter.maxAttack = Math.max(counter.maxAttack, estimate.attackSampleSize);
        counter.maxDefence = Math.max(counter.maxDefence, estimate.defenceSampleSize);
        counter.maxCombined = Math.max(counter.maxCombined, estimate.sampleSize);
        counter.maxBaseline = Math.max(counter.maxBaseline, estimate.baselineSampleSize);
        if (!estimate.eligible) {
          counter.abstentions++;
          counter.reasons[estimate.reason ?? 'unknown'] = (counter.reasons[estimate.reason ?? 'unknown'] ?? 0) + 1;
          if (estimate.reason === 'insufficient_team_or_opponent_history' ||
              estimate.reason === 'insufficient_effective_sample' ||
              estimate.reason === 'insufficient_baseline_sample') counter.insufficientHistory++;
          if (estimate.reason === 'no_conservative_edge') counter.noConservativeEdge++;
          continue;
        }
        const actualGoals = side === 'home' ? target.homeGoals : target.awayGoals;
        const row = {
          p: estimate.estimatedProbability,
          baseline: estimate.baselineProbability,
          actual: Number(actualGoals >= threshold),
        };
        rowsByMarket.get(estimate.marketKey)!.push(row);
        predictions.push({
          eventId: target.eventId,
          kickoffUtc: target.kickoffUtc,
          competitionId: target.competitionId,
          marketKey: estimate.marketKey,
          probability: estimate.estimatedProbability,
          baselineProbability: estimate.baselineProbability,
          actual: Boolean(row.actual),
          sampleSize: estimate.sampleSize,
          attackSampleSize: estimate.attackSampleSize,
          defenceSampleSize: estimate.defenceSampleSize,
          baselineSampleSize: estimate.baselineSampleSize,
        });
      }
    }
  }

  return {
    source: 'ESPN',
    method: 'strict_chronological_team_conditioned_walk_forward',
    fixtureCount: ordered.length,
    marketMetrics: keys.map((key) => {
      const count = counts.get(key)!;
      return metrics(key, rowsByMarket.get(key)!, count.abstentions, count.insufficientHistory, count.noConservativeEdge, { reasons: count.reasons, maxAttack: count.maxAttack, maxDefence: count.maxDefence, maxCombined: count.maxCombined, maxBaseline: count.maxBaseline });
    }),
    predictions,
  };
}
