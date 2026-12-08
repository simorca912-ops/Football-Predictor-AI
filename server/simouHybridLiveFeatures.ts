import {
  BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS,
  isEligibleCompletedPriorFixture,
} from '../src/shared/backtestAsOf.ts';
import type { HybridFeatureSnapshot } from '../src/shared/simouHybridV3.ts';
import type { UpcomingFixture } from '../src/shared/types.ts';

type ScoreValue = string | number | { value?: number; displayValue?: string };
export interface LiveScheduleEvent {
  id?: string;
  date?: string;
  season?: { year?: number; type?: number };
  competitions?: Array<{
    status?: { type?: { completed?: boolean; detail?: string; shortDetail?: string } };
    competitors?: Array<{
      id?: string;
      homeAway?: 'home' | 'away';
      score?: ScoreValue;
      team?: { displayName?: string };
    }>;
  }>;
}
type ParsedMatch = {
  id: string; kickoffMs: number; kickoff: string; homeId: string; awayId: string;
  homeName: string; awayName: string; homeGoals: number; awayGoals: number;
  seasonYear: number | null; statusLabel: string;
};
type TeamGame = {
  id: string; date: string; kickoffMs: number; venue: 'home' | 'away';
  opponentId: string; opponentName: string; gf: number; ga: number;
  points: number; seasonYear: number | null;
};
type TeamTableRow = { played: number; points: number; gf: number; ga: number };

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const SCHEDULE_CACHE_TTL_MS = 30_000;
const scheduleCache = new Map<string, {
  fetchedAt: number;
  events: LiveScheduleEvent[];
  pending?: Promise<LiveScheduleEvent[]>;
}>();

