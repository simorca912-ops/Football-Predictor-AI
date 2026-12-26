/**
 * Read-only ESPN completed-fixture ingestion for the isolated market research engine.
 * This module deliberately does not import production footballData or Poisson code.
 */

import type {
  TeamGoalBaseline,
  TeamGoalObservation,
  TeamGoalSide,
  TeamGoalThreshold,
} from '../src/shared/independentTeamGoalEngine.ts';

export interface IndependentEspnFixture {
  eventId: string;
  kickoffUtc: string;
  competitionId: string;
  homeTeamId: string;
  awayTeamId: string;
  homeGoals: number;
  awayGoals: number;
}

export interface EspnHistoryFetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface TeamGoalResearchBundle {
  target: IndependentEspnFixture;
  observations: TeamGoalObservation[];
  homeBaseline: TeamGoalBaseline;
  awayBaseline: TeamGoalBaseline;
  baselineFixtureCount: number;
  historyFixtureCount: number;
}

type EspnCompetitor = {
  id?: string | number;
  homeAway?: string;
  score?: string | number;
  team?: { id?: string | number };
};

type EspnEvent = {
  id?: string | number;
  date?: string;
  status?: { type?: { completed?: boolean; state?: string } };
  competitions?: Array<{
    status?: { type?: { completed?: boolean; state?: string } };
    competitors?: EspnCompetitor[];
  }>;
};

function completed(event: EspnEvent): boolean {
  const status = event.competitions?.[0]?.status?.type ?? event.status?.type;
  return status?.completed === true || status?.state === 'post';
}

function normalizedFixture(event: EspnEvent, competitionId: string): IndependentEspnFixture | null {
  if (!event.id || !event.date || !completed(event)) return null;
  const kickoff = Date.parse(event.date);
  if (!Number.isFinite(kickoff)) return null;
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const home = competitors.find((item) => item.homeAway === 'home');
  const away = competitors.find((item) => item.homeAway === 'away');
  // The nested team.id is the stable team identity; competitor.id can be an event-scoped competitor record.
  const homeTeamId = home?.team?.id ?? home?.id;
  const awayTeamId = away?.team?.id ?? away?.id;
  const homeGoals = Number(home?.score);
  const awayGoals = Number(away?.score);
  if (homeTeamId === undefined || awayTeamId === undefined || String(homeTeamId) === String(awayTeamId)) return null;
  if (![homeGoals, awayGoals].every((score) => Number.isInteger(score) && score >= 0)) return null;
  return {
    eventId: String(event.id),
    kickoffUtc: new Date(kickoff).toISOString(),
    competitionId,
    homeTeamId: String(homeTeamId),
    awayTeamId: String(awayTeamId),
    homeGoals,
    awayGoals,
  };
}

