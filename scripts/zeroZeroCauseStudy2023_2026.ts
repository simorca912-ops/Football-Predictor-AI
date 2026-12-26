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
const SEASONS = [
  { label: '2023/24', start: '2023-07-01T00:00:00.000Z', end: '2024-07-01T00:00:00.000Z', years: [2023, 2024] },
  { label: '2024/25', start: '2024-07-01T00:00:00.000Z', end: '2025-07-01T00:00:00.000Z', years: [2024, 2025] },
  { label: '2025/26', start: '2025-07-01T00:00:00.000Z', end: '2026-07-01T00:00:00.000Z', years: [2025, 2026] },
] as const;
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
function summarizeStats(raw:any) {
  const entries:any[]=[]; collectStats(raw,entries,new Set());
  const canonical:Record<string,any>={};
  const patterns:Record<string,RegExp>={shots:/\b(total shots|shots)\b/i,shotsOnTarget:/shots on target|on target/i,corners:/corner/i,possession:/possession/i,xg:/expected goals|\bxg\b/i,fouls:/fouls?/i,yellowCards:/yellow cards?/i,redCards:/red cards?/i,saves:/saves?/i,offsides:/offsides?/i,blockedShots:/blocked shots?/i,passes:/passes completed|total passes/i};
  for (const e of entries) {
    const key=String(e.key??e.label??'');
    for (const [name,re] of Object.entries(patterns)) if (re.test(key)) (canonical[name]??=[]).push(e);
  }
  return {available:entries.length>0,canonical,rawStatEntryCount:entries.length};
}
async function main() {
  const leagues=SUPPORTED_LEAGUES.map(x=>({slug:x.slug,name:x.nameEn,category:x.category}));
  assert(leagues.length===14,'Unexpected SUPPORTED_LEAGUES count; refusing silent scope drift');
  const fetchResults=await mapLimit(leagues,4,async league=>{
    const results:Fixture[]=[]; const coverage:any[]=[];
    for(const season of SEASONS){
      let eventsReturned=0, accepted=0, monthRequests=0;
      try{
        const seasonStart=Date.parse(season.start), seasonEnd=Date.parse(season.end);
        let cursor=new Date(seasonStart);
        while(cursor.getTime()<seasonEnd){
          const monthStart=Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth(),1);
          const nextMonth=Date.UTC(cursor.getUTCFullYear(),cursor.getUTCMonth()+1,1);
          const rangeStart=Math.max(seasonStart,monthStart);
          const rangeEnd=Math.min(seasonEnd-86_400_000,nextMonth-86_400_000);
          const startDate=new Date(rangeStart).toISOString().slice(0,10).replaceAll('-','');
          const endDate=new Date(rangeEnd).toISOString().slice(0,10).replaceAll('-','');
          const url=`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(league.slug)}/scoreboard?dates=${startDate}-${endDate}&limit=1000`;
          monthRequests++;
          try {
            const payload=await getJson(url);
            assert(Array.isArray(payload.events),`${league.slug} ${season.label} ${startDate}-${endDate}: ESPN response missing events array`);
            assert(payload.events.length<1000,`${league.slug} ${season.label} ${startDate}-${endDate}: ESPN response hit 1000-event cap`);
            eventsReturned+=payload.events.length;
            for(const event of payload.events){const f=normalize(event,league.slug,league.name);if(f){results.push(f);accepted++;}}
          } catch(error) {
            const message=error instanceof Error?error.message:String(error);
            failures.push({league:league.slug,stage:'scoreboard-month',error:`${season.label} ${startDate}-${endDate}: ${message}`});
          }
          cursor=new Date(nextMonth);
        }
        coverage.push({season:season.label,monthRequests,eventsReturned,completedSeasonFixturesAccepted:accepted,status:failures.some(x=>x.league===league.slug&&x.stage==='scoreboard-month'&&x.error.startsWith(`${season.label}:`))?'partial':'ok'});
      }catch(error){
        const message=error instanceof Error?error.message:String(error);
        failures.push({league:league.slug,stage:'scoreboard',error:`${season.label}: ${message}`});
        coverage.push({season:season.label,monthRequests,eventsReturned,completedSeasonFixturesAccepted:accepted,status:'failed',error:message});
      }
    }
    return {league,fixtures:results,coverage};
  });
  // Partial collection is intentional: retain all successful month windows and disclose gaps.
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
  const controls=(goals:number)=>coverage.flatMap(c=>{
    const z=all.filter(f=>f.league===c.league&&f.season===c.season&&f.totalGoals===0);
    const candidates=all.filter(f=>f.league===c.league&&f.season===c.season&&f.totalGoals===goals);
    const n=Math.min(z.length,candidates.length);
    return candidates.sort((a,b)=>stableHash(a.eventId).localeCompare(stableHash(b.eventId))).slice(0,n);
  });
  const oneGoal=controls(1), twoGoals=controls(2);
  const enrichedZeros=addFeatures(zeros,all), enrichedOne=addFeatures(oneGoal,all), enrichedTwo=addFeatures(twoGoals,all);
  const statTargets=[...zeros,...oneGoal];
  const statResults=await mapLimit(statTargets,6,async f=>{
    const url=`https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(f.league)}/summary?event=${encodeURIComponent(f.eventId)}`;
    try{const raw=await getJson(url);return {eventId:f.eventId,league:f.league,season:f.season,totalGoals:f.totalGoals,stats:summarizeStats(raw)};}
    catch(error){const message=error instanceof Error?error.message:String(error);failures.push({league:f.league,eventId:f.eventId,stage:'match-summary',error:message});return {eventId:f.eventId,league:f.league,season:f.season,totalGoals:f.totalGoals,stats:{available:false,canonical:{},rawStatEntryCount:0},error:message};}
  });
  const zeroStat=statResults.filter(x=>x.totalGoals===0&&x.stats.available);
  const oneStat=statResults.filter(x=>x.totalGoals===1&&x.stats.available);
  const statKeys=[...new Set([...zeroStat,...oneStat].flatMap(x=>Object.keys(x.stats.canonical)))];
  const matchStatComparison=statKeys.map(key=>{
    const collect=(rows:any[])=>rows.flatMap(x=>(x.stats.canonical[key]??[]).map((s:any)=>({team:s.team,value:Number(String(s.value??'').replace('%','').replace(',','.'))}))).filter(x=>Number.isFinite(x.value));
    const z=collect(zeroStat),c=collect(oneStat);
    const avg=(v:any[])=>v.length?v.reduce((s,x)=>s+x.value,0)/v.length:null;
    return {stat:key,zeroZeroTeamValues:z.length,oneGoalTeamValues:c.length,zeroZeroMean:avg(z),oneGoalMean:avg(c)};
  });
  const report={
    status:'PARTIAL_EXPLORATORY_DESCRIPTIVE_STUDY_ONLY',
    scope:{source:'ESPN scoreboard and match summary endpoints',supportedCompetitionCount:leagues.length,competitions:leagues,
      seasons:SEASONS.map(s=>({label:s.label,start:s.start,endExclusive:s.end})),fetchMode:'monthly ESPN date-range scoreboard requests per competition-season',coverageAnomalies,
      fixtureCount:all.length,zeroZeroCount:zeros.length,oneGoalMatchedControlCount:oneGoal.length,twoGoalMatchedControlCount:twoGoals.length,
      zeroZeroSummaryRequests:zeros.length,oneGoalSummaryRequests:oneGoal.length,
      partialCoverage:true,coverageWarning:'A successful request does not prove historical completeness. Rows with low counts or failed month windows must not be treated as complete.'},
    coverage,
    coverageNotes:{anomalies:coverageAnomalies,failedMonthWindows:failures.filter(x=>x.stage==='scoreboard-month').length,interpretation:'All available successful month windows are analyzed. Missing/failed windows are not imputed; comparisons are restricted to same competition-season.'},
    preKickoffFeatureComparisons:{
      zeroZeroVsMatchedOneGoal:compareFeatures(enrichedZeros,enrichedOne),
      zeroZeroVsMatchedTwoGoals:compareFeatures(enrichedZeros,enrichedTwo),
      note:'Only completed fixtures strictly before target kickoff in the same league-season contribute to team profiles. No target/future match data enters pre-kickoff features.'
    },
    inMatchDescriptiveStats:{
      zeroZeroMatchesWithStats:zeroStat.length,matchedOneGoalMatchesWithStats:oneStat.length,
      zeroZeroStatsAvailabilityPct:100*zeroStat.length/Math.max(1,zeros.length),
      oneGoalStatsAvailabilityPct:100*oneStat.length/Math.max(1,oneGoal.length),
      comparison:matchStatComparison,
      note:'In-match stats are descriptive evidence only. They are not predictors and must never enter pre-kickoff training.'
    },
    failures,
    guardrails:{productionChanged:false,poissonChanged:false,oddsUsed:false,modelTrained:false,holdoutLeakage:'No predictive model trained in this descriptive phase.',truncatedSeasonResponsesRejected:true,partialCoverageAllowed:true},
    data:{zeroZeroMatches:enrichedZeros,matchedOneGoalControls:enrichedOne,matchedTwoGoalControls:enrichedTwo,matchStats:statResults}
  };
  await mkdir('artifacts',{recursive:true}); await writeFile(OUT,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({status:report.status,scope:report.scope,coverage,featureComparisons:report.preKickoffFeatureComparisons,inMatchStats:report.inMatchDescriptiveStats,failures,output:OUT},null,2));
  if(process.env.GITHUB_STEP_SUMMARY){
    const fs=await import('node:fs/promises');
    const lines=['# Zero-zero cause study: 2023/24 to 2025/26','',
      `Status: PARTIAL exploratory study. Coverage anomalies: ${coverageAnomalies.length}; failed month windows: ${failures.filter(x=>x.stage==='scoreboard-month').length}.`, '',
      `Competitions: ${leagues.length} | completed fixtures: ${all.length} | 0-0: ${zeros.length} | matched 1-goal controls: ${oneGoal.length} | matched 2-goal controls: ${twoGoals.length}`,'',
      '| Competition | Season | Completed | 0-0 |', '|---|---|---:|---:|',
      ...coverage.map(x=>`| ${x.league} | ${x.season} | ${x.completedFixtures} | ${x.zeroZero} |`),'',
      '## Strongest pre-kickoff feature differences: 0-0 vs matched one-goal controls','',
      '| Feature | 0-0 mean | Control mean | Standardized difference |','|---|---:|---:|---:|',
      ...report.preKickoffFeatureComparisons.zeroZeroVsMatchedOneGoal.slice(0,12).map(x=>`| ${x.feature} | ${x.zeroZeroMean?.toFixed(3)??'n/a'} | ${x.controlMean?.toFixed(3)??'n/a'} | ${x.standardizedDifference?.toFixed(3)??'n/a'} |`),'',
      `In-match stats available: 0-0 ${zeroStat.length}/${zeros.length}; one-goal controls ${oneStat.length}/${oneGoal.length}.`,'',
      'In-match stats are descriptive only and are excluded from any pre-kickoff feature/training set. No model trained; no production files changed.'];
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
  }
}
await main();