function abort(message: string): never {
  throw new Error('[SIMOU_HYBRID_LIVE_FEATURES_ABORT] ' + message);
}
function parseScore(value: ScoreValue | undefined): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value);
  if (value && typeof value === 'object') return Number(value.value ?? value.displayValue);
  return Number.NaN;
}
function identity(raw: LiveScheduleEvent): Omit<ParsedMatch, 'homeGoals' | 'awayGoals'> | null {
  const comp = raw.competitions?.[0];
  if (!raw.id || !raw.date || !comp) return null;
  const home = comp.competitors?.find(x => x.homeAway === 'home');
  const away = comp.competitors?.find(x => x.homeAway === 'away');
  if (!home?.id || !away?.id) return null;
  const kickoffMs = Date.parse(raw.date);
  if (!Number.isFinite(kickoffMs)) return null;
  const season = Number(raw.season?.year);
  const status = comp.status?.type;
  return {
    id: String(raw.id), kickoffMs, kickoff: new Date(kickoffMs).toISOString(),
    homeId: String(home.id), awayId: String(away.id),
    homeName: home.team?.displayName ?? '', awayName: away.team?.displayName ?? '',
    seasonYear: Number.isInteger(season) ? season : null,
    statusLabel: [status?.detail, status?.shortDetail].filter(Boolean).join(' '),
  };
}
function completedMatch(raw: LiveScheduleEvent): ParsedMatch | null {
  const comp = raw.competitions?.[0];
  if (comp?.status?.type?.completed !== true) return null;
  const base = identity(raw);
  if (!base) return null;
  const home = comp?.competitors?.find(x => x.homeAway === 'home');
  const away = comp?.competitors?.find(x => x.homeAway === 'away');
  const homeGoals = parseScore(home?.score), awayGoals = parseScore(away?.score);
  if (!Number.isInteger(homeGoals) || !Number.isInteger(awayGoals) || homeGoals < 0 || awayGoals < 0) return null;
  return { ...base, homeGoals, awayGoals };
}
function sameMatch(a: ParsedMatch, b: ParsedMatch): boolean {
  return a.kickoffMs === b.kickoffMs && a.homeId === b.homeId && a.awayId === b.awayId &&
    a.homeGoals === b.homeGoals && a.awayGoals === b.awayGoals;
}
function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}
function summarize(games: TeamGame[]) {
  const goalsFor = games.reduce((sum, game) => sum + game.gf, 0);
  const goalsAgainst = games.reduce((sum, game) => sum + game.ga, 0);
  const points = games.reduce((sum, game) => sum + game.points, 0);
  return {
    played: games.length, goalsFor, goalsAgainst, points,
    avgGoalsFor: games.length ? goalsFor / games.length : null,
    avgGoalsAgainst: games.length ? goalsAgainst / games.length : null,
    pointsPerMatch: games.length ? points / games.length : null,
  };
}
function teamGames(teamId: string, prior: ParsedMatch[]): TeamGame[] {
  const games: TeamGame[] = [];
  for (const match of prior) {
    if (match.homeId === teamId) {
      games.push({
        id: match.id, date: match.kickoff, kickoffMs: match.kickoffMs, venue: 'home',
        opponentId: match.awayId, opponentName: match.awayName,
        gf: match.homeGoals, ga: match.awayGoals,
        points: match.homeGoals > match.awayGoals ? 3 : match.homeGoals === match.awayGoals ? 1 : 0,
        seasonYear: match.seasonYear,
      });
    } else if (match.awayId === teamId) {
      games.push({
        id: match.id, date: match.kickoff, kickoffMs: match.kickoffMs, venue: 'away',
        opponentId: match.homeId, opponentName: match.homeName,
        gf: match.awayGoals, ga: match.homeGoals,
        points: match.awayGoals > match.homeGoals ? 3 : match.awayGoals === match.homeGoals ? 1 : 0,
        seasonYear: match.seasonYear,
      });
    }
  }
  return games.sort((a, b) => a.kickoffMs - b.kickoffMs || a.id.localeCompare(b.id));
}
function buildTable(prior: ParsedMatch[]) {
  const table = new Map<string, TeamTableRow>();
  for (const match of prior) {
    const home = table.get(match.homeId) ?? { played: 0, points: 0, gf: 0, ga: 0 };
    const away = table.get(match.awayId) ?? { played: 0, points: 0, gf: 0, ga: 0 };
    home.played++; away.played++;
    home.gf += match.homeGoals; home.ga += match.awayGoals;
    away.gf += match.awayGoals; away.ga += match.homeGoals;
    home.points += match.homeGoals > match.awayGoals ? 3 : match.homeGoals === match.awayGoals ? 1 : 0;
    away.points += match.awayGoals > match.homeGoals ? 3 : match.awayGoals === match.homeGoals ? 1 : 0;
    table.set(match.homeId, home); table.set(match.awayId, away);
  }
  const rows = [...table.entries()].sort((a, b) =>
    b[1].points - a[1].points ||
    ((b[1].gf - b[1].ga) - (a[1].gf - a[1].ga)) ||
    b[1].gf - a[1].gf || a[0].localeCompare(b[0])
  );
  return { table, ranks: new Map(rows.map(([id], index) => [id, index + 1])) };
}
function buildElo(prior: ParsedMatch[]): Map<string, number> {
  const ratings = new Map<string, number>();
  const get = (id: string) => ratings.get(id) ?? 1500;
  for (const match of [...prior].sort((a, b) => a.kickoffMs - b.kickoffMs || a.id.localeCompare(b.id))) {
    const home = get(match.homeId), away = get(match.awayId);
    const expected = 1 / (1 + Math.pow(10, (away - (home + 55)) / 400));
    const actual = match.homeGoals > match.awayGoals ? 1 : match.homeGoals === match.awayGoals ? 0.5 : 0;
    const change = 20 * (actual - expected);
    ratings.set(match.homeId, home + change); ratings.set(match.awayId, away - change);
  }
  return ratings;
}
function buildTeamFeature(
  teamId: string,
  prior: ParsedMatch[],
  table: ReturnType<typeof buildTable>,
  elo: Map<string, number>,
  seasonYear: number | null,
) {
  const games = teamGames(teamId, prior);
  const all = summarize(games);
  const home = summarize(games.filter(game => game.venue === 'home'));
  const away = summarize(games.filter(game => game.venue === 'away'));
  const opponentPpm = games.map(game => {
    const row = table.table.get(game.opponentId);
    return row && row.played ? row.points / row.played : null;
  }).filter((value): value is number => value !== null);
  const season = summarize(seasonYear === null ? [] : games.filter(game => game.seasonYear === seasonYear));
  return {
    id: teamId,
    playedBeforeCutoff: all.played,
    goalsFor: all.goalsFor,
    goalsAgainst: all.goalsAgainst,
    avgGoalsFor: all.avgGoalsFor,
    avgGoalsAgainst: all.avgGoalsAgainst,
    points: all.points,
    pointsPerMatch: all.pointsPerMatch,
    last5: games.slice(-5).map(game => ({
      fixtureId: game.id, date: game.date, venue: game.venue,
      gf: game.gf, ga: game.ga, points: game.points,
    })),
    homeSplit: {
      played: home.played, goalsFor: home.goalsFor, goalsAgainst: home.goalsAgainst,
      avgGoalsFor: home.avgGoalsFor, avgGoalsAgainst: home.avgGoalsAgainst,
    },
    awaySplit: {
      played: away.played, goalsFor: away.goalsFor, goalsAgainst: away.goalsAgainst,
      avgGoalsFor: away.avgGoalsFor, avgGoalsAgainst: away.avgGoalsAgainst,
    },
    opponentStrength: {
      matchesWithKnownOpponent: opponentPpm.length,
      meanOpponentPointsPerMatch: mean(opponentPpm),
    },
    observedSeasonRank: table.ranks.get(teamId) ?? null,
    seasonTableTeams: table.table.size,
    elo: elo.get(teamId) ?? 1500,
  };
}

export interface LiveFeatureSnapshotResult {
  snapshot: HybridFeatureSnapshot;
  eventId: string;
  leagueSlug: string;
  kickoff: string;
  informationCutoff: string;
  priorFixtureIds: string[];
  seasonMetadataAvailable: boolean;
}

/**
 * Pure feature reconstruction from ESPN schedule events. The target event is
 * joined by exact ID, teams, and kickoff; it is excluded from every feature.
 */
