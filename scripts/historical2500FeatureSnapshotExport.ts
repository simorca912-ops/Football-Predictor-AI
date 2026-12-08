import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isEligibleCompletedPriorFixture, BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS } from '../src/shared/backtestAsOf.ts';

type ScoreValue = string | number | { value?: number; displayValue?: string };
type Target = {
  fixtureId: string;
  eventId: string;
  leagueSlug: string;
  matchDate: string;
  predictedAt: string;
  homeTeamId: string;
  awayTeamId: string;
};
type RawEvent = {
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
};
type Match = {
  id: string; league: string; kickoffMs: number; kickoff: string;
  homeId: string; awayId: string; homeName: string; awayName: string;
  homeGoals: number; awayGoals: number; seasonYear: number | null; statusLabel: string;
};
type TeamGame = {
  id: string; date: string; kickoffMs: number; venue: 'home' | 'away';
  opponentId: string; opponentName: string; gf: number; ga: number;
  points: number; seasonYear: number | null;
};
type FeatureTeam = {
  id: string; playedBeforeCutoff: number; goalsFor: number; goalsAgainst: number;
  avgGoalsFor: number | null; avgGoalsAgainst: number | null; points: number;
  pointsPerMatch: number | null; last5: Array<{ fixtureId: string; date: string; venue: string; gf: number; ga: number; points: number }>;
  homeSplit: { played: number; goalsFor: number; goalsAgainst: number; avgGoalsFor: number | null; avgGoalsAgainst: number | null };
  awaySplit: { played: number; goalsFor: number; goalsAgainst: number; avgGoalsFor: number | null; avgGoalsAgainst: number | null };
  seasonToDate: null | { seasonYear: number; played: number; goalsFor: number; goalsAgainst: number; avgGoalsFor: number; avgGoalsAgainst: number; points: number; pointsPerMatch: number };
  opponentStrength: { matchesWithKnownOpponent: number; meanOpponentPointsPerMatch: number | null };
  observedSeasonRank: number | null; seasonTableTeams: number; elo: number;
};
const INPUT = 'artifacts/historical-2500-walk-forward-dataset.json';
const OUTPUT = 'artifacts/historical-2500-feature-snapshots.json';
const BUFFER_MS = BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS;
const EXPECTED_TARGET_IDS_SHA256 = '46580a2b639399b5fcf0eb72339e56a3cfbf199ece81c7e0afde6753118d1589';
const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const cache = new Map<string, unknown>();

