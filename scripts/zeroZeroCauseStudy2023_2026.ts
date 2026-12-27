import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { SUPPORTED_LEAGUES } from '../src/shared/arabicNames.ts';

type Team = { id: string; name: string };
type Fixture = {
  eventId: string; league: string; leagueName: string; season: string; kickoffUtc: string;
  home: Team; away: Team; homeGoals: number; awayGoals: number; totalGoals: number;
};
type RawEvent = {
  id?: string | number; date?: string; name?: string;
  status?: { type?: { completed?: boolean; state?: string } };
  competitions?: Array<{
    status?: { type?: { completed?: boolean; state?: string } };
    competitors?: Array<{
      id?: string | number; homeAway?: string; score?: string | number;
      team?: { id?: string | number; displayName?: string };
    }>;
  }>;
};
type TeamMatch = { kickoffUtc: string; competition: string; season: string; teamId: string; venue: 'home'|'away'; gf: number; ga: number };
const SEASONS: Array<{ label: string; start: string; end: string; years: number[] }> = [
  { label: '2023/24', start: '2023-07-01T00:00:00.000Z', end: '2024-07-01T00:00:00.000Z', years: [2023, 2024] },
  { label: '2024/25', start: '2024-07-01T00:00:00.000Z', end: '2025-07-01T00:00:00.000Z', years: [2024, 2025] },
  { label: '2025/26', start: '2025-07-01T00:00:00.000Z', end: '2026-07-01T00:00:00.000Z', years: [2025, 2026] },
];
const OUT = 'artifacts/zero-zero-cause-study-2023-2026.json';
const TIMEOUT_MS = 25_000;
const failures: Array<{ league: string; year?: number; eventId?: string; stage: string; error: string }> = [];

