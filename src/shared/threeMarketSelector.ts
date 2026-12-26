/**
 * Live inference for the three-market selector approved after the 10k exploratory run.
 * This is isolated from the production Poisson implementation and consumes only
 * completed ESPN score history available strictly before the target fixture date.
 */

export interface SelectorHistoryFixture {
  eventId: string;
  kickoffUtc: string;
  competitionId: string;
  homeTeamId: string;
  awayTeamId: string;
  homeGoals: number;
  awayGoals: number;
}

export interface ThreeMarketTarget {
  eventId: string;
  kickoffUtc: string;
  competitionId: string;
  homeTeamId: string;
  awayTeamId: string;
}

export type ThreeMarketKey = 'TOTAL_O0.5' | 'H_U3.5' | 'A_U3.5';

export interface ThreeMarketEstimate {
  marketKey: ThreeMarketKey;
  probability: number;
}

export interface ThreeMarketPrediction {
  eventId: string;
  status: 'selected' | 'abstain';
  selectedMarket: ThreeMarketKey | null;
  selectedProbability: number | null;
  expectedHomeGoals: number | null;
  expectedAwayGoals: number | null;
  homeHistoryCount: number;
  awayHistoryCount: number;
  leagueHistoryCount: number;
  estimates: ThreeMarketEstimate[];
  reason: string | null;
  modelVersion: 'selector-three-market-v1';
  oddsUsed: false;
}

function poissonProbabilityAtMost(threshold: number, lambda: number): number {
  let term = Math.exp(-lambda);
  let total = term;
  for (let goals = 1; goals <= threshold; goals += 1) {
    term *= lambda / goals;
    total += term;
  }
  return Math.max(0, Math.min(1, total));
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function abstain(target: ThreeMarketTarget, reason: string, counts = { home: 0, away: 0, league: 0 }): ThreeMarketPrediction {
  return {
    eventId: target.eventId,
    status: 'abstain',
    selectedMarket: null,
    selectedProbability: null,
    expectedHomeGoals: null,
    expectedAwayGoals: null,
    homeHistoryCount: counts.home,
    awayHistoryCount: counts.away,
    leagueHistoryCount: counts.league,
    estimates: [],
    reason,
    modelVersion: 'selector-three-market-v1',
    oddsUsed: false,
  };
}

/**
 * Reproduces the score-history lambda recipe used by the raw-max selector,
 * while restricting candidate selection to the three agreed markets.
 * Same-day prior fixtures are excluded to match the historical evaluation.
 */
export function predictThreeMarketSelector(
  target: ThreeMarketTarget,
  history: readonly SelectorHistoryFixture[],
): ThreeMarketPrediction {
  const targetTime = Date.parse(target.kickoffUtc);
  if (!target.eventId || !target.competitionId || !target.homeTeamId || !target.awayTeamId ||
      target.homeTeamId === target.awayTeamId || !Number.isFinite(targetTime)) {
    return abstain(target, 'invalid_target_fixture');
  }

  const targetDate = target.kickoffUtc.slice(0, 10);
  const priorLeague = history.filter((fixture) => {
    const time = Date.parse(fixture.kickoffUtc);
    return fixture.competitionId === target.competitionId && fixture.eventId !== target.eventId &&
      Number.isFinite(time) && fixture.kickoffUtc.slice(0, 10) < targetDate && time < targetTime &&
      fixture.homeTeamId !== fixture.awayTeamId &&
      [fixture.homeGoals, fixture.awayGoals].every((goals) => Number.isInteger(goals) && goals >= 0);
  }).sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc));

  const homeHistory = priorLeague.filter((fixture) =>
    fixture.homeTeamId === target.homeTeamId || fixture.awayTeamId === target.homeTeamId).slice(-10);
  const awayHistory = priorLeague.filter((fixture) =>
    fixture.homeTeamId === target.awayTeamId || fixture.awayTeamId === target.awayTeamId).slice(-10);
  const counts = { home: homeHistory.length, away: awayHistory.length, league: priorLeague.length };
  if (homeHistory.length < 3 || awayHistory.length < 3 || priorLeague.length < 20) {
    return abstain(target, 'insufficient_prior_history', counts);
  }

  const averageHomeGoals = mean(priorLeague.map((fixture) => fixture.homeGoals));
  const averageAwayGoals = mean(priorLeague.map((fixture) => fixture.awayGoals));
  const leagueMidpoint = (averageHomeGoals + averageAwayGoals) / 2;
  if (!(leagueMidpoint > 0)) return abstain(target, 'invalid_league_goal_baseline', counts);

  const homeFor = mean(homeHistory.map((fixture) =>
    fixture.homeTeamId === target.homeTeamId ? fixture.homeGoals : fixture.awayGoals));
  const homeAgainst = mean(homeHistory.map((fixture) =>
    fixture.homeTeamId === target.homeTeamId ? fixture.awayGoals : fixture.homeGoals));
  const awayFor = mean(awayHistory.map((fixture) =>
    fixture.homeTeamId === target.awayTeamId ? fixture.homeGoals : fixture.awayGoals));
  const awayAgainst = mean(awayHistory.map((fixture) =>
    fixture.homeTeamId === target.awayTeamId ? fixture.awayGoals : fixture.homeGoals));

  const clampLambda = (value: number) => Math.max(0.15, Math.min(3.5, value));
  const lambdaHome = clampLambda(averageHomeGoals * (0.5 * homeFor / leagueMidpoint + 0.5) * (0.5 * awayAgainst / leagueMidpoint + 0.5));
  const lambdaAway = clampLambda(averageAwayGoals * (0.5 * awayFor / leagueMidpoint + 0.5) * (0.5 * homeAgainst / leagueMidpoint + 0.5));

  const estimates: ThreeMarketEstimate[] = [
    { marketKey: 'TOTAL_O0.5', probability: 1 - Math.exp(-(lambdaHome + lambdaAway)) },
    { marketKey: 'H_U3.5', probability: poissonProbabilityAtMost(3, lambdaHome) },
    { marketKey: 'A_U3.5', probability: poissonProbabilityAtMost(3, lambdaAway) },
  ];
  const selected = estimates.reduce((best, item) => item.probability > best.probability ? item : best, estimates[0]);
  return {
    eventId: target.eventId,
    status: 'selected',
    selectedMarket: selected.marketKey,
    selectedProbability: selected.probability,
    expectedHomeGoals: lambdaHome,
    expectedAwayGoals: lambdaAway,
    homeHistoryCount: homeHistory.length,
    awayHistoryCount: awayHistory.length,
    leagueHistoryCount: priorLeague.length,
    estimates,
    reason: null,
    modelVersion: 'selector-three-market-v1',
    oddsUsed: false,
  };
}
