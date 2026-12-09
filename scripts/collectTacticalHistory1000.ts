import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Json = Record<string, any>;
const ROOT = process.env.TACTICAL_DATA_ROOT || 'artifacts';
const TUNING = ROOT + '/walk-forward/historical-2500-tuning.json';
const SNAPSHOTS = ROOT + '/snapshots/historical-2500-feature-snapshots.json';
const OUTPUT = ROOT + '/tactical-history-1000.json';
const REPORT = ROOT + '/tactical-history-1000-report.json';
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const CONCURRENCY = 4;
const RETRIES = 4;

function abort(message: string): never { throw new Error('[TACTICAL_HISTORY_ABORT] ' + message); }
function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function delay(ms: number) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function readJson(path: string): Promise<any> {
  return JSON.parse(await readFile(path, 'utf8'));
}
async function getJson(url: string): Promise<{data: Json; fetchedAt: string; url: string}> {
  let last: unknown;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    try {
      if (attempt) await delay(500 * attempt);
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'SimouTacticalResearch/1.0' },
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json() as Json;
      if (!data || typeof data !== 'object') throw new Error('invalid JSON object');
      return { data, fetchedAt: new Date().toISOString(), url };
    } catch (error) { last = error; }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
async function mapLimit<T,R>(items: T[], limit: number, fn: (item:T,index:number)=>Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({length: Math.min(limit,items.length)}, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i],i);
    }
  });
  await Promise.all(workers);
  return out;
}
function statMap(teams: any[]): Array<{teamId:string|null; teamName:string|null; statistics:Array<{name:string;displayValue:string|null;abbreviation:string|null}>}> {
  return (teams || []).map(team => ({
    teamId: team.team?.id ? String(team.team.id) : null,
    teamName: team.team?.displayName || team.team?.name || null,
    statistics: (team.statistics || []).map((s:any) => ({
      name: String(s.name || ''),
      displayValue: s.displayValue == null ? null : String(s.displayValue),
      abbreviation: s.abbreviation == null ? null : String(s.abbreviation),
    })),
  }));
}
function extractSummary(data: Json) {
  const competition = data.header?.competitions?.[0] || {};
  return {
    eventId: String(data.header?.id || competition.id || ''),
    eventDate: competition.date || null,
    completed: competition.status?.type?.completed === true,
    status: competition.status?.type?.state || competition.status?.type?.detail || null,
    competitors: (competition.competitors || []).map((c:any) => ({
      id: c.id ? String(c.id) : null,
      homeAway: c.homeAway || null,
      teamId: c.team?.id ? String(c.team.id) : null,
      teamName: c.team?.displayName || null,
      score: c.score?.displayValue ?? c.score?.value ?? null,
    })),
    teamStatistics: statMap(data.boxscore?.teams || []),
    rosters: (data.rosters || []).map((r:any) => ({
      teamId: r.team?.id ? String(r.team.id) : null,
      teamName: r.team?.displayName || r.team?.name || null,
      formation: r.formation || null,
      coach: r.coach || r.team?.coach || null,
      players: (r.roster || []).map((p:any) => ({
        athleteId: p.athlete?.id ? String(p.athlete.id) : null,
        name: p.athlete?.displayName || p.athlete?.shortName || null,
        position: p.position?.abbreviation || p.position?.name || null,
        starter: p.starter === true,
        subbedIn: p.subbedIn === true,
        subbedOut: p.subbedOut === true,
      })),
    })),
    leaders: data.leaders || null,
    sourceSections: {
      boxscorePresent: !!data.boxscore,
      rostersPresent: Array.isArray(data.rosters) && data.rosters.length > 0,
      leadersPresent: Array.isArray(data.leaders) && data.leaders.length > 0,
      newsPresent: Array.isArray(data.news) && data.news.length > 0,
    },
  };
}
async function main() {
  const tuningDoc = await readJson(TUNING);
  const snapshotDoc = await readJson(SNAPSHOTS);
  const targets: Json[] = tuningDoc.matches.slice(0,1000);
  if (targets.length !== 1000) abort('expected first 1000 tuning fixtures');
  const targetHash = hash(targets.map(x => x.fixtureId).join('\n'));
  const expectedHash = '4dddccfe0f7045dc11d38083f3b0b6fbee10a5c9106e0e09551323f663e4dda7';
  if (targetHash !== expectedHash) abort('frozen 1000-fixture cohort hash mismatch: ' + targetHash);

  const snapshotByEvent = new Map<string,Json>(snapshotDoc.snapshots.map((s:Json) => [String(s.eventId),s]));
  const targetSnapshots = targets.map(t => snapshotByEvent.get(String(t.eventId)) || null);
  const eventMeta = new Map<string,{leagueSlug:string; kickoff:string; usedBy:Set<string>}>();
  let snapshotMissing = 0, targetTeamLast5Links = 0, cutoffViolation = 0;
  for (let i=0;i<targets.length;i++) {
    const target=targets[i], snap=targetSnapshots[i];
    if (!snap) { snapshotMissing++; continue; }
    const cutoff=Date.parse(snap.informationCutoff);
    for (const side of ['home','away']) {
      for (const game of (snap[side]?.last5 || [])) {
        targetTeamLast5Links++;
        const gameTime=Date.parse(game.date);
        if (!Number.isFinite(gameTime) || gameTime > cutoff - 6*60*60*1000) cutoffViolation++;
        const id=String(game.fixtureId);
        const current=eventMeta.get(id) || {leagueSlug:String(snap.leagueSlug),kickoff:String(game.date),usedBy:new Set<string>()};
        current.usedBy.add(String(target.fixtureId));
        eventMeta.set(id,current);
      }
    }
  }
  if (cutoffViolation) abort('one or more last-five source fixtures violate the 6-hour cutoff: ' + cutoffViolation);
  const fixtures=[...eventMeta.entries()].map(([eventId,meta])=>({eventId,...meta,usedBy:[...meta.usedBy]})).sort((a,b)=>a.eventId.localeCompare(b.eventId));

  const cache = new Map<string,Promise<any>>();
  let requestCount=0, successful=0, failed=0;
  const rows=await mapLimit(fixtures,CONCURRENCY,async (fixture,index) => {
    const urls=[
      ESPN + 'all/summary?event=' + encodeURIComponent(fixture.eventId),
      ESPN + encodeURIComponent(fixture.leagueSlug) + '/summary?event=' + encodeURIComponent(fixture.eventId),
    ];
    let result:any=null, lastError='';
    for (const url of urls) {
      if (!cache.has(url)) cache.set(url,getJson(url).then(x=>x).catch(e=>{throw e;}));
      try {
        requestCount++;
        const fetched=await cache.get(url)!;
        result={...fetched, fallbackUsed:url.includes('/all/')===false};
        break;
      } catch (e) { lastError=String(e); }
    }
    if (!result) {
      failed++;
      return {eventId:fixture.eventId,leagueSlug:fixture.leagueSlug,kickoff:fixture.kickoff,usedBy:fixture.usedBy,available:false,error:lastError};
    }
    successful++;
    const extracted=extractSummary(result.data);
    const eventTime=Date.parse(fixture.kickoff);
    const sourceEventTime=extracted.eventDate ? Date.parse(extracted.eventDate) : NaN;
    const dateMatches=Number.isFinite(sourceEventTime) && Math.abs(sourceEventTime-eventTime) <= 6*60*60*1000;
    const completed=extracted.completed;
    return {
      eventId:fixture.eventId,leagueSlug:fixture.leagueSlug,kickoff:fixture.kickoff,
      usedBy:fixture.usedBy,available:true,fetchedAt:result.fetchedAt,endpoint:result.url,
      fallbackUsed:result.fallbackUsed,dateMatches,completed,
      eventIdMatches:!extracted.eventId || extracted.eventId===fixture.eventId,
      ...extracted,
    };
  });

  const statNames=new Map<string,number>();
  let summariesWithStats=0, summariesWithFormation=0, summariesWithRoster=0, summariesWithCoach=0;
  const dateMismatch=rows.filter(r=>r.available && !r.dateMatches).length;
  const notCompleted=rows.filter(r=>r.available && !r.completed).length;
  for (const row of rows) if (row.available) {
    const names=new Set(row.teamStatistics.flatMap((t:any)=>t.statistics.map((s:any)=>s.name)));
    if (names.size) summariesWithStats++;
    for (const name of names) statNames.set(name,(statNames.get(name)||0)+1);
    if (row.rosters?.length) summariesWithRoster++;
    if (row.rosters?.some((r:any)=>!!r.formation)) summariesWithFormation++;
    if (row.rosters?.some((r:any)=>!!r.coach)) summariesWithCoach++;
  }
  const report={
    researchOnly:true,productionChanged:false,cohortSize:1000,cohortSha256:targetHash,
    dateRange:{first:targets[0].matchDate,last:targets[targets.length-1].matchDate},
    snapshotCoverage:{available:1000-snapshotMissing,missing:snapshotMissing},
    priorMatchCoverage:{uniqueFixtures:fixtures.length,teamLast5Links:targetTeamLast5Links,cutoffViolations:cutoffViolation},
    retrieval:{successful,failed,attemptedFixtures:fixtures.length,requestCount,concurrency:CONCURRENCY},
    validation:{dateMismatch,notCompleted,allEventIdsMatch:rows.filter(r=>r.available).every(r=>r.eventIdMatches)},
    fieldCoverage:{
      summariesWithStats,summariesWithRoster,summariesWithFormation,summariesWithCoach,
      statisticNameCounts:[...statNames.entries()].sort((a,b)=>b[1]-a[1]).map(([name,count])=>({name,count})),
    },
    limitations:[
      'ESPN summary is fetched now; fetchedAt is retrieval time, not proof of historical publication time.',
      'Only prior fixtures already present in each frozen snapshot last5 are considered; target fixtures are never fetched as feature sources.',
      'Post-match statistics describe completed prior matches and are used only after the snapshot cutoff check.',
      'Coach identity and historical coach statements are not assumed when ESPN does not provide them.',
    ],
  };
  await mkdir(ROOT,{recursive:true});
  await writeFile(OUTPUT,JSON.stringify({metadata:report,matches:rows},null,2)+'\n');
  await writeFile(REPORT,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
  if (successful===0) abort('no historical summaries could be retrieved');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