function assert(ok: unknown, message: string): asserts ok { if (!ok) throw new Error('[ZERO_ZERO_STUDY] ' + message); }
function completed(event: RawEvent): boolean {
  const status = event.competitions?.[0]?.status?.type ?? event.status?.type;
  return status?.completed === true || status?.state === 'post';
}
function normalize(event: RawEvent, league: string, leagueName: string): Fixture | null {
  if (!event.id || !event.date || !completed(event)) return null;
  const time = Date.parse(event.date);
  if (!Number.isFinite(time)) return null;
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const h = competitors.find(x => x.homeAway === 'home'), a = competitors.find(x => x.homeAway === 'away');
  const homeName = h?.team?.displayName ?? 'Home';
  const awayName = a?.team?.displayName ?? 'Away';
  // ESPN occasionally omits numeric team IDs in historical scoreboard payloads.
  // Use stable team display names as a fallback key rather than discarding valid scored fixtures.
  const homeId = h?.team?.id ?? h?.id ?? (homeName !== 'Home' ? `name:${homeName.toLowerCase()}` : undefined);
  const awayId = a?.team?.id ?? a?.id ?? (awayName !== 'Away' ? `name:${awayName.toLowerCase()}` : undefined);
  const hg = Number(h?.score), ag = Number(a?.score);
  if (homeId === undefined || awayId === undefined || String(homeId) === String(awayId) ||
      ![hg, ag].every(x => Number.isInteger(x) && x >= 0)) return null;
  const kickoffUtc = new Date(time).toISOString();
  const season = SEASONS.find(s => time >= Date.parse(s.start) && time < Date.parse(s.end));
  if (!season) return null;
  return {
    eventId: String(event.id), league, leagueName, season: season.label, kickoffUtc,
    home: { id: String(homeId), name: h?.team?.displayName ?? 'Home' },
    away: { id: String(awayId), name: a?.team?.displayName ?? 'Away' },
    homeGoals: hg, awayGoals: ag, totalGoals: hg + ag,
  };
}
async function getJson(url: string): Promise<any> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'FootballPredictorAI-ZeroZeroStudy/1.0' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      last = error;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i], i); }
  }));
  return out;
}
function stableHash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function buildTeamMatches(fixtures: Fixture[]): Map<string, TeamMatch[]> {
  const map = new Map<string, TeamMatch[]>();
  const add = (x: TeamMatch) => { const k = `${x.competition}:${x.teamId}`; const a = map.get(k) ?? []; a.push(x); map.set(k, a); };
  for (const f of fixtures) {
    add({ kickoffUtc: f.kickoffUtc, competition: f.league, season: f.season, teamId: f.home.id, venue: 'home', gf: f.homeGoals, ga: f.awayGoals });
    add({ kickoffUtc: f.kickoffUtc, competition: f.league, season: f.season, teamId: f.away.id, venue: 'away', gf: f.awayGoals, ga: f.homeGoals });
  }
  for (const a of map.values()) a.sort((x,y) => x.kickoffUtc.localeCompare(y.kickoffUtc));
  return map;
}
function profile(rows: TeamMatch[]) {
  const n = rows.length; const avg = (fn: (x: TeamMatch)=>number) => n ? rows.reduce((s,x)=>s+fn(x),0)/n : null;
  return {
    played: n,
    goalsForAvg: avg(x=>x.gf), goalsAgainstAvg: avg(x=>x.ga),
    failedToScoreRate: avg(x=>Number(x.gf===0)), cleanSheetRate: avg(x=>Number(x.ga===0)),
    under15Rate: avg(x=>Number(x.gf+x.ga<=1)), zeroZeroRate: avg(x=>Number(x.gf===0 && x.ga===0)),
    over25Rate: avg(x=>Number(x.gf+x.ga>=3)),
  };
}
function teamPreMatch(fixturesByTeam: Map<string,TeamMatch[]>, f: Fixture, side: 'home'|'away') {
  const team = side==='home'?f.home:f.away;
  const all = (fixturesByTeam.get(`${f.league}:${team.id}`) ?? []).filter(x=>x.kickoffUtc<f.kickoffUtc && x.season===f.season);
  const venue = all.filter(x=>x.venue===side);
  return { overallSeason:profile(all), venueSeason:profile(venue), last5:profile(all.slice(-5)), last10:profile(all.slice(-10)), venueLast5:profile(venue.slice(-5)) };
}
function addFeatures(fixtures: Fixture[], all: Fixture[]) {
  const byTeam=buildTeamMatches(all);
  return fixtures.map(f=>{
    const h=teamPreMatch(byTeam,f,'home'), a=teamPreMatch(byTeam,f,'away');
    const hf=h.overallSeason, af=a.overallSeason, hv=h.venueSeason, av=a.venueSeason;
    return {
      ...f, preKickoff:{
        home:h, away:a,
        combined:{
          priorMatchesAvailable:Math.min(hf.played??0,af.played??0),
          combinedGoalsForAvg:hf.goalsForAvg===null||af.goalsForAvg===null?null:(hf.goalsForAvg+af.goalsForAvg)/2,
          combinedGoalsAgainstAvg:hf.goalsAgainstAvg===null||af.goalsAgainstAvg===null?null:(hf.goalsAgainstAvg+af.goalsAgainstAvg)/2,
          bothFailedToScoreSeasonRate:hf.failedToScoreRate===null||af.failedToScoreRate===null?null:(hf.failedToScoreRate+af.failedToScoreRate)/2,
          bothCleanSheetSeasonRate:hf.cleanSheetRate===null||af.cleanSheetRate===null?null:(hf.cleanSheetRate+af.cleanSheetRate)/2,
          combinedUnder15Rate:hf.under15Rate===null||af.under15Rate===null?null:(hf.under15Rate+af.under15Rate)/2,
          homeVenueGoalsForAvg:hv.goalsForAvg, awayVenueGoalsForAvg:av.goalsForAvg,
          homeVenueFailedToScoreRate:hv.failedToScoreRate, awayVenueFailedToScoreRate:av.failedToScoreRate,
        }
      }
    };
  });
}
function numericFeatureRows(rows:any[]) {
  return rows.map(r=>({
    homeGoalsForAvg:r.preKickoff.home.overallSeason.goalsForAvg,
    awayGoalsForAvg:r.preKickoff.away.overallSeason.goalsForAvg,
    homeGoalsAgainstAvg:r.preKickoff.home.overallSeason.goalsAgainstAvg,
    awayGoalsAgainstAvg:r.preKickoff.away.overallSeason.goalsAgainstAvg,
    homeFailedToScore:r.preKickoff.home.overallSeason.failedToScoreRate,
    awayFailedToScore:r.preKickoff.away.overallSeason.failedToScoreRate,
    homeCleanSheet:r.preKickoff.home.overallSeason.cleanSheetRate,
    awayCleanSheet:r.preKickoff.away.overallSeason.cleanSheetRate,
    homeUnder15:r.preKickoff.home.overallSeason.under15Rate,
    awayUnder15:r.preKickoff.away.overallSeason.under15Rate,
    homeVenueGoalsFor:r.preKickoff.home.venueSeason.goalsForAvg,
    awayVenueGoalsFor:r.preKickoff.away.venueSeason.goalsForAvg,
    homeVenueFailedToScore:r.preKickoff.home.venueSeason.failedToScoreRate,
    awayVenueFailedToScore:r.preKickoff.away.venueSeason.failedToScoreRate,
    combinedGoalsFor:r.preKickoff.combined.combinedGoalsForAvg,
    combinedUnder15:r.preKickoff.combined.combinedUnder15Rate,
    bothFailedToScore:r.preKickoff.combined.bothFailedToScoreSeasonRate,
    bothCleanSheet:r.preKickoff.combined.bothCleanSheetSeasonRate,
  }));
}
function compareFeatures(zero:any[], control:any[]) {
  const a=numericFeatureRows(zero), b=numericFeatureRows(control);
  const keys=Object.keys(a[0]??{});
  return keys.map(key=>{
    const av=a.map(x=>(x as Record<string, unknown>)[key]).filter((x):x is number=>typeof x==='number'&&Number.isFinite(x));
    const bv=b.map(x=>(x as Record<string, unknown>)[key]).filter((x):x is number=>typeof x==='number'&&Number.isFinite(x));
    const mean=(v:number[])=>v.length?v.reduce((s,x)=>s+x,0)/v.length:null;
    const ma=mean(av), mb=mean(bv);
    const variance=(v:number[],m:number)=>v.length>1?v.reduce((s,x)=>s+(x-m)**2,0)/(v.length-1):0;
    const pooled=ma===null||mb===null?0:Math.sqrt((variance(av,ma)+variance(bv,mb))/2);
    return {feature:key,zeroZeroMean:ma,controlMean:mb,difference:ma===null||mb===null?null:ma-mb,standardizedDifference:pooled>1e-9&&ma!==null&&mb!==null?(ma-mb)/pooled:null,zeroZeroN:av.length,controlN:bv.length};
  }).sort((x,y)=>Math.abs(y.standardizedDifference??0)-Math.abs(x.standardizedDifference??0));
}
function collectStats(node:any, out:any[], seen:Set<any>) {
  if (!node || typeof node!=='object' || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) { for (const x of node) collectStats(x,out,seen); return; }
  if (Array.isArray(node.statistics)) {
    const teamName=node.team?.displayName??node.team?.name??node.displayName??node.name??null;
    for (const s of node.statistics) if (s && typeof s==='object') out.push({team:teamName,key:s.name??s.label??s.abbreviation??null,label:s.label??s.name??null,value:s.displayValue??s.value??s.displayValue??null});
  }
  for (const [k,v] of Object.entries(node)) if (k!=='statistics') collectStats(v,out,seen);
}
function summarizeTimeline(raw:any) {
  const arrays = {
    commentary: Array.isArray(raw?.commentary) ? raw.commentary : [],
    keyEvents: Array.isArray(raw?.keyEvents) ? raw.keyEvents : [],
    plays: Array.isArray(raw?.plays) ? raw.plays : [],
  };
  const clean = (x:any) => ({
    minute: x?.time_display ?? x?.clock?.displayValue ?? x?.clock?.displayValue ?? x?.time ?? null,
    period: x?.period?.number ?? x?.period ?? null,
    type: x?.play_type_slug ?? x?.type?.text ?? x?.type?.name ?? x?.type ?? null,
    text: x?.text ?? x?.play_text ?? x?.shortText ?? x?.description ?? null,
    athlete: x?.athlete?.displayName ?? x?.athlete?.fullName ?? null,
    team: x?.team?.displayName ?? x?.team?.name ?? null,
  });
  const timeline = Object.fromEntries(Object.entries(arrays).map(([k,v])=>[k,v.map(clean).filter((x:any)=>x.text || x.type)]));
  const all = [...timeline.commentary, ...timeline.keyEvents, ...timeline.plays];
  const unique = [...new Map(all.map((x:any)=>[JSON.stringify(x),x])).values()];
  return {available:unique.length>0, counts:Object.fromEntries(Object.entries(timeline).map(([k,v])=>[k,(v as any[]).length])), events:unique};
}
function summarizeStats(raw:any) {
  const entries:any[]=[]; collectStats(raw,entries,new Set());
  const canonical:Record<string,any>={};
  const patterns:Record<string,RegExp>={
    shots:/^(totalshots|shots|shotsattempted|totalattempts)$/i,
    shotsOnTarget:/^(shotsontarget|ontarget|shotsongoal|targetshots)$/i,
    blockedShots:/^blockedshots$/i, shotsOffTarget:/^(shotsofftarget|offtarget)$/i,
    corners:/corner/i, possession:/possession/i,
    xg:/^(expectedgoals|xg|xgfor)$/i,
    fouls:/foul/i, yellowCards:/^(yellowcards|yellowcard|yc)$/i,
    redCards:/^(redcards|redcard|rc)$/i, saves:/^saves?$/i,
    offsides:/offsides?/i, passes:/^(passescompleted|totalpasses|passes)$/i
  };
  for (const e of entries) {
    const rawKey=String(e.key??e.label??'');
    const key=rawKey.toLowerCase().replace(/[^a-z]/g,'');
    for (const [name,re] of Object.entries(patterns)) if (re.test(key) || (name==='corners'&&/corner/i.test(rawKey)) || (name==='possession'&&/possession/i.test(rawKey)) || (name==='fouls'&&/foul/i.test(rawKey)) || (name==='offsides'&&/offside/i.test(rawKey))) (canonical[name]??=[]).push(e);
  }
  return {available:entries.length>0,canonical,rawEntries:entries,rawStatEntryCount:entries.length,
    rawTopLevelKeys:raw&&typeof raw==='object'?Object.keys(raw):[]};
}
async function main() {
  const leagues=SUPPORTED_LEAGUES.map(x=>({slug:x.slug,name:x.nameEn,category:x.category}));
  assert(leagues.length===14,'Unexpected SUPPORTED_LEAGUES count; refusing silent scope drift');
  // Use the exact annual ESPN scoreboard request pattern verified by the coverage probe.
  // Monthly date-range requests returned no normalized fixtures in Run #13, so do not rely on them.
  const fetchResults=await mapLimit(leagues,4,async league=>{
    const results:Fixture[]=[];
    const yearlyCoverage:any[]=[];
    for(const year of [2023,2024,2025,2026]){
      const url=`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(league.slug)}/scoreboard?dates=${year}&limit=1000`;
      try{
        const payload=await getJson(url);
        assert(Array.isArray(payload.events),`${league.slug} ${year}: ESPN response missing events array`);
        assert(payload.events.length<1000,`${league.slug} ${year}: ESPN response hit 1000-event cap`);
        let accepted=0;
        for(const event of payload.events){
          const f=normalize(event,league.slug,league.name);
          if(f){results.push(f);accepted++;}
        }
        yearlyCoverage.push({year,eventsReturned:payload.events.length,completedFixturesAccepted:accepted,status:'ok'});
      }catch(error){
        const message=error instanceof Error?error.message:String(error);
        failures.push({league:league.slug,year,stage:'scoreboard-year',error:message});
        yearlyCoverage.push({year,eventsReturned:0,completedFixturesAccepted:0,status:'failed',error:message});
      }
    }
    const unique=[...new Map(results.map(f=>[f.eventId,f])).values()];
    const seasonCoverage=SEASONS.map(season=>({
      season:season.label,
      yearRequests:yearlyCoverage.filter(y=>season.years.includes(y.year)),
      completedSeasonFixturesAccepted:unique.filter(f=>f.season===season.label).length,
      status:yearlyCoverage.filter(y=>season.years.includes(y.year)).every(y=>y.status==='ok')?'ok':'partial'
    }));
    return {league,fixtures:unique,coverage:seasonCoverage,yearlyCoverage};
  });
  // Partial collection is intentional: retain all successful annual requests and disclose gaps.
  const all=[...new Map(fetchResults.flatMap(x=>x.fixtures).map(f=>[f.eventId,f])).values()]
    .sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.eventId.localeCompare(b.eventId));
  const expectedKeys=leagues.flatMap(l=>SEASONS.map(s=>`${l.slug}:${s.label}`));
  const coverage=expectedKeys.map(key=>{
    const [league,season]=key.split(':');
    return {league,season,completedFixtures:all.filter(f=>f.league===league&&f.season===season).length,
      zeroZero:all.filter(f=>f.league===league&&f.season===season&&f.totalGoals===0).length};
  });
  assert(all.length>0,'No completed fixtures collected from any supported competition-season; cannot run study');
  const coverageByLeague=new Map<string,number[]>();
  for(const row of coverage){const xs=coverageByLeague.get(row.league)??[];xs.push(row.completedFixtures);coverageByLeague.set(row.league,xs);}
  const coverageAnomalies=[...coverageByLeague.entries()].flatMap(([league,counts])=>{
    const sorted=[...counts].sort((a,b)=>a-b), median=sorted[1]??0;
    return counts.map((count,i)=>({league,season:SEASONS[i].label,completedFixtures:count,leagueSeasonMedian:median,ratioToMedian:median?count/median:0}))
      .filter(x=>x.ratioToMedian<0.65);
  });
  // Low-coverage competition-seasons remain in the report, explicitly flagged; do not block partial analysis.
  const zeros=all.filter(f=>f.totalGoals===0);
  assert(zeros.length>0,'No 0-0 fixtures available in collected data; cannot compare causes');
  const enrichedZeros=addFeatures(zeros,all);
  // This phase deliberately retrieves and analyzes only 0-0 matches.
  const statTargets=zeros;
  const statResults=await mapLimit(statTargets,6,async f=>{
    const url=`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(f.league)}/summary?event=${encodeURIComponent(f.eventId)}`;
    try{const raw=await getJson(url);return {eventId:f.eventId,league:f.league,leagueName:f.leagueName,season:f.season,kickoffUtc:f.kickoffUtc,home:f.home,away:f.away,totalGoals:0,stats:summarizeStats(raw),timeline:summarizeTimeline(raw)};}
    catch(error){const message=error instanceof Error?error.message:String(error);failures.push({league:f.league,eventId:f.eventId,stage:'match-summary',error:message});return {eventId:f.eventId,league:f.league,leagueName:f.leagueName,season:f.season,kickoffUtc:f.kickoffUtc,home:f.home,away:f.away,totalGoals:0,stats:{available:false,canonical:{},rawEntries:[],rawStatEntryCount:0},timeline:{available:false,counts:{commentary:0,keyEvents:0,plays:0},events:[]},error:message};}
  });
  const zeroStat=statResults.filter(x=>x.stats.available);
  const statKeys=[...new Set(statResults.flatMap(x=>Object.keys(x.stats.canonical)))];
  const matchStatSummary=statKeys.map(key=>{
    const rows=zeroStat.flatMap(x=>((x.stats.canonical as Record<string, any>)[key]??[]).map((s:any)=>({league:x.league,team:s.team,value:Number(String(s.value??'').replace('%','').replace(',','.'))}))).filter(x=>Number.isFinite(x.value));
    const avg=(v:any[])=>v.length?v.reduce((sum,x)=>sum+x.value,0)/v.length:null;
    const byLeague=[...new Set(rows.map(x=>x.league))].map(league=>{const values=rows.filter(x=>x.league===league);return {league,teamValues:values.length,mean:avg(values)};});
    return {stat:key,teamValues:rows.length,mean:avg(rows),byLeague};
  });
  const byLeagueStats=zeros.map(x=>x.league).filter((v,i,a)=>a.indexOf(v)===i).map(league=>{
    const matches=statResults.filter(x=>x.league===league);
    return {league,zeroZeroMatches:matches.length,withStats:matches.filter(x=>x.stats.available).length,
      stats:matchStatSummary.map(s=>({stat:s.stat,...(s.byLeague.find(x=>x.league===league)??{teamValues:0,mean:null})}))};
  });
  const report={
    status:'PARTIAL_EXPLORATORY_DESCRIPTIVE_STUDY_ONLY',
    scope:{source:'ESPN scoreboard and match summary endpoints',supportedCompetitionCount:leagues.length,competitions:leagues,
      seasons:SEASONS.map(s=>({label:s.label,start:s.start,endExclusive:s.end})),fetchMode:'annual ESPN scoreboard requests per competition, filtered to season date boundaries',coverageAnomalies,
      fixtureCount:all.length,zeroZeroCount:zeros.length,zeroGoalControlsFetched:false,zeroZeroSummaryRequests:zeros.length,
      partialCoverage:true,coverageWarning:'A successful request does not prove historical completeness. Rows with low counts or failed month windows must not be treated as complete.'},
    coverage,
    coverageNotes:{anomalies:coverageAnomalies,failedYearRequests:failures.filter(x=>x.stage==='scoreboard-year').length,interpretation:'All available successful annual requests are analyzed. Missing/failed windows are not imputed; comparisons are restricted to same competition-season.'},
    inMatchDescriptiveStats:{
      zeroZeroMatchesWithStats:zeroStat.length,
      zeroZeroStatsAvailabilityPct:100*zeroStat.length/Math.max(1,zeros.length),
      summary:matchStatSummary,byLeague:byLeagueStats,
      note:'Only 0-0 match summaries were fetched. In-match stats are descriptive evidence only, never predictive pre-kickoff features.'
    },
    failures,
    guardrails:{productionChanged:false,poissonChanged:false,oddsUsed:false,modelTrained:false,holdoutLeakage:'No predictive model trained in this descriptive phase.',truncatedSeasonResponsesRejected:true,partialCoverageAllowed:true},
    data:{zeroZeroMatches:enrichedZeros,matchStats:statResults}
  };
  await mkdir('artifacts',{recursive:true}); await writeFile(OUT,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({status:report.status,scope:report.scope,coverage,inMatchStats:report.inMatchDescriptiveStats,failures,output:OUT},null,2));
  if(process.env.GITHUB_STEP_SUMMARY){
    const fs=await import('node:fs/promises');
    const lines=['# Zero-zero cause study: 2023/24 to 2025/26','',
      `Status: PARTIAL exploratory study. Coverage anomalies: ${coverageAnomalies.length}; failed year requests: ${failures.filter(x=>x.stage==='scoreboard-year').length}.`, '',
      `Competitions: ${leagues.length} | completed fixtures scanned: ${all.length} | 0-0 matches analyzed: ${zeros.length} (no other score groups used for match-stat analysis)`,'',
      '| Competition | Season | Completed | 0-0 |', '|---|---|---:|---:|',
      ...coverage.map(x=>`| ${x.league} | ${x.season} | ${x.completedFixtures} | ${x.zeroZero} |`),'',
      '## 0-0 match statistics, descriptive only','',
      '| الإحصائية | المتوسط | عدد قيم الفرق | الملاحظة |','|---|---:|---:|---|',
      ...report.inMatchDescriptiveStats.summary.map(x=>`| ${x.stat} | ${x.mean?.toFixed(3)??'n/a'} | ${x.teamValues} | descriptive |`),'',
      `In-match stats available: 0-0 ${zeroStat.length}/${zeros.length}.`,'',
      'In-match stats are descriptive only and are excluded from any pre-kickoff feature/training set. No model trained; no production files changed.'];
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
  }
}
await main();
