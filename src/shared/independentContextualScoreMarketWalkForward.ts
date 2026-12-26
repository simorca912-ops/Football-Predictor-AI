/**
 * Match-contextual 20-market walk-forward evaluator.
 * Uses the target home team's prior home fixtures and target away team's prior
 * away fixtures. Every observation strictly predates the target kickoff.
 * The competition baseline excludes every fixture involving either target team.
 * No odds or Poisson inputs are accepted.
 */
import {
  estimateIndependentMarket,
  type HistoricalMarketObservation,
  type MarketEngineConfig,
} from './independentMarketEngine.ts';
import { deriveMarketOutcome, type CompletedMarketMatch } from './independentMarketOutcomes.ts';
import type { IndependentEspnFixture } from '../../server/independentEspnHistory.ts';
import { SCORE_DERIVED_MARKET_KEYS } from './independentScoreMarketWalkForward.ts';

export interface ContextualMarketMetric {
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
  abstentionReasons: Record<string, number>;
}
type Prediction = {
  eventId: string; kickoffUtc: string; competitionId: string; marketKey: string;
  probability: number; baselineProbability: number; actual: boolean;
  conservativeEdge: number; homeRoleSamples: number; awayRoleSamples: number;
};
type ScoreRow = { p: number; baseline: number; actual: number };

function toCompleted(f: IndependentEspnFixture): CompletedMarketMatch {
  return {
    eventId: f.eventId, kickoffUtc: f.kickoffUtc, competitionId: f.competitionId,
    homeTeamId: f.homeTeamId, awayTeamId: f.awayTeamId, status: 'final',
    homeGoals: f.homeGoals, awayGoals: f.awayGoals, oddsUsed: false,
  };
}
function clamp(p: number): number { return Math.min(1 - 1e-12, Math.max(1e-12, p)); }
function score(rows: readonly ScoreRow[], key: 'p' | 'baseline') {
  if (!rows.length) return { brier: null as number | null, logLoss: null as number | null, ece: null as number | null };
  const brier = rows.reduce((s, r) => s + (r[key] - r.actual) ** 2, 0) / rows.length;
  const logLoss = rows.reduce((s, r) => {
    const p = clamp(r[key]);
    return s - (r.actual * Math.log(p) + (1 - r.actual) * Math.log(1 - p));
  }, 0) / rows.length;
  let ece = 0;
  for (let bin = 0; bin < 10; bin++) {
    const selected = rows.filter((r) => r[key] >= bin / 10 && (bin === 9 ? r[key] <= 1 : r[key] < (bin + 1) / 10));
    if (!selected.length) continue;
    const confidence = selected.reduce((s, r) => s + r[key], 0) / selected.length;
    const observed = selected.reduce((s, r) => s + r.actual, 0) / selected.length;
    ece += selected.length / rows.length * Math.abs(confidence - observed);
  }
  return { brier, logLoss, ece };
}
function summarize(rows: readonly ScoreRow[]) {
  if (!rows.length) return {
    accuracy: null as number | null, baselineAccuracy: null as number | null,
    accuracyLift: null as number | null, brier: null as number | null,
    baselineBrier: null as number | null, brierSkill: null as number | null,
    logLoss: null as number | null, baselineLogLoss: null as number | null,
    logLossSkill: null as number | null, ece: null as number | null,
  };
  const hits = rows.filter((r) => (r.p >= 0.5) === Boolean(r.actual)).length;
  const baselineHits = rows.filter((r) => (r.baseline >= 0.5) === Boolean(r.actual)).length;
  const model = score(rows, 'p');
  const baseline = score(rows, 'baseline');
  return {
    accuracy: hits / rows.length,
    baselineAccuracy: baselineHits / rows.length,
    accuracyLift: (hits - baselineHits) / rows.length,
    brier: model.brier, baselineBrier: baseline.brier,
    brierSkill: model.brier !== null && baseline.brier !== null && baseline.brier > 0 ? 1 - model.brier / baseline.brier : null,
    logLoss: model.logLoss, baselineLogLoss: baseline.logLoss,
    logLossSkill: model.logLoss !== null && baseline.logLoss !== null && baseline.logLoss > 0 ? 1 - model.logLoss / baseline.logLoss : null,
    ece: model.ece,
  };
}
function isHomeSpecific(key: string): boolean {
  return ['home_team_over_0_5', 'home_team_over_1_5', 'home_clean_sheet', 'home_win_to_nil'].includes(key);
}
function isAwaySpecific(key: string): boolean {
  return ['away_team_over_0_5', 'away_team_over_1_5', 'away_clean_sheet', 'away_win_to_nil'].includes(key);
}
function beforeKickoff<T extends { kickoffUtc: string }>(
  rows: readonly T[],
  kickoffUtc: string,
  limit = 500,
): T[] {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].kickoffUtc < kickoffUtc) low = mid + 1;
    else high = mid;
  }
  return rows.slice(Math.max(0, low - limit), low);
}

