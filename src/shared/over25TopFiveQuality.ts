import type { PoissonPrediction, TeamDetailedAnalysis } from './types.ts';

type Over25QualityInput = {
  home: Pick<TeamDetailedAnalysis, 'last5Matches' | 'seasonOverall'>;
  away: Pick<TeamDetailedAnalysis, 'last5Matches' | 'seasonOverall'>;
  poisson: Pick<PoissonPrediction, 'lambdaHome' | 'lambdaAway' | 'leagueAvgHomeGoals' | 'leagueAvgAwayGoals' | 'usedLeagueBaselineFallback'>;
};

/**
 * Conservative eligibility gate for the dedicated Over 2.5 shortlist.
 * It does not alter Poisson lambdas or probabilities; it only rejects
 * fixtures whose supporting inputs are incomplete or use league priors.
 */
export function getOver25TopFiveDataQualityReason(input: Over25QualityInput): string | null {
  if (input.poisson.usedLeagueBaselineFallback) {
    return 'league baseline fallback was used';
  }

  for (const [side, team] of [['home', input.home], ['away', input.away]] as const) {
    if (team.last5Matches.length !== 5) {
      return `${side} team has fewer than five recent matches`;
    }

    const season = team.seasonOverall;
    if (!season || season.played < 5) {
      return `${side} team has fewer than five season matches`;
    }

    if (
      !Number.isFinite(season.goalsFor) ||
      !Number.isFinite(season.goalsAgainst) ||
      season.goalsFor < 0 ||
      season.goalsAgainst < 0 ||
      !Number.isFinite(season.avgGoalsFor) ||
      !Number.isFinite(season.avgGoalsAgainst)
    ) {
      return `${side} team season goal data is incomplete`;
    }

    if (team.last5Matches.some((match) =>
      !Number.isFinite(match.goalsFor) ||
      !Number.isFinite(match.goalsAgainst) ||
      match.goalsFor < 0 ||
      match.goalsAgainst < 0
    )) {
      return `${side} team recent goal data is incomplete`;
    }
  }

  if (
    !Number.isFinite(input.poisson.lambdaHome) ||
    !Number.isFinite(input.poisson.lambdaAway) ||
    input.poisson.lambdaHome < 0 ||
    input.poisson.lambdaAway < 0 ||
    !Number.isFinite(input.poisson.leagueAvgHomeGoals) ||
    !Number.isFinite(input.poisson.leagueAvgAwayGoals) ||
    input.poisson.leagueAvgHomeGoals <= 0 ||
    input.poisson.leagueAvgAwayGoals <= 0
  ) {
    return 'Poisson goal inputs are invalid';
  }

  return null;
}
