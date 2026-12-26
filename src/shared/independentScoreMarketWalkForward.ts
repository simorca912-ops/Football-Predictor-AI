/**
 * Broad full-time-score market walk-forward audit.
 * Uses only ESPN final scores. For each target, the older historical cohort
 * supplies an independent market baseline and the newer cohort supplies model
 * observations. The cohorts never overlap and all rows precede the target.
 */
import {
  estimateIndependentMarket,
  type HistoricalMarketObservation,
  type MarketEngineConfig,
} from './independentMarketEngine.ts';
import { deriveMarketOutcome, type CompletedMarketMatch } from './independentMarketOutcomes.ts';
import type { IndependentEspnFixture } from '../../server/independentEspnHistory.ts';

export const SCORE_DERIVED_MARKET_KEYS = [
  'home', 'draw', 'away',
  'o15', 'o25', 'o35', 'btts',
  'home_team_over_0_5', 'home_team_over_1_5',
  'away_team_over_0_5', 'away_team_over_1_5',
  'home_clean_sheet', 'away_clean_sheet',
  'home_win_to_nil', 'away_win_to_nil',
  'hw-o25', 'hw-u25', 'hw-u35', 'aw-o25', 'aw-u25',
] as const;

export interface ScoreMarketMetric {
  marketKey: string;
  eligiblePredictions: number;
  abstentions: number;
  accuracy: number | null;
  baselineAccuracy: number | null;
  accuracyLift: number | null;
  brier: number | null;
  baselineBrier: number | null;
  brierSkill: number | null;
  logLoss: number | null;
  baselineLogLoss: number | null;
  logLossSkill: number | null;
  ece: number | null;
  meanProbability: number | null;
  observedFrequency: number | null;
  abstentionReasons: Record<string, number>;
}

export interface ScoreMarketWalkForwardReport {
  method: 'strict_chronological_disjoint_cohort_score_market_walk_forward';
  fixtureCount: number;
  marketMetrics: ScoreMarketMetric[];
  predictions: Array<{
    eventId: string; kickoffUtc: string; competitionId: string; marketKey: string;
    probability: number; baselineProbability: number; actual: boolean; conservativeEdge: number;
  }>;
  selectedPicks: Array<{
    eventId: string; kickoffUtc: string; competitionId: string; marketKey: string;
    probability: number; baselineProbability: number; actual: boolean; conservativeEdge: number;
  }>;
  selectedPickSummary: {
    count: number; accuracy: number | null; baselineAccuracy: number | null;
    accuracyLift: number | null; brierSkill: number | null; logLossSkill: number | null;
    ece: number | null; marketCounts: Record<string, number>;
  };
}

type ScoreRow = { p: number; baseline: number; actual: number };
const clamp = (p: number) => Math.min(1 - 1e-12, Math.max(1e-12, p));

function scoreMetrics(rows: readonly ScoreRow[], key: 'p' | 'baseline') {
  if (!rows.length) return { brier: null as number | null, logLoss: null as number | null, ece: null as number | null };
  const brier = rows.reduce((sum, row) => sum + (row[key] - row.actual) ** 2, 0) / rows.length;
  const logLoss = rows.reduce((sum, row) => {
    const p = clamp(row[key]);
    return sum - (row.actual * Math.log(p) + (1 - row.actual) * Math.log(1 - p));
  }, 0) / rows.length;
  let ece = 0;
  for (let bin = 0; bin < 10; bin++) {
    const selected = rows.filter((row) => row[key] >= bin / 10 &&
      (bin === 9 ? row[key] <= 1 : row[key] < (bin + 1) / 10));
    if (!selected.length) continue;
    const confidence = selected.reduce((sum, row) => sum + row[key], 0) / selected.length;
    const observed = selected.reduce((sum, row) => sum + row.actual, 0) / selected.length;
    ece += selected.length / rows.length * Math.abs(confidence - observed);
  }
  return { brier, logLoss, ece };
}

function summarize(rows: readonly ScoreRow[]) {
  const n = rows.length;
  const hits = rows.filter((r) => (r.p >= 0.5) === Boolean(r.actual)).length;
  const baselineHits = rows.filter((r) => (r.baseline >= 0.5) === Boolean(r.actual)).length;
  const model = scoreMetrics(rows, 'p');
  const baseline = scoreMetrics(rows, 'baseline');
  return {
    accuracy: n ? hits / n : null,
    baselineAccuracy: n ? baselineHits / n : null,
    accuracyLift: n ? (hits - baselineHits) / n : null,
    brier: model.brier, baselineBrier: baseline.brier,
    brierSkill: model.brier !== null && baseline.brier !== null && baseline.brier > 0 ? 1 - model.brier / baseline.brier : null,
    logLoss: model.logLoss, baselineLogLoss: baseline.logLoss,
    logLossSkill: model.logLoss !== null && baseline.logLoss !== null && baseline.logLoss > 0 ? 1 - model.logLoss / baseline.logLoss : null,
    ece: model.ece,
  };
}

function toCompleted(f: IndependentEspnFixture): CompletedMarketMatch {
  return {
    eventId: f.eventId, kickoffUtc: f.kickoffUtc, competitionId: f.competitionId,
    homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId, status: 'final',
    homeGoals: f.homeGoals, awayGoals: f.awayGoals, oddsUsed: false,
  };
}

