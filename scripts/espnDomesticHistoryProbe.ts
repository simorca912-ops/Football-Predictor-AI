import { readFile, writeFile, mkdir } from 'node:fs/promises';
type Row = { fixtureId: string; matchDate: string; league: string; homeTeam: string; awayTeam: string; homeTeamId: string; awayTeamId: string };
type Competitor = { homeAway?: string; team?: { displayName?: string; id?: string } };
type Event = { id?: string; date?: string; competitions?: Array<{ competitors?: Competitor[] }> };
type Body = { events?: Event[] };
const INPUT = 'artifacts/forecast-audit-v2-exploratory-933.json';
const OUTPUT = 'artifacts/espn-domestic-history-probe.json';
const LEAGUES = ['ksa.1', 'ned.1', 'por.1', 'tur.1', 'esp.1', 'fra.1', 'ita.1', 'eng.1', 'ger.1', 'uefa.champions'];
function norm(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(footballclub|fc|cf|afc|sc)$/, '');
}
async function main() {
  const rows = JSON.parse(await readFile(INPUT, 'utf8')) as Row[];
  const results: any[] = [];
  for (const league of LEAGUES) {
    const candidates = rows.filter(x => x.league === league).sort((a, b) => a.matchDate.localeCompare(b.matchDate));
    if (!candidates.length) { results.push({ league, status: 'NO_SNAPSHOT_ROWS' }); continue; }
    const sample = candidates[Math.floor(candidates.length / 2)];
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${sample.matchDate.replace(/-/g, '')}&limit=500`;
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' } });
      if (!response.ok) { results.push({ league, status: 'HTTP_ERROR', httpStatus: response.status, sampleDate: sample.matchDate }); continue; }
      const body = await response.json() as Body;
      if (!Array.isArray(body.events)) { results.push({ league, status: 'UNEXPECTED_PAYLOAD', sampleDate: sample.matchDate }); continue; }
      const names = body.events.flatMap(e => (e.competitions?.[0]?.competitors ?? []).map(c => c.team?.displayName ?? ''));
      const exact = body.events.filter(e => {
        const cs = e.competitions?.[0]?.competitors ?? [];
        const h = cs.find(c => c.homeAway === 'home')?.team?.displayName ?? '';
        const a = cs.find(c => c.homeAway === 'away')?.team?.displayName ?? '';
        return norm(h) === norm(sample.homeTeam) && norm(a) === norm(sample.awayTeam);
      });
      results.push({ league, status: 'OK', sampleDate: sample.matchDate, sampleHome: sample.homeTeam, sampleAway: sample.awayTeam, eventsReturned: body.events.length, exactNameMatches: exact.length, exampleTeams: names.slice(0, 8) });
    } catch (e) { results.push({ league, status: 'FETCH_ERROR', error: String(e), sampleDate: sample.matchDate }); }
  }
  const report = { source: 'ESPN public soccer scoreboard API', probedLeagues: LEAGUES.length, results, allEndpointsResponded: results.every(x => x.status === 'OK') };
  await mkdir('artifacts', { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(report, null, 2));
  console.log('[ESPN_DOMESTIC_PROBE]', JSON.stringify(report, null, 2));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