function abort(message: string): never { throw new Error('[FEATURE_SNAPSHOT_ABORT] ' + message); }
function parseScore(value: ScoreValue | undefined): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value);
  if (value && typeof value === 'object') return Number(value.value ?? value.displayValue);
  return Number.NaN;
}
function parseEvent(raw: RawEvent, league: string): Match | null {
  const comp = raw.competitions?.[0];
  if (!raw.id || !raw.date || !comp?.status?.type?.completed) return null;
  const home = comp.competitors?.find(x => x.homeAway === 'home');
  const away = comp.competitors?.find(x => x.homeAway === 'away');
  if (!home?.id || !away?.id) return null;
  const hg = parseScore(home.score), ag = parseScore(away.score);
  const kickoffMs = Date.parse(raw.date);
  if (!Number.isFinite(kickoffMs) || !Number.isInteger(hg) || !Number.isInteger(ag) || hg < 0 || ag < 0) return null;
  const year = Number(raw.season?.year);
  return {
    id: String(raw.id), league, kickoffMs, kickoff: new Date(kickoffMs).toISOString(),
    homeId: String(home.id), awayId: String(away.id),
    homeName: home.team?.displayName ?? '', awayName: away.team?.displayName ?? '',
    homeGoals: hg, awayGoals: ag, seasonYear: Number.isInteger(year) ? year : null,
    statusLabel: [comp.status?.type?.detail, comp.status?.type?.shortDetail].filter(Boolean).join(' '),
  };
}
async function getJson(url: string): Promise<any> {
  const existing = cache.get(url);
  if (existing) return existing;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 350 * attempt));
      const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'SimouHybridResearch/1.0' }, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
      const data = await response.json();
      cache.set(url, data);
      return data;
    } catch (error) { lastError = error; }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      out[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return out;
}
function mean(values: number[]): number | null { return values.length ? values.reduce((a,b)=>a+b,0)/values.length : null; }
function summarizeGames(games: TeamGame[]) {
  const gf = games.reduce((s,g)=>s+g.gf,0), ga = games.reduce((s,g)=>s+g.ga,0);
  const points = games.reduce((s,g)=>s+g.points,0);
  return { played: games.length, goalsFor: gf, goalsAgainst: ga, avgGoalsFor: games.length ? gf/games.length : null, avgGoalsAgainst: games.length ? ga/games.length : null, points, pointsPerMatch: games.length ? points/games.length : null };
}
function makeTeamGames(teamId: string, prior: Match[]): TeamGame[] {
  const games: TeamGame[] = [];
  for (const m of prior) {
    if (m.homeId === teamId) {
      games.push({
        id: m.id, date: m.kickoff, kickoffMs: m.kickoffMs, venue: 'home',
        opponentId: m.awayId, opponentName: m.awayName,
        gf: m.homeGoals, ga: m.awayGoals,
        points: m.homeGoals > m.awayGoals ? 3 : m.homeGoals === m.awayGoals ? 1 : 0,
        seasonYear: m.seasonYear,
      });
    } else if (m.awayId === teamId) {
      games.push({
        id: m.id, date: m.kickoff, kickoffMs: m.kickoffMs, venue: 'away',
        opponentId: m.homeId, opponentName: m.homeName,
        gf: m.awayGoals, ga: m.homeGoals,
        points: m.awayGoals > m.homeGoals ? 3 : m.awayGoals === m.homeGoals ? 1 : 0,
        seasonYear: m.seasonYear,
      });
    }
  }
  return games.sort((a, b) => a.kickoffMs - b.kickoffMs || a.id.localeCompare(b.id));
}
function buildTable(prior: Match[]) {
  const table = new Map<string,{played:number;points:number;gf:number;ga:number}>();
  for (const m of prior) {
    const h=table.get(m.homeId)??{played:0,points:0,gf:0,ga:0}, a=table.get(m.awayId)??{played:0,points:0,gf:0,ga:0};
    h.played++;a.played++;h.gf+=m.homeGoals;h.ga+=m.awayGoals;a.gf+=m.awayGoals;a.ga+=m.homeGoals;
    h.points+=m.homeGoals>m.awayGoals?3:m.homeGoals===m.awayGoals?1:0;
    a.points+=m.awayGoals>m.homeGoals?3:m.awayGoals===m.homeGoals?1:0;
    table.set(m.homeId,h);table.set(m.awayId,a);
  }
  const rows=[...table.entries()].sort((x,y)=>y[1].points-x[1].points || ((y[1].gf-y[1].ga)-(x[1].gf-x[1].ga)) || y[1].gf-x[1].gf || x[0].localeCompare(y[0]));
  return { table, ranks:new Map(rows.map(([id],i)=>[id,i+1])) };
}
function buildElo(prior: Match[]) {
  const ratings=new Map<string,number>();
  const get=(id:string)=>ratings.get(id)??1500;
  for (const m of [...prior].sort((a,b)=>a.kickoffMs-b.kickoffMs || a.id.localeCompare(b.id))) {
    const h=get(m.homeId),a=get(m.awayId);
    const expected=1/(1+Math.pow(10,(a-(h+55))/400));
    const actual=m.homeGoals>m.awayGoals?1:m.homeGoals===m.awayGoals?.5:0;
    const change=20*(actual-expected);
    ratings.set(m.homeId,h+change);ratings.set(m.awayId,a-change);
  }
  return ratings;
}
function buildFeatureTeam(teamId:string, prior:Match[], table:ReturnType<typeof buildTable>, elo:Map<string,number>, seasonYear:number|null):FeatureTeam {
  const games=makeTeamGames(teamId,prior), all=summarizeGames(games);
  const home=games.filter(g=>g.venue==='home'), away=games.filter(g=>g.venue==='away');
  const h=summarizeGames(home), a=summarizeGames(away);
  const oppPpm=games.map(g=>{const t=table.table.get(g.opponentId);return t&&t.played?t.points/t.played:null;}).filter((x):x is number=>x!==null);
  const seasonGames=seasonYear===null?[]:games.filter(g=>g.seasonYear===seasonYear);
  const season=summarizeGames(seasonGames);
  return {
    id:teamId,playedBeforeCutoff:all.played,goalsFor:all.goalsFor,goalsAgainst:all.goalsAgainst,
    avgGoalsFor:all.avgGoalsFor,avgGoalsAgainst:all.avgGoalsAgainst,points:all.points,pointsPerMatch:all.pointsPerMatch,
    last5:games.slice(-5).map(g=>({fixtureId:g.id,date:g.date,venue:g.venue,gf:g.gf,ga:g.ga,points:g.points})),
    homeSplit:{played:h.played,goalsFor:h.goalsFor,goalsAgainst:h.goalsAgainst,avgGoalsFor:h.avgGoalsFor,avgGoalsAgainst:h.avgGoalsAgainst},
    awaySplit:{played:a.played,goalsFor:a.goalsFor,goalsAgainst:a.goalsAgainst,avgGoalsFor:a.avgGoalsFor,avgGoalsAgainst:a.avgGoalsAgainst},
    seasonToDate:seasonYear===null||season.played===0?null:{seasonYear,played:season.played,goalsFor:season.goalsFor,goalsAgainst:season.goalsAgainst,avgGoalsFor:season.avgGoalsFor!,avgGoalsAgainst:season.avgGoalsAgainst!,points:season.points,pointsPerMatch:season.pointsPerMatch!},
    opponentStrength:{matchesWithKnownOpponent:oppPpm.length,meanOpponentPointsPerMatch:mean(oppPpm)},
    observedSeasonRank:table.ranks.get(teamId)??null,seasonTableTeams:table.table.size,elo:elo.get(teamId)??1500,
  };
}
async function main() {
  const raw=await readFile(INPUT,'utf8'), parsed=JSON.parse(raw) as {metadata:{target:number;sha256:string;frozenTargetFixtureIdsSha256?:string};matches:Target[]};
  const targets=parsed.matches;
  if(targets.length!==2500||parsed.metadata.target!==2500)abort('input must contain exactly 2500 target fixtures');
  const inputHash=createHash('sha256').update(raw).digest('hex');
  const targetIds=targets.map(target=>target.fixtureId);
  const cohortHash=createHash('sha256').update(JSON.stringify(targetIds)).digest('hex');
  if (cohortHash!==EXPECTED_TARGET_IDS_SHA256) abort('frozen fixture ID cohort hash mismatch: '+cohortHash);
  if (parsed.metadata.frozenTargetFixtureIdsSha256!==EXPECTED_TARGET_IDS_SHA256) abort('dataset metadata does not match the reviewed frozen fixture ID manifest');
  const leagues=[...new Set(targets.map(x=>x.leagueSlug))].sort();
  const snapshots:any[]=[];
  const leagueAudit:any[]=[];
  for (const league of leagues) {
    const rows=targets.filter(x=>x.leagueSlug===league);
    const teamData=await getJson(BASE+league+'/teams');
    const currentIds=(teamData.sports?.[0]?.leagues?.[0]?.teams??[]).map((x:any)=>String(x.team?.id??'')).filter(Boolean);
    const teamIds=[...new Set([...currentIds,...rows.flatMap(x=>[x.homeTeamId,x.awayTeamId])])];
    const schedules=await mapLimit(teamIds,6,async id=>{
      const data=await getJson(BASE+league+'/teams/'+encodeURIComponent(id)+'/schedule');
      return {id,events:(data.events??[]) as RawEvent[]};
    });
    const eventMap=new Map<string,Match>();
    for (const schedule of schedules) for (const rawEvent of schedule.events) {
      const match=parseEvent(rawEvent,league);
      if (!match) continue;
      const old=eventMap.get(match.id);
      if (old && (old.homeId!==match.homeId||old.awayId!==match.awayId||old.kickoffMs!==match.kickoffMs||old.homeGoals!==match.homeGoals||old.awayGoals!==match.awayGoals)) abort('conflicting duplicate ESPN event '+league+':'+match.id);
      eventMap.set(match.id,match);
    }
    let joined=0,missing=0,cutoffViolations=0,seasonMetadataMissing=0;
    for (const target of rows) {
      const match=eventMap.get(target.eventId);
      const kickoffMs=Date.parse(target.matchDate),predictedMs=Date.parse(target.predictedAt);
      if (!match || match.homeId!==target.homeTeamId || match.awayId!==target.awayTeamId || match.kickoffMs!==kickoffMs) { missing++; continue; }
      joined++;
      if (!Number.isFinite(kickoffMs)||Math.abs((kickoffMs-BUFFER_MS)-predictedMs)>60_000) abort('predictedAt is not kickoff minus six hours: '+target.fixtureId);
      const cutoffMs=kickoffMs-BUFFER_MS;
      const prior=[...eventMap.values()].filter(x=>x.id!==target.eventId && isEligibleCompletedPriorFixture(x.kickoffMs,kickoffMs,true,x.statusLabel,BUFFER_MS)).sort((a,b)=>a.kickoffMs-b.kickoffMs||a.id.localeCompare(b.id));
      if (prior.some(x=>x.id===target.eventId || !isEligibleCompletedPriorFixture(x.kickoffMs,kickoffMs,true,x.statusLabel,BUFFER_MS))) cutoffViolations++;
      const seasonYear=match.seasonYear;
      const seasonPrior=seasonYear===null?[]:prior.filter(x=>x.seasonYear===seasonYear);
      const table=buildTable(seasonPrior),elo=buildElo(prior);
      if (seasonYear===null) seasonMetadataMissing++;
      const leagueGoalsHome=prior.reduce((s,x)=>s+x.homeGoals,0),leagueGoalsAway=prior.reduce((s,x)=>s+x.awayGoals,0);
      const leagueSummary={
        priorMatches:prior.length,seasonPriorMatches:seasonPrior.length,teamsInSeasonTable:table.table.size,
        avgHomeGoals:prior.length?leagueGoalsHome/prior.length:null,
        avgAwayGoals:prior.length?leagueGoalsAway/prior.length:null,
        homeWinRate:prior.length?prior.filter(x=>x.homeGoals>x.awayGoals).length/prior.length:null,
        drawRate:prior.length?prior.filter(x=>x.homeGoals===x.awayGoals).length/prior.length:null,
        awayWinRate:prior.length?prior.filter(x=>x.homeGoals<x.awayGoals).length/prior.length:null,
      };
      const home=buildFeatureTeam(target.homeTeamId,prior,table,elo,seasonYear);
      const away=buildFeatureTeam(target.awayTeamId,prior,table,elo,seasonYear);
      snapshots.push({
        fixtureId:target.fixtureId,eventId:target.eventId,leagueSlug:league,kickoff:new Date(kickoffMs).toISOString(),
        informationCutoff:new Date(cutoffMs).toISOString(),homeTeamId:target.homeTeamId,awayTeamId:target.awayTeamId,
        featureSource:'ESPN team schedules',priorFixtureIds:prior.map(x=>x.id),league:leagueSummary,
        home,away,seasonMetadataAvailable:seasonYear!==null,
      });
    }
    leagueAudit.push({league,targetFixtures:rows.length,teamsQueried:teamIds.length,uniqueCompletedEvents:eventMap.size,exactFixtureJoins:joined,missingOrMismatched:missing,cutoffViolations,seasonMetadataMissing});
    console.log('[FEATURE_EXPORT_LEAGUE]',JSON.stringify(leagueAudit[leagueAudit.length-1]));
  }
  if (snapshots.length!==targets.length) abort('incomplete feature snapshots: '+snapshots.length+'/'+targets.length);
  if (leagueAudit.some(x=>x.missingOrMismatched!==0||x.cutoffViolations!==0)) abort('fixture join or cutoff audit failed');
  const snapshotText=JSON.stringify({metadata:{status:'HISTORICAL_2500_FEATURE_SNAPSHOTS_COMPLETE',targetCount:targets.length,inputSha256:inputHash,canonicalCohortSha256:cohortHash,priorCompletionBufferHours:6,featureSchemaVersion:1,productionChanged:false,source:'ESPN team schedules',seasonTotalsPolicy:'seasonToDate and observedSeasonRank use same-season prior fixtures only when ESPN event season.year is present; otherwise null/empty, never inferred'},leagueAudit,snapshots},null,2)+'\n';
  const outputHash=createHash('sha256').update(snapshotText).digest('hex');
  await mkdir('artifacts',{recursive:true});
  await writeFile(OUTPUT,snapshotText);
  await writeFile('artifacts/historical-2500-feature-snapshot-manifest.json',JSON.stringify({status:'HISTORICAL_2500_FEATURE_SNAPSHOTS_COMPLETE',targetCount:snapshots.length,inputSha256:inputHash,canonicalCohortSha256:cohortHash,outputSha256:outputHash,leagueAudit,zeroJoinFailures:true,zeroCutoffViolations:true,productionChanged:false},null,2)+'\n');
  console.log('[FEATURE_EXPORT_COMPLETE]',JSON.stringify({targetCount:snapshots.length,inputSha256:inputHash,outputSha256:outputHash,leagueAudit}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
