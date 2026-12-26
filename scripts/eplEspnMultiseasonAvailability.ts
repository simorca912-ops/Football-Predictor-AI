import { mkdir, writeFile } from 'node:fs/promises';

const LEAGUE = 'eng.1';
const SEASONS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];
const EXPECTED_FULL_SEASON_FIXTURES = 380;
const BASE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${LEAGUE}`;

type Team = { id: string; displayName?: string };
type Event = { id?: string; name?: string; date?: string; competitions?: Array<{ status?: { type?: { completed?: boolean; detail?: string } }; competitors?: Array<{ id?: string; homeAway?: string; score?: unknown; team?: { id?: string; displayName?: string } }> }> };
async function getJson(url: string): Promise<any> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'FootballPredictorAI-Research/1.0' }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) { last = error; await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1))); }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i]); }
  }));
  return out;
}
function extractTeams(json: any): Team[] {
  return (json.sports?.[0]?.leagues?.[0]?.teams ?? []).map((x: any) => x.team).filter((x: any) => x?.id).map((x: any) => ({ id: String(x.id), displayName: x.displayName }));
}
function parseScore(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['value', 'displayValue', 'text', 'description']) {
      const parsed = parseScore(record[key]);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}
function summarize(events: Event[]) {
  const unique = [...new Map(events.filter(e => e.id).map(e => [String(e.id), e])).values()];
  const validDates = unique.map(e => e.date).filter((d): d is string => !!d && Number.isFinite(Date.parse(d))).sort();
  const completed = unique.filter(e => e.competitions?.[0]?.status?.type?.completed === true);
  const scored = completed.filter(e => {
    const c = e.competitions?.[0]?.competitors ?? [];
    const home = c.find(x => x.homeAway === 'home');
    const away = c.find(x => x.homeAway === 'away');
    return parseScore(home?.score) !== null && parseScore(away?.score) !== null;
  });
  const fixtures = scored.map(e => {
    const competitors = e.competitions?.[0]?.competitors ?? [];
    const home = competitors.find(x => x.homeAway === 'home');
    const away = competitors.find(x => x.homeAway === 'away');
    return { eventId: String(e.id), date: e.date ?? null, eventName: e.name ?? null, homeTeamId: home?.team?.id ?? home?.id ?? null, homeTeam: home?.team?.displayName ?? null, awayTeamId: away?.team?.id ?? away?.id ?? null, awayTeam: away?.team?.displayName ?? null, homeGoals: parseScore(home?.score), awayGoals: parseScore(away?.score), rawHomeScore: home?.score ?? null, rawAwayScore: away?.score ?? null, status: e.competitions?.[0]?.status?.type?.detail ?? 'completed' };
  });
  return { uniqueEvents: unique.length, validDates: validDates.length, firstDate: validDates[0] ?? null, lastDate: validDates.at(-1) ?? null, completed: completed.length, completedWithBothScores: scored.length, eventIds: unique.map(e => String(e.id)), completedEventIds: completed.map(e => String(e.id)), scoredEventIds: scored.map(e => String(e.id)), fixtures };
}
async function main() {
  const seasonResults = await pool(SEASONS, 1, async season => {
    const teamsJson = await getJson(`${BASE}/teams?limit=1000&season=${season}`);
    const teams = extractTeams(teamsJson);
    const teamResults = await pool(teams, 6, async team => {
      try {
        const json = await getJson(`${BASE}/teams/${team.id}/schedule?season=${season}`);
        return { teamId: team.id, team: team.displayName, ok: true, ...summarize(json.events ?? []) };
      } catch (error) {
        return { teamId: team.id, team: team.displayName, ok: false, error: error instanceof Error ? error.message : String(error), uniqueEvents: 0, validDates: 0, firstDate: null, lastDate: null, completed: 0, completedWithBothScores: 0, eventIds: [] as string[], completedEventIds: [] as string[], scoredEventIds: [] as string[], fixtures: [] as Array<{ eventId: string; date: string | null; eventName: string | null; homeTeamId: string | null; homeTeam: string | null; awayTeamId: string | null; awayTeam: string | null; homeGoals: number | null; awayGoals: number | null; rawHomeScore: unknown; rawAwayScore: unknown; status: string }> };
      }
    });
    const uniqueIds = new Set(teamResults.flatMap(x => x.eventIds));
    const completedIds = new Set(teamResults.flatMap(x => x.completedEventIds));
    const scoredIds = new Set(teamResults.flatMap(x => x.scoredEventIds));
    const dates = teamResults.flatMap(x => [x.firstDate, x.lastDate]).filter((x): x is string => !!x).sort();
    return {
      requestedSeason: season,
      teamsEndpointTeamCount: teams.length,
      successfulTeamScheduleRequests: teamResults.filter(x => x.ok).length,
      uniqueFixtures: uniqueIds.size,
      uniqueCompletedFixtures: completedIds.size,
      uniqueCompletedWithBothScores: scoredIds.size,
      fullSeasonExpectedFixtures: season < 2026 ? EXPECTED_FULL_SEASON_FIXTURES : null,
      fullSeasonCoveragePct: season < 2026 ? Number((uniqueIds.size / EXPECTED_FULL_SEASON_FIXTURES * 100).toFixed(2)) : null,
      firstDate: dates[0] ?? null,
      lastDate: dates.at(-1) ?? null,
      teamResults,
      fixtures: [...new Map(teamResults.flatMap(x => x.fixtures ?? []).map(fixture => [fixture.eventId, fixture])).values()].sort((a, b) => String(a.date).localeCompare(String(b.date))),
    };
  });
  const report = {
    status: 'EPL_ESPN_SEASON_SPECIFIC_TEAM_COVERAGE_DIAGNOSTIC',
    source: 'ESPN public soccer teams and team schedule endpoints',
    league: LEAGUE,
    requestedSeasonYears: SEASONS,
    endpoints: { teams: '/teams?limit=1000&season={year}', schedule: '/teams/{teamId}/schedule?season={year}' },
    seasons: seasonResults,
    guardrails: { oddsUsed: false, predictionsGenerated: false, productionChanged: false, persistentBacktestWrites: false, activation: false },
    interpretation: 'Historical season-specific team rosters are used to include relegated/promoted clubs. A completed EPL season is considered fully covered only when 380 unique fixtures are returned, with completed status and both scores.'
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/epl-espn-multiseason-availability.json', JSON.stringify(report, null, 2) + '\n');
  console.log('[EPL_ESPN_SEASON_SPECIFIC_TEAM_COVERAGE]', JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