export async function fetchEspnCompletedFixtures(
  competitionId: string,
  calendarYears: readonly number[],
  options: EspnHistoryFetchOptions = {},
): Promise<IndependentEspnFixture[]> {
  if (!competitionId.trim() || !calendarYears.length ||
      calendarYears.some((year) => !Number.isInteger(year) || year < 1900 || year > 2200)) {
    throw new Error('Invalid ESPN history request');
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const byId = new Map<string, IndependentEspnFixture>();

  for (const year of [...new Set(calendarYears)].sort((a, b) => a - b)) {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(competitionId)}/scoreboard?dates=${year}&limit=1000`;
    const response = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`ESPN history request failed for ${competitionId} ${year}: HTTP ${response.status}`);
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { events?: unknown }).events)) {
      throw new Error(`ESPN history response has no events array for ${competitionId} ${year}`);
    }
    const events = (payload as { events: EspnEvent[] }).events;
    if (events.length >= 1000) {
      throw new Error(`ESPN history response may be truncated for ${competitionId} ${year}; refusing incomplete season data`);
    }
    for (const event of events) {
      const fixture = normalizedFixture(event, competitionId);
      if (fixture) byId.set(fixture.eventId, fixture);
    }
  }

  return [...byId.values()].sort((a, b) =>
    a.kickoffUtc.localeCompare(b.kickoffUtc) || a.eventId.localeCompare(b.eventId));
}

function toObservation(
  fixture: IndependentEspnFixture,
  teamId: string,
  side: TeamGoalSide,
): TeamGoalObservation {
  const isHome = side === 'home';
  return {
    eventId: fixture.eventId,
    kickoffUtc: fixture.kickoffUtc,
    competitionId: fixture.competitionId,
    teamId,
    side,
    goalsFor: isHome ? fixture.homeGoals : fixture.awayGoals,
    goalsAgainst: isHome ? fixture.awayGoals : fixture.homeGoals,
    complete: true,
    oddsUsed: false,
  };
}

function makeBaseline(
  fixtures: readonly IndependentEspnFixture[],
  side: TeamGoalSide,
): TeamGoalBaseline {
  const eventIds = fixtures.map((fixture) => fixture.eventId);
  const goalCounts = fixtures.map((fixture) => side === 'home' ? fixture.homeGoals : fixture.awayGoals);
  const probability = (threshold: TeamGoalThreshold) =>
    goalCounts.length ? goalCounts.filter((goals) => goals >= threshold).length / goalCounts.length : 0;
  return {
    probabilityByThreshold: { 1: probability(1), 2: probability(2) },
    sampleSizeByThreshold: { 1: goalCounts.length, 2: goalCounts.length },
    eventIdsByThreshold: { 1: eventIds, 2: eventIds },
  };
}

/**
 * Builds a point-in-time target-team sample plus a disjoint competition baseline.
 * Baseline fixtures exclude both target teams, preventing event overlap.
 */
export function buildTeamGoalResearchBundle(
  history: readonly IndependentEspnFixture[],
  target: IndependentEspnFixture,
): TeamGoalResearchBundle {
  if (!target.eventId || !target.homeTeamId || !target.awayTeamId ||
      target.homeTeamId === target.awayTeamId || !Number.isFinite(Date.parse(target.kickoffUtc))) {
    throw new Error('Invalid target fixture');
  }
  const targetTime = Date.parse(target.kickoffUtc);
  const prior = history.filter((fixture) =>
    fixture.competitionId === target.competitionId &&
    fixture.eventId !== target.eventId &&
    Number.isFinite(Date.parse(fixture.kickoffUtc)) &&
    Date.parse(fixture.kickoffUtc) < targetTime &&
    Number.isInteger(fixture.homeGoals) && fixture.homeGoals >= 0 &&
    Number.isInteger(fixture.awayGoals) && fixture.awayGoals >= 0 &&
    fixture.homeTeamId !== fixture.awayTeamId);

  const observations: TeamGoalObservation[] = [];
  for (const fixture of prior) {
    if (fixture.homeTeamId === target.homeTeamId) observations.push(toObservation(fixture, target.homeTeamId, 'home'));
    if (fixture.awayTeamId === target.homeTeamId) observations.push(toObservation(fixture, target.homeTeamId, 'away'));
    if (fixture.homeTeamId === target.awayTeamId) observations.push(toObservation(fixture, target.awayTeamId, 'home'));
    if (fixture.awayTeamId === target.awayTeamId) observations.push(toObservation(fixture, target.awayTeamId, 'away'));
  }

  const baselineFixtures = prior.filter((fixture) =>
    fixture.homeTeamId !== target.homeTeamId &&
    fixture.awayTeamId !== target.homeTeamId &&
    fixture.homeTeamId !== target.awayTeamId &&
    fixture.awayTeamId !== target.awayTeamId);
  return {
    target,
    observations,
    homeBaseline: makeBaseline(baselineFixtures, 'home'),
    awayBaseline: makeBaseline(baselineFixtures, 'away'),
    baselineFixtureCount: baselineFixtures.length,
    historyFixtureCount: prior.length,
  };
}
