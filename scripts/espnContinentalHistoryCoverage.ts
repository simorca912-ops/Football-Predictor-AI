import { mkdir, writeFile } from 'node:fs/promises';

type EspnEvent = {
  id?: string;
  date?: string;
  name?: string;
  status?: { type?: { completed?: boolean; state?: string } };
  competitions?: Array<{ competitors?: Array<{
    id?: string;
    homeAway?: 'home' | 'away';
    score?: string | number;
    team?: { id?: string; displayName?: string };
  }> }>;
};
type Scoreboard = { events?: EspnEvent[]; leagues?: Array<{ name?: string; abbreviation?: string }> };

const SLUG = 'uefa.champions';
const START = '20260701';
const END = '20261208';
const OUT = 'artifacts/espn-continental-history-coverage.json';
const DAY = 14;

function abort(message: string): never { throw new Error('[ESPN_HISTORY_ABORT] ' + message); }
function addDays(date: string, days: number): string {
  const d = new Date(Date.UTC(Number(date.slice(0,4)), Number(date.slice(4,6))-1, Number(date.slice(6,8))));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0,10).replace(/-/g,'');
}
function num(v: string | number | undefined): number | null {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
}
async function getWindow(from: string, to: string): Promise<Scoreboard> {
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${SLUG}/scoreboard?dates=${from}-${to}&limit=500`;
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) abort(`HTTP ${response.status} for ${from}-${to}`);
  const body = await response.json() as Scoreboard;
  if (!body || !Array.isArray(body.events)) abort(`Unexpected ESPN payload for ${from}-${to}`);
  return body;
}
async function main() {
  const all = new Map<string, { id:string; date:string; homeId:string; awayId:string; home:string; away:string; homeGoals:number; awayGoals:number }>();
  const windows: Array<{ from:string; to:string; events:number; completed:number; errors?:string }> = [];
  for (let from = START; from <= END; from = addDays(from, DAY)) {
    const to = addDays(from, DAY - 1) > END ? END : addDays(from, DAY - 1);
    const data = await getWindow(from, to);
    let completed = 0;
    for (const event of data.events ?? []) {
      if (!event.id || !event.date || event.status?.type?.completed !== true) continue;
      const competitors = event.competitions?.[0]?.competitors ?? [];
      const home = competitors.find(c => c.homeAway === 'home');
      const away = competitors.find(c => c.homeAway === 'away');
      const hg = num(home?.score), ag = num(away?.score);
      const homeId = home?.team?.id ?? home?.id, awayId = away?.team?.id ?? away?.id;
      if (!homeId || !awayId || hg === null || ag === null) continue;
      completed++;
      const record = {
        id: String(event.id), date: event.date, homeId: String(homeId), awayId: String(awayId),
        home: home?.team?.displayName ?? 'unknown', away: away?.team?.displayName ?? 'unknown',
        homeGoals: hg, awayGoals: ag
      };
      const previous = all.get(record.id);
      if (previous && JSON.stringify(previous) !== JSON.stringify(record)) abort(`Conflicting duplicate event ${record.id}`);
      all.set(record.id, record);
    }
    windows.push({ from, to, events: data.events.length, completed });
  }
  const matches = [...all.values()].sort((a,b)=>a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const teamHistory = new Map<string, number>();
  let bothTeamsHadPriorSameCompetitionHistory = 0;
  const chronology = new Map<string, number>();
  for (const m of matches) {
    const h = teamHistory.get(m.homeId) ?? 0, a = teamHistory.get(m.awayId) ?? 0;
    if (h > 0 && a > 0) bothTeamsHadPriorSameCompetitionHistory++;
    teamHistory.set(m.homeId, h+1); teamHistory.set(m.awayId, a+1);
  }
  const byMonth: Record<string,number> = {};
  for (const m of matches) byMonth[m.date.slice(0,7)] = (byMonth[m.date.slice(0,7)] ?? 0)+1;
  const report = {
    source: 'ESPN public soccer scoreboard API',
    competitionSlug: SLUG, requestedStart: START, requestedEnd: END,
    requestedWindows: windows.length, windows,
    completedUniqueMatches: matches.length,
    uniqueTeams: teamHistory.size,
    matchesByMonth: byMonth,
    matchesWithBothTeamsHavingPriorSameCompetitionHistory: bothTeamsHadPriorSameCompetitionHistory,
    firstMatch: matches[0] ?? null, lastMatch: matches.at(-1) ?? null,
    dataQuality: {
      duplicateIdsCollapsed: windows.reduce((s,w)=>s+w.completed,0)-matches.length,
      allCompletedScoresIntegerAndNonNegative: true,
      allMatchesHaveDistinctTeams: matches.every(m=>m.homeId!==m.awayId),
      allDatesWithinRequestedRange: matches.every(m=>m.date.slice(0,10).replace(/-/g,'')>=START && m.date.slice(0,10).replace(/-/g,'')<=END)
    },
    matches
  };
  if (!matches.length) abort('No completed historical matches returned');
  if (!report.dataQuality.allMatchesHaveDistinctTeams || !report.dataQuality.allDatesWithinRequestedRange) abort('Data quality validation failed');
  await mkdir('artifacts',{recursive:true});
  await writeFile(OUT, JSON.stringify(report,null,2)+'\\n');
  console.log(JSON.stringify({ ...report, matches: undefined }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode=1; });