export function runScoreMarketWalkForward(
  fixtures: readonly IndependentEspnFixture[],
  config: MarketEngineConfig,
  minimumBaselineShare = 0.4,
): ScoreMarketWalkForwardReport {
  if (!(minimumBaselineShare > 0 && minimumBaselineShare < 1)) throw new Error('minimumBaselineShare must be between 0 and 1');
  const unique = new Map<string, IndependentEspnFixture>();
  for (const fixture of fixtures) if (fixture.eventId && !unique.has(fixture.eventId)) unique.set(fixture.eventId, fixture);
  const ordered = [...unique.values()].sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc) || a.eventId.localeCompare(b.eventId));
  const outcomeByEvent = new Map<string, Map<string, boolean>>();
  for (const fixture of ordered) {
    const completed = toCompleted(fixture);
    const values = new Map<string, boolean>();
    for (const key of SCORE_DERIVED_MARKET_KEYS) {
      const value = deriveMarketOutcome(key, completed);
      if (value !== null) values.set(key, value);
    }
    outcomeByEvent.set(fixture.eventId, values);
  }

  const rowsByMarket = new Map<string, ScoreRow[]>(SCORE_DERIVED_MARKET_KEYS.map((key) => [key, []]));
  const reasonsByMarket = new Map<string, Record<string, number>>(SCORE_DERIVED_MARKET_KEYS.map((key) => [key, {}]));
  const predictions: ScoreMarketWalkForwardReport['predictions'] = [];
  const selectedPicks: ScoreMarketWalkForwardReport['selectedPicks'] = [];

  for (const target of ordered) {
    const history = ordered.filter((f) => f.competitionId === target.competitionId &&
      f.eventId !== target.eventId && f.kickoffUtc < target.kickoffUtc);
    const split = Math.floor(history.length * minimumBaselineShare);
    const baselineCohort = history.slice(0, split);
    const modelCohort = history.slice(split);
    if (!baselineCohort.length || !modelCohort.length) {
      for (const key of SCORE_DERIVED_MARKET_KEYS) {
        const reasons = reasonsByMarket.get(key)!;
        reasons.insufficient_disjoint_history = (reasons.insufficient_disjoint_history ?? 0) + 1;
      }
      continue;
    }
    const eligibleForTarget: ScoreMarketWalkForwardReport['selectedPicks'] = [];
    for (const key of SCORE_DERIVED_MARKET_KEYS) {
      const baselineValues = baselineCohort.map((f) => outcomeByEvent.get(f.eventId)?.get(key)).filter((v): v is boolean => v !== undefined);
      const modelValues = modelCohort.map((f) => outcomeByEvent.get(f.eventId)?.get(key)).filter((v): v is boolean => v !== undefined);
      if (!baselineValues.length || !modelValues.length) continue;
      const baselineIds = baselineCohort.filter((f) => outcomeByEvent.get(f.eventId)?.has(key)).map((f) => f.eventId);
      const observations: HistoricalMarketObservation[] = modelCohort.flatMap((f) => {
        const value = outcomeByEvent.get(f.eventId)?.get(key);
        return value === undefined ? [] : [{
          marketKey: key, kickoffUtc: f.kickoffUtc, observedOutcome: value,
          complete: true, eventId: f.eventId, competitionId: f.competitionId, oddsUsed: false,
        }];
      });
      const baseline = {
        probability: baselineValues.filter(Boolean).length / baselineValues.length,
        sampleSize: baselineValues.length,
        eventIds: baselineIds,
      };
      const estimate = estimateIndependentMarket(key, observations, target.kickoffUtc, target.competitionId, baseline, config);
      if (!estimate.eligible) {
        const reasons = reasonsByMarket.get(key)!;
        const reason = estimate.reason ?? 'unknown';
        reasons[reason] = (reasons[reason] ?? 0) + 1;
        continue;
      }
      const actual = outcomeByEvent.get(target.eventId)?.get(key);
      if (actual === undefined) continue;
      const pick = {
        eventId: target.eventId, kickoffUtc: target.kickoffUtc, competitionId: target.competitionId,
        marketKey: key, probability: estimate.estimatedProbability,
        baselineProbability: estimate.baselineProbability, actual, conservativeEdge: estimate.conservativeEdge,
      };
      predictions.push(pick);
      rowsByMarket.get(key)!.push({ p: pick.probability, baseline: pick.baselineProbability, actual: Number(actual) });
      eligibleForTarget.push(pick);
    }
    eligibleForTarget.sort((a, b) => b.conservativeEdge - a.conservativeEdge || b.probability - a.probability || a.marketKey.localeCompare(b.marketKey));
    if (eligibleForTarget.length) selectedPicks.push(eligibleForTarget[0]);
  }

  const marketMetrics = SCORE_DERIVED_MARKET_KEYS.map((marketKey) => {
    const rows = rowsByMarket.get(marketKey)!;
    const metrics = summarize(rows);
    return {
      marketKey, eligiblePredictions: rows.length, abstentions: ordered.length - rows.length,
      ...metrics, meanProbability: rows.length ? rows.reduce((s, r) => s + r.p, 0) / rows.length : null,
      observedFrequency: rows.length ? rows.reduce((s, r) => s + r.actual, 0) / rows.length : null,
      abstentionReasons: reasonsByMarket.get(marketKey)!,
    };
  });
  const selectedRows = selectedPicks.map((p) => ({ p: p.probability, baseline: p.baselineProbability, actual: Number(p.actual) }));
  const selectedMetrics = summarize(selectedRows);
  const marketCounts: Record<string, number> = {};
  for (const pick of selectedPicks) marketCounts[pick.marketKey] = (marketCounts[pick.marketKey] ?? 0) + 1;
  return {
    method: 'strict_chronological_disjoint_cohort_score_market_walk_forward',
    fixtureCount: ordered.length, marketMetrics, predictions, selectedPicks,
    selectedPickSummary: {
      count: selectedPicks.length, ...selectedMetrics, marketCounts,
    },
  };
}