export function runContextualScoreMarketWalkForward(
  fixtures: readonly IndependentEspnFixture[],
  config: MarketEngineConfig,
  minimumRoleSamples = 20,
): {
  method: 'strict_chronological_match_contextual_role_matched_walk_forward';
  scope: 'match_conditioned';
  fixtureCount: number;
  marketMetrics: ContextualMarketMetric[];
  predictions: Prediction[];
  selectedPicks: Prediction[];
  selectedPickSummary: ReturnType<typeof summarize> & { count: number; marketCounts: Record<string, number> };
} {
  if (!Number.isInteger(minimumRoleSamples) || minimumRoleSamples < 1) throw new Error('minimumRoleSamples must be a positive integer');
  const unique = new Map<string, IndependentEspnFixture>();
  for (const f of fixtures) if (f.eventId && !unique.has(f.eventId)) unique.set(f.eventId, f);
  const ordered = [...unique.values()].filter((f) =>
    f.homeTeamId && f.awayTeamId && f.homeTeamId !== f.awayTeamId &&
    Number.isFinite(Date.parse(f.kickoffUtc)) &&
    Number.isInteger(f.homeGoals) && f.homeGoals >= 0 &&
    Number.isInteger(f.awayGoals) && f.awayGoals >= 0)
    .sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc) || a.eventId.localeCompare(b.eventId));

  const fixtureByEvent = new Map(ordered.map((fixture) => [fixture.eventId, fixture]));
  const competitionHistory = new Map<string, IndependentEspnFixture[]>();
  const homeRoleHistory = new Map<string, IndependentEspnFixture[]>();
  const awayRoleHistory = new Map<string, IndependentEspnFixture[]>();
  const historyKey = (competitionId: string, teamId: string) => `${competitionId}:${teamId}`;
  for (const fixture of ordered) {
    const competitionRows = competitionHistory.get(fixture.competitionId) ?? [];
    competitionRows.push(fixture);
    competitionHistory.set(fixture.competitionId, competitionRows);
    const homeKey = historyKey(fixture.competitionId, fixture.homeTeamId);
    const homeRows = homeRoleHistory.get(homeKey) ?? [];
    homeRows.push(fixture);
    homeRoleHistory.set(homeKey, homeRows);
    const awayKey = historyKey(fixture.competitionId, fixture.awayTeamId);
    const awayRows = awayRoleHistory.get(awayKey) ?? [];
    awayRows.push(fixture);
    awayRoleHistory.set(awayKey, awayRows);
  }
  const outcomes = new Map<string, Map<string, boolean>>();
  for (const f of ordered) {
    const values = new Map<string, boolean>();
    const completed = toCompleted(f);
    for (const key of SCORE_DERIVED_MARKET_KEYS) {
      const outcome = deriveMarketOutcome(key, completed);
      if (outcome !== null) values.set(key, outcome);
    }
    outcomes.set(f.eventId, values);
  }

  const rowsByMarket = new Map<string, ScoreRow[]>(SCORE_DERIVED_MARKET_KEYS.map((k) => [k, []]));
  const reasonsByMarket = new Map<string, Record<string, number>>(SCORE_DERIVED_MARKET_KEYS.map((k) => [k, {}]));
  const predictions: Prediction[] = [];
  const selectedPicks: Prediction[] = [];

  for (const target of ordered) {
    const priorCompetition = beforeKickoff(competitionHistory.get(target.competitionId) ?? [], target.kickoffUtc, 5000);
    const baselineFixtures: IndependentEspnFixture[] = [];
    for (let i = priorCompetition.length - 1; i >= 0 && baselineFixtures.length < 500; i--) {
      const f = priorCompetition[i];
      if (f.homeTeamId === target.homeTeamId || f.awayTeamId === target.homeTeamId ||
          f.homeTeamId === target.awayTeamId || f.awayTeamId === target.awayTeamId) continue;
      baselineFixtures.push(f);
    }
    const homeRole = beforeKickoff(
      homeRoleHistory.get(historyKey(target.competitionId, target.homeTeamId)) ?? [],
      target.kickoffUtc,
    );
    const awayRole = beforeKickoff(
      awayRoleHistory.get(historyKey(target.competitionId, target.awayTeamId)) ?? [],
      target.kickoffUtc,
    );
    const roleEvents = new Map<string, Set<'home' | 'away'>>();
    for (const f of homeRole) {
      const roles = roleEvents.get(f.eventId) ?? new Set<'home' | 'away'>();
      roles.add('home');
      roleEvents.set(f.eventId, roles);
    }
    for (const f of awayRole) {
      const roles = roleEvents.get(f.eventId) ?? new Set<'home' | 'away'>();
      roles.add('away');
      roleEvents.set(f.eventId, roles);
    }

    const eligible: Prediction[] = [];
    for (const key of SCORE_DERIVED_MARKET_KEYS) {
      const baselineValues = baselineFixtures
        .map((f) => outcomes.get(f.eventId)?.get(key))
        .filter((v): v is boolean => v !== undefined);
      const baselineIds = baselineFixtures
        .filter((f) => outcomes.get(f.eventId)?.has(key)).map((f) => f.eventId);
      const baseline = {
        probability: baselineValues.length ? baselineValues.filter(Boolean).length / baselineValues.length : 0.5,
        sampleSize: baselineValues.length,
        eventIds: baselineIds,
      };
      const selectedRole = [...roleEvents.entries()].filter(([, roles]) => {
        if (isHomeSpecific(key)) return roles.has('home');
        if (isAwaySpecific(key)) return roles.has('away');
        return true;
      });
      const homeRoleSamples = selectedRole.filter(([, roles]) => roles.has('home')).length;
      const awayRoleSamples = selectedRole.filter(([, roles]) => roles.has('away')).length;
      const roleHistorySufficient = isHomeSpecific(key)
        ? homeRoleSamples >= minimumRoleSamples
        : isAwaySpecific(key)
          ? awayRoleSamples >= minimumRoleSamples
          : homeRoleSamples >= minimumRoleSamples && awayRoleSamples >= minimumRoleSamples;
      const observations: HistoricalMarketObservation[] = selectedRole.flatMap(([eventId]) => {
        const f = fixtureByEvent.get(eventId);
        const outcome = outcomes.get(eventId)?.get(key);
        if (!f || outcome === undefined) return [];
        return [{
          marketKey: key, kickoffUtc: f.kickoffUtc, observedOutcome: outcome,
          complete: true, eventId, competitionId: f.competitionId, oddsUsed: false,
        }];
      });
      const estimate = estimateIndependentMarket(key, observations, target.kickoffUtc, target.competitionId, baseline, config);
      const reasons = reasonsByMarket.get(key)!;
      const reason = !roleHistorySufficient ? 'insufficient_role_matched_team_history' : estimate.reason;
      if (reason || !estimate.eligible) {
        const actualReason = reason ?? 'ineligible';
        reasons[actualReason] = (reasons[actualReason] ?? 0) + 1;
        continue;
      }
      const actual = outcomes.get(target.eventId)?.get(key);
      if (actual === undefined) continue;
      const prediction: Prediction = {
        eventId: target.eventId, kickoffUtc: target.kickoffUtc, competitionId: target.competitionId,
        marketKey: key, probability: estimate.estimatedProbability,
        baselineProbability: estimate.baselineProbability, actual,
        conservativeEdge: estimate.conservativeEdge, homeRoleSamples, awayRoleSamples,
      };
      predictions.push(prediction);
      rowsByMarket.get(key)!.push({ p: prediction.probability, baseline: prediction.baselineProbability, actual: Number(actual) });
      eligible.push(prediction);
    }
    eligible.sort((a, b) => b.conservativeEdge - a.conservativeEdge || b.probability - a.probability || a.marketKey.localeCompare(b.marketKey));
    if (eligible.length) selectedPicks.push(eligible[0]);
  }

  const marketMetrics = SCORE_DERIVED_MARKET_KEYS.map((marketKey) => {
    const rows = rowsByMarket.get(marketKey)!;
    return {
      marketKey, eligiblePredictions: rows.length, abstentions: ordered.length - rows.length,
      ...summarize(rows), abstentionReasons: reasonsByMarket.get(marketKey)!,
    };
  });
  const selectedRows = selectedPicks.map((p) => ({ p: p.probability, baseline: p.baselineProbability, actual: Number(p.actual) }));
  const marketCounts: Record<string, number> = {};
  for (const pick of selectedPicks) marketCounts[pick.marketKey] = (marketCounts[pick.marketKey] ?? 0) + 1;
  return {
    method: 'strict_chronological_match_contextual_role_matched_walk_forward',
    scope: 'match_conditioned',
    fixtureCount: ordered.length,
    marketMetrics, predictions, selectedPicks,
    selectedPickSummary: { count: selectedPicks.length, ...summarize(selectedRows), marketCounts },
  };
}
