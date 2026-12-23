import { mkdir, writeFile } from 'node:fs/promises';

const LEAGUE = 'eng.1';
const SEASONS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];
const BASE = `https://site.api.espn.com/apis/site/v2/sports/soccer/${LEAGUE}`;

type Team = { id: string; displayName?: string };
type Event = {
  id?: string; date?: string;
  competitions?: Array<{
    status?: { type?: { state?: string; completed?: boolean; detail?: string } };
    competitors?: Array<{ id?: string; homeAway?: string; score?: string }>;
  }>;
};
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
function summarize(events: Event[]) {
  const unique = [...new Map(events.filter(e => e.id).map(e => [String(e.id), e])).values()];
  const validDates = unique.map(e => e.date).filter((d): d is string => !!d && Number.isFinite(Date.parse(d)));
  const completed = unique.filter(e => e.competitions?.[0]?.status?.type?.completed === true);
  const validCompleted = completed.filter(e => {
    const c = e.competitions?.[0]?.competitors ?? [];
    return c.some(x => x.homeAway === 'home' && x.score !== undefined) && c.some(x => x.homeAway === 'away' && x.score !== undefined);
  });
  const seasonCounts: Record<string, number> = {};
  for (const date of validDates) {
    const d = new Date(date); const season = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
    seasonCounts[String(season)] = (seasonCounts[String(season)] ?? 0) + 1;
  }
  return {
    uniqueEvents: unique.length, validDates: validDates.length,
    firstDate: validDates.sort()[0] ?? null, lastDate: validDates.sort().at(-1) ?? null,
    completed: completed.length, completedWithBothScores: validCompleted.length,
    seasonStartYearCounts: seasonCounts,
    eventIds: unique.map(e => String(e.id)),
    completedEventIds: completed.map(e => String(e.id)),
    scoredEventIds: validCompleted.map(e => String(e.id)),
  };
}
async function main() {
  const teamsResponse = await getJson(`${BASE}/teams?limit=1000`);
  const teams: Team[] = (teamsResponse.sports?.[0]?.leagues?.[0]?.teams ?? []).map((x: any) => x.team).filter((x: any) => x?.id).map((x: any) => ({ id: String(x.id), displayName: x.displayName }));
  if (teams.length < 10) throw new Error(`Expected EPL team list; got ${teams.length}`);
  const requests = teams.flatMap(team => SEASONS.map(season => ({ team, season })));
  const results = await pool(requests, 6, async ({ team, season }) => {
    const url = `${BASE}/teams/${team.id}/schedule?season=${season}`;
    try {
      const json = await getJson(url);
      return { teamId: team.id, team: team.displayName, requestedSeason: season, ok: true, ...summarize(json.events ?? []) };
    } catch (error) {
      return { teamId: team.id, team: team.displayName, requestedSeason: season, ok: false, error: error instanceof Error ? error.message : String(error), uniqueEvents: 0, validDates: 0, firstDate: null, lastDate: null, completed: 0, completedWithBothScores: 0, eventIds: [] as string[], completedEventIds: [] as string[], scoredEventIds: [] as string[] };
    }
  });
  const byRequestedSeason = SEASONS.map(season => {
    const rows = results.filter(x => x.requestedSeason === season);
    const ids = new Set(rows.flatMap(row => row.eventIds ?? []));
    const completedIds = new Set(rows.flatMap(row => row.completedEventIds ?? []));
    const scoredIds = new Set(rows.flatMap(row => row.scoredEventIds ?? []));
    const eventCount = rows.reduce((sum, row) => sum + row.uniqueEvents, 0);
    const completedCount = rows.reduce((sum, row) => sum + row.completed, 0);
    const scoredCount = rows.reduce((sum, row) => sum + row.completedWithBothScores, 0);
    const ranges = rows.map(row => ({ firstDate: row.firstDate, lastDate: row.lastDate })).filter(x => x.firstDate && x.lastDate);
    return { season, teamRequests: rows.length, successfulTeamRequests: rows.filter(x => x.ok).length, summedTeamEventRows: eventCount, summedCompletedRows: completedCount, summedCompletedWithScores: scoredCount, uniqueFixtures: ids.size, uniqueCompletedFixtures: completedIds.size, uniqueCompletedWithBothScores: scoredIds.size, minFirstDate: ranges.map(x => x.firstDate!).sort()[0] ?? null, maxLastDate: ranges.map(x => x.lastDate!).sort().at(-1) ?? null };
  });
  const report = {
    status: 'EPL_ESPN_MULTISEASON_AVAILABILITY_DIAGNOSTIC',
    source: 'ESPN public soccer team schedules',
    league: LEAGUE, teamCount: teams.length, requestedSeasonYears: SEASONS,
    endpointPattern: '/teams/{teamId}/schedule?season={year}',
    byRequestedSeason,
    perTeamSeason: results,
    guardrails: { oddsUsed: false, predictionsGenerated: false, productionChanged: false, persistentBacktestWrites: false, activation: false },
    interpretation: 'Summed team rows are not unique fixtures. A usable season needs broad team coverage, distinct event IDs, valid dates, completed status and both scores. Repeated identical date ranges across requested years indicate the season query may be ignored.'
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/epl-espn-multiseason-availability.json', JSON.stringify(report, null, 2) + '\n');
  console.log('[EPL_ESPN_MULTISEASON_AVAILABILITY]', JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
