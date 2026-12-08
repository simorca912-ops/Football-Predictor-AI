import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Row = { fixtureId: string; matchDate: string; league: string; homeTeamId: string; awayTeamId: string };
type Competitor = { id?: string; homeAway?: 'home' | 'away'; score?: string | number; team?: { id?: string; displayName?: string } };
type Event = { id?: string; date?: string; status?: { type?: { completed?: boolean; state?: string } }; competitions?: Array<{ competitors?: Competitor[] }> };
type Body = { events?: Event[] };
type Match = { id: string; date: string; league: string; homeId: string; awayId: string; home: string; away: string; homeGoals: number; awayGoals: number };

const INPUT = 'artifacts/forecast-audit-v2-exploratory-933.json';
const OUTPUT = 'artifacts/espn-domestic-history-coverage.json';
const LEAGUES = ['ksa.1', 'ned.1', 'por.1', 'tur.1', 'esp.1', 'fra.1', 'ita.1', 'eng.1', 'ger.1'];
const START = '20260801';
const END = '20261208';
const WINDOW_DAYS = 1;

function abort(s: string): never { throw new Error('[ESPN_DOMESTIC_ARCHIVE_ABORT] ' + s); }
function shift(day: string, n: number) {
  const d = new Date(Date.UTC(+day.slice(0,4), +day.slice(4,6)-1, +day.slice(6,8)));
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0,10).replace(/-/g, '');
}
function goals(v: string | number | undefined): number | null {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
}
async function fetchWindow(league: string, from: string, to: string): Promise<Body> {
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${from}&limit=500`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) abort(`HTTP ${res.status} for ${league} ${from}-${to}`);
  const body = await res.json() as Body;
  if (!body || !Array.isArray(body.events)) abort(`Unexpected payload for ${league} ${from}-${to}`);
  return body;
}
async function main() {
  const snapshot = JSON.parse(await readFile(INPUT, 'utf8')) as Row[];
  if (snapshot.length !== 933) abort(`Expected 933 frozen rows, got ${snapshot.length}`);
  const snapshotDomestic = snapshot.filter(x => LEAGUES.includes(x.league));
  const all = new Map<string, Match>();
  const windows: Array<{ league: string; from: string; to: string; events: number; completed: number }> = [];
  for (const league of LEAGUES) {
    for (let from = START; from <= END; from = shift(from, WINDOW_DAYS)) {
      const candidateTo = shift(from, WINDOW_DAYS - 1);
      const to = candidateTo > END ? END : candidateTo;
      const body = await fetchWindow(league, from, to);
      let completed = 0;
      for (const event of body.events ?? []) {
        if (!event.id || !event.date || event.status?.type?.completed !== true) continue;
        const competitors = event.competitions?.[0]?.competitors ?? [];
        const home = competitors.find(c => c.homeAway === 'home');
        const away = competitors.find(c => c.homeAway === 'away');
        const hg = goals(home?.score), ag = goals(away?.score);
        const homeId = home?.team?.id ?? home?.id, awayId = away?.team?.id ?? away?.id;
        if (!homeId || !awayId || hg === null || ag === null) continue;
        const match: Match = { id: String(event.id), date: event.date, league, homeId: String(homeId), awayId: String(awayId), home: home?.team?.displayName ?? 'unknown', away: away?.team?.displayName ?? 'unknown', homeGoals: hg, awayGoals: ag };
        const previous = all.get(match.id);
        if (previous && JSON.stringify(previous) !== JSON.stringify(match)) abort(`Conflicting duplicate ESPN event ID ${match.id}`);
        all.set(match.id, match);
        completed++;
      }
      windows.push({ league, from, to, events: body.events?.length ?? 0, completed });
    }
    console.log(`[DOMESTIC_ARCHIVE_PROGRESS] ${league} windows=${windows.filter(w => w.league === league).length} uniqueMatches=${[...all.values()].filter(m => m.league === league).length}`);
  }
  const matches = [...all.values()].sort((a,b) => a.date.localeCompare(b.date) || a.league.localeCompare(b.league) || a.id.localeCompare(b.id));
  const archiveIds = new Set(matches.map(m => m.league + ':' + m.id));
  const joins = snapshotDomestic.map(row => {
    const id = row.fixtureId.split(':').at(-1) ?? '';
    const match = all.get(id);
    return !!match && match.league === row.league && match.homeId === row.homeTeamId && match.awayId === row.awayTeamId && match.date.slice(0,10) === row.matchDate;
  });
  const byLeague: Record<string, { matches: number; teams: number; snapshotRows: number; exactSnapshotJoins: number }> = {};
  for (const league of LEAGUES) {
    const leagueMatches = matches.filter(m => m.league === league);
    const teams = new Set(leagueMatches.flatMap(m => [m.homeId, m.awayId]));
    const rows = snapshotDomestic.filter(m => m.league === league);
    const exact = rows.filter(row => {
      const id = row.fixtureId.split(':').at(-1) ?? '';
      const m = all.get(id);
      return !!m && m.league === league && m.homeId === row.homeTeamId && m.awayId === row.awayTeamId && m.date.slice(0,10) === row.matchDate;
    }).length;
    byLeague[league] = { matches: leagueMatches.length, teams: teams.size, snapshotRows: rows.length, exactSnapshotJoins: exact };
  }
  const report = {
    status: 'ESPN_DOMESTIC_HISTORY_ARCHIVE_COMPLETE',
    source: 'ESPN public soccer scoreboard API',
    requestedStart: START,
    requestedEnd: END,
    windowDays: WINDOW_DAYS,
    competitions: LEAGUES.length,
    requests: windows.length,
    windows,
    completedUniqueMatches: matches.length,
    uniqueTeams: new Set(matches.flatMap(m => [m.homeId, m.awayId])).size,
    matchesByLeague: byLeague,
    snapshotDomesticRows: snapshotDomestic.length,
    exactSnapshotJoins: joins.filter(Boolean).length,
    exactSnapshotJoinRate: +(joins.filter(Boolean).length / Math.max(1, joins.length)).toFixed(6),
    allSnapshotDomesticFixturesJoined: joins.every(Boolean),
    dataQuality: {
      uniqueEventIds: archiveIds.size === matches.length,
      allScoresIntegerAndNonNegative: matches.every(m => Number.isInteger(m.homeGoals) && m.homeGoals >= 0 && Number.isInteger(m.awayGoals) && m.awayGoals >= 0),
      noSelfMatches: matches.every(m => m.homeId !== m.awayId),
      datesWithinRequestedRange: matches.every(m => m.date.slice(0,10).replace(/-/g,'') >= START && m.date.slice(0,10).replace(/-/g,'') <= END)
    },
    matches
  };
  if (!matches.length) abort('No completed domestic matches returned');
  if (!Object.values(report.dataQuality).every(Boolean)) abort('Archive data quality validation failed');
  if (report.exactSnapshotJoins < snapshotDomestic.length * 0.98) abort(`Snapshot join rate too low: ${report.exactSnapshotJoins}/${snapshotDomestic.length}`);
  await mkdir('artifacts', { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(report, null, 2) + '\n');
  console.log('[ESPN_DOMESTIC_ARCHIVE_REPORT]', JSON.stringify({ ...report, matches: undefined }, null, 2));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
