/**
 * Converts completed, provider-normalized match records into market outcomes.
 * No prediction logic, odds, or production Poisson imports are used here.
 * Missing or inconsistent source statistics produce null, never a false/zero.
 */

export interface CompletedMarketMatch {
  eventId: string;
  kickoffUtc: string;
  competitionId: string;
  homeTeamId: string;
  awayTeamId: string;
  status: 'final' | 'in_progress' | 'scheduled' | 'unknown';
  homeGoals: number | null;
  awayGoals: number | null;
  halfTimeHomeGoals?: number | null;
  halfTimeAwayGoals?: number | null;
  cornersHome?: number | null;
  cornersAway?: number | null;
  yellowCardsHome?: number | null;
  yellowCardsAway?: number | null;
  eventStatsComplete?: boolean;
  oddsUsed?: boolean;
}

export interface DerivedMarketOutcome {
  marketKey: string;
  eventId: string;
  kickoffUtc: string;
  competitionId: string;
  observedOutcome: boolean | null;
  complete: boolean;
  oddsUsed: false;
}

function isCount(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidMatchIdentity(match: CompletedMarketMatch): boolean {
  return Boolean(match.eventId && match.competitionId && match.homeTeamId && match.awayTeamId) &&
    Number.isFinite(Date.parse(match.kickoffUtc)) && /(?:Z|[+-]\d{2}:\d{2})$/.test(match.kickoffUtc);
}

function totalGoals(match: CompletedMarketMatch): number | null {
  if (!isCount(match.homeGoals) || !isCount(match.awayGoals)) return null;
  return match.homeGoals + match.awayGoals;
}

function periodGoals(match: CompletedMarketMatch): { firstHome: number; firstAway: number; secondHome: number; secondAway: number } | null {
  if (!isCount(match.homeGoals) || !isCount(match.awayGoals) ||
      !isCount(match.halfTimeHomeGoals) || !isCount(match.halfTimeAwayGoals)) return null;
  if (match.halfTimeHomeGoals > match.homeGoals || match.halfTimeAwayGoals > match.awayGoals) return null;
  return {
    firstHome: match.halfTimeHomeGoals,
    firstAway: match.halfTimeAwayGoals,
    secondHome: match.homeGoals - match.halfTimeHomeGoals,
    secondAway: match.awayGoals - match.halfTimeAwayGoals,
  };
}

function deriveScoreOutcome(key: string, match: CompletedMarketMatch): boolean | null {
  if (!isCount(match.homeGoals) || !isCount(match.awayGoals)) return null;
  const home = match.homeGoals;
  const away = match.awayGoals;
  const total = home + away;
  const exact: Record<string, boolean> = {
    home: home > away,
    draw: home === away,
    away: home < away,
    o15: total >= 2,
    u15: total <= 1,
    o25: total >= 3,
    u25: total <= 2,
    o35: total >= 4,
    u35: total <= 3,
    btts: home >= 1 && away >= 1,
    nobtts: home === 0 || away === 0,
    'hw-o25': home > away && total >= 3,
    'hw-u25': home > away && total <= 2,
    'hw-u35': home > away && total <= 3,
    'aw-o25': away > home && total >= 3,
    'aw-u25': away > home && total <= 2,
    'aw-u35': away > home && total <= 3,
    'ft_over_1_5': total >= 2,
    'ft_over_2_5': total >= 3,
    'btts_yes': home >= 1 && away >= 1,
    'btts_no': home === 0 || away === 0,
    'ft_over_3_5': total >= 4,
    'home_team_over_0_5': home >= 1,
    'home_team_over_1_5': home >= 2,
    'away_team_over_0_5': away >= 1,
    'away_team_over_1_5': away >= 2,
    'home_clean_sheet': away === 0,
    'away_clean_sheet': home === 0,
    'home_win_to_nil': home > away && away === 0,
    'away_win_to_nil': away > home && home === 0,
    'ft_home_win': home > away,
    'ft_draw': home === away,
    'ft_away_win': away > home,
  };
  return Object.prototype.hasOwnProperty.call(exact, key) ? exact[key] : null;
}

function derivePeriodOutcome(key: string, match: CompletedMarketMatch): boolean | null {
  const period = periodGoals(match);
  if (!period) return null;
  const firstTotal = period.firstHome + period.firstAway;
  const secondTotal = period.secondHome + period.secondAway;
  const exact: Record<string, boolean> = {
    'fh-o05': firstTotal >= 1,
    'fh-u05': firstTotal === 0,
    'fh-o15': firstTotal >= 2,
    'fh-u15': firstTotal <= 1,
    'fh-either-score': firstTotal >= 1,
    'sh-o05': secondTotal >= 1,
    'sh-u05': secondTotal === 0,
    'sh-o15': secondTotal >= 2,
    'sh-u15': secondTotal <= 1,
    'sh-either-score': secondTotal >= 1,
    'fh-home-score': period.firstHome >= 1,
    'fh-away-score': period.firstAway >= 1,
    'home-both-halves-yes': period.firstHome >= 1 && period.secondHome >= 1,
    'home-both-halves-no': !(period.firstHome >= 1 && period.secondHome >= 1),
    'away-both-halves-yes': period.firstAway >= 1 && period.secondAway >= 1,
    'away-both-halves-no': !(period.firstAway >= 1 && period.secondAway >= 1),
    'home-win-either-half-yes': period.firstHome > period.firstAway || period.secondHome > period.secondAway,
    'home-win-either-half-no': period.firstHome <= period.firstAway && period.secondHome <= period.secondAway,
    'away-win-either-half-yes': period.firstAway > period.firstHome || period.secondAway > period.secondHome,
    'away-win-either-half-no': period.firstAway <= period.firstHome && period.secondAway <= period.secondHome,
    'home-second-score-yes': period.secondHome >= 1,
    'home-second-score-no': period.secondHome === 0,
    'away-second-score-yes': period.secondAway >= 1,
    'away-second-score-no': period.secondAway === 0,
    'ht_over_0_5': firstTotal >= 1,
    'ht_over_1_5': firstTotal >= 2,
    'ht_over_2_5': firstTotal >= 3,
    'ht_home_score': period.firstHome >= 1,
    'ht_away_score': period.firstAway >= 1,
    'ht_home_win': period.firstHome > period.firstAway,
    'ht_draw': period.firstHome === period.firstAway,
    'ht_away_win': period.firstAway > period.firstHome,
    'sh_over_0_5': secondTotal >= 1,
    'sh_over_1_5': secondTotal >= 2,
    'sh_home_score': period.secondHome >= 1,
    'sh_away_score': period.secondAway >= 1,
    home_both_halves: period.firstHome >= 1 && period.secondHome >= 1,
    away_both_halves: period.firstAway >= 1 && period.secondAway >= 1,
  };
  return Object.prototype.hasOwnProperty.call(exact, key) ? exact[key] : null;
}

function deriveEventStatOutcome(key: string, match: CompletedMarketMatch): boolean | null {
  if (match.eventStatsComplete !== true) return null;
  const cornerCounts = isCount(match.cornersHome) && isCount(match.cornersAway);
  const cardCounts = isCount(match.yellowCardsHome) && isCount(match.yellowCardsAway);
  const matchKey = key.match(/^(corners|yellow_cards)_(over|under)_(\d+)_(\d+)$/);
  if (!matchKey) return null;
  const total = matchKey[1] === 'corners'
    ? (cornerCounts ? match.cornersHome! + match.cornersAway! : null)
    : (cardCounts ? match.yellowCardsHome! + match.yellowCardsAway! : null);
  if (total === null) return null;
  const line = Number(`${matchKey[3]}.${matchKey[4]}`);
  if (!Number.isFinite(line)) return null;
  return matchKey[2] === 'over' ? total > line : total < line;
}

export function deriveMarketOutcome(key: string, match: CompletedMarketMatch): boolean | null {
  if (match.status !== 'final' || !isValidMatchIdentity(match) || match.oddsUsed === true) return null;
  if (deriveScoreOutcome(key, match) !== null) return deriveScoreOutcome(key, match);
  if (derivePeriodOutcome(key, match) !== null) return derivePeriodOutcome(key, match);
  return deriveEventStatOutcome(key, match);
}

export function deriveCompletedMarketOutcomes(
  matches: readonly CompletedMarketMatch[],
  marketKeys: readonly string[],
): DerivedMarketOutcome[] {
  const output: DerivedMarketOutcome[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    if (!match.eventId || seen.has(match.eventId)) continue;
    seen.add(match.eventId);
    for (const marketKey of marketKeys) {
      const outcome = deriveMarketOutcome(marketKey, match);
      if (outcome === null) continue;
      output.push({
        marketKey,
        eventId: match.eventId,
        kickoffUtc: match.kickoffUtc,
        competitionId: match.competitionId,
        observedOutcome: outcome,
        complete: true,
        oddsUsed: false,
      });
    }
  }
  return output;
}