export function buildLiveFeatureSnapshotFromSchedules(
  leagueSlug: string,
  target: UpcomingFixture,
  scheduleEvents: LiveScheduleEvent[],
  capturedAt: string,
): LiveFeatureSnapshotResult {
  const targetKickoffMs = Date.parse(target.date);
  const cutoffMs = Date.parse(capturedAt);
  if (!Number.isFinite(targetKickoffMs) || !Number.isFinite(cutoffMs)) abort('invalid target or capture timestamp');
  if (cutoffMs > targetKickoffMs - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS) abort('capture is later than the six-hour pre-kickoff cutoff');
  const targetCandidates = scheduleEvents.map(identity).filter((x): x is NonNullable<typeof x> => x !== null && x.id === target.id);
  if (!targetCandidates.length) abort('target event is missing from team schedules: ' + target.id);
  const targetIdentity = targetCandidates[0];
  if (targetCandidates.some(candidate =>
    candidate.kickoffMs !== targetIdentity.kickoffMs ||
    candidate.homeId !== targetIdentity.homeId || candidate.awayId !== targetIdentity.awayId
  )) abort('conflicting target event identity: ' + target.id);
  if (targetIdentity.kickoffMs !== targetKickoffMs ||
      targetIdentity.homeId !== target.homeTeamId || targetIdentity.awayId !== target.awayTeamId) {
    abort('target event ID/team/kickoff exact join failed: ' + target.id);
  }

  const eventMap = new Map<string, ParsedMatch>();
  for (const raw of scheduleEvents) {
    const match = completedMatch(raw);
    if (!match) continue;
    const existing = eventMap.get(match.id);
    if (existing && !sameMatch(existing, match)) abort('conflicting duplicate ESPN event: ' + match.id);
    eventMap.set(match.id, match);
  }
  const prior = [...eventMap.values()]
    .filter(match => match.id !== target.id && isEligibleCompletedPriorFixture(
      match.kickoffMs,
      cutoffMs + BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS,
      true,
      match.statusLabel,
      BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS,
    ))
    .sort((a, b) => a.kickoffMs - b.kickoffMs || a.id.localeCompare(b.id));
  if (prior.some(match => match.id === target.id)) abort('target fixture leaked into prior history');
  const seasonYear = targetIdentity.seasonYear;
  const seasonPrior = seasonYear === null ? [] : prior.filter(match => match.seasonYear === seasonYear);
  const table = buildTable(seasonPrior);
  const elo = buildElo(prior);
  const avgHomeGoals = mean(prior.map(match => match.homeGoals));
  const avgAwayGoals = mean(prior.map(match => match.awayGoals));
  const snapshot: HybridFeatureSnapshot = {
    home: buildTeamFeature(target.homeTeamId, prior, table, elo, seasonYear),
    away: buildTeamFeature(target.awayTeamId, prior, table, elo, seasonYear),
    league: { avgHomeGoals, avgAwayGoals },
  };
  return {
    snapshot,
    eventId: target.id,
    leagueSlug,
    kickoff: new Date(targetKickoffMs).toISOString(),
    informationCutoff: new Date(targetKickoffMs - 6 * 60 * 60 * 1000).toISOString(),
    priorFixtureIds: prior.map(match => match.id),
    seasonMetadataAvailable: seasonYear !== null,
  };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      output[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return output;
}

/** Fetch all team schedules in a competition, matching the historical exporter source. */
export async function fetchLiveFeatureSnapshot(
  leagueSlug: string,
  target: UpcomingFixture,
  teamIds: string[],
  capturedAt: string,
): Promise<LiveFeatureSnapshotResult> {
  const ids = [...new Set([...teamIds, target.homeTeamId, target.awayTeamId])].filter(Boolean).sort();
  const cacheKey = leagueSlug + ':' + ids.join(',');
  const now = Date.now();
  const cached = scheduleCache.get(cacheKey);
  let events: LiveScheduleEvent[];
  if (cached?.pending) {
    events = await cached.pending;
  } else if (cached && cached.fetchedAt > 0 && now - cached.fetchedAt < SCHEDULE_CACHE_TTL_MS) {
    events = cached.events;
  } else {
    const pending = mapLimit(ids, 6, async id => {
      const url = BASE + leagueSlug + '/teams/' + encodeURIComponent(id) + '/schedule';
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'SimouHybridResearch/1.0' },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error('ESPN team schedule HTTP ' + response.status + ' for ' + leagueSlug + ':' + id);
      const data = await response.json() as { events?: LiveScheduleEvent[] };
      return data.events ?? [];
    }).then(schedules => schedules.flat());
    scheduleCache.set(cacheKey, { fetchedAt: 0, events: [], pending });
    try {
      events = await pending;
      scheduleCache.set(cacheKey, { fetchedAt: Date.now(), events });
    } catch (error) {
      scheduleCache.delete(cacheKey);
      throw error;
    }
  }
  return buildLiveFeatureSnapshotFromSchedules(leagueSlug, target, events, capturedAt);
}
