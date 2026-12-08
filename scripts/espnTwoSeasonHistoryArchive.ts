import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Competitor={homeAway?:string;score?:string|number;team?:{id?:string;displayName?:string};id?:string};
type Event={id?:string;date?:string;status?:{type?:{completed?:boolean;state?:string}};competitions?:Array<{competitors?:Competitor[]}>};
type Match={id:string;date:string;league:string;homeId:string;awayId:string;home:string;away:string;homeGoals:number;awayGoals:number};
const LEAGUES=['ksa.1','ned.1','por.1','tur.1','esp.1','fra.1','ita.1','eng.1','ger.1','uefa.champions'];
const YEARS=['2025','2026'];
const START_PREVIOUS='2025-07-01',END_PREVIOUS='2026-06-30';
const START_CURRENT='2026-07-01',END_CURRENT='2026-12-08';
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const OUTPUT='artifacts/espn-two-season-history.json';
function abort(s:string):never{throw new Error('[TWO_SEASON_ARCHIVE_ABORT] '+s)}
function goals(v:string|number|undefined){if(v===undefined||v===null||String(v).trim()==='')return null;const n=Number(v);return Number.isInteger(n)&&n>=0?n:null}
function season(date:string){const d=date.slice(0,10);if(d>=START_PREVIOUS&&d<=END_PREVIOUS)return 'previous';if(d>=START_CURRENT&&d<=END_CURRENT)return 'current';return null}
async function fetchYear(league:string,year:string){
 const url='https://site.api.espn.com/apis/site/v2/sports/soccer/'+league+'/scoreboard?dates='+year+'&limit=500';
 let last:any;
 for(let attempt=1;attempt<=4;attempt++){
  try{
   const res=await fetch(url,{headers:{accept:'application/json'}});
   if(!res.ok)throw new Error('HTTP '+res.status);
   const body=await res.json() as {events?:Event[]};
   if(!Array.isArray(body.events))throw new Error('missing events array');
   if(body.events.length>=500)abort('year response reached 500-item limit; possible truncation: '+league+' '+year);
   return body.events;
  }catch(e){last=e;if(attempt<4)await new Promise(r=>setTimeout(r,1000*attempt));}
 }
 abort('fetch failed '+league+' '+year+': '+String(last));
}
async function main(){
 const snapshot=JSON.parse(await readFile(INPUT,'utf8')) as Array<{league:string;fixtureId:string;matchDate:string;homeTeamId:string;awayTeamId:string}>;
 if(snapshot.length!==933)abort('frozen snapshot count mismatch');
 const all=new Map<string,Match>(),calls:any[]=[];
 for(const league of LEAGUES)for(const year of YEARS){
  const events=await fetchYear(league,year);let completed=0,kept=0;
  for(const e of events){
   if(!e.id||!e.date)continue;
   const s=season(e.date);if(!s||e.status?.type?.completed!==true)continue;
   const cs=e.competitions?.[0]?.competitors??[],h=cs.find(x=>x.homeAway==='home'),a=cs.find(x=>x.homeAway==='away');
   const hg=goals(h?.score),ag=goals(a?.score),hi=h?.team?.id??h?.id,ai=a?.team?.id??a?.id;
   if(!hi||!ai||hg===null||ag===null)continue;
   const row:Match={id:String(e.id),date:e.date,league,homeId:String(hi),awayId:String(ai),home:h?.team?.displayName??'unknown',away:a?.team?.displayName??'unknown',homeGoals:hg,awayGoals:ag};
   const key=league+':'+row.id,old=all.get(key);
   if(old&&JSON.stringify(old)!==JSON.stringify(row))abort('conflicting duplicate event '+key);
   all.set(key,row);completed++;kept++;
  }
  calls.push({league,year,events:events.length,completedWithinSeason:completed});
  console.log('[TWO_SEASON_PROGRESS]',league,year,'events='+events.length,'completed='+completed);
 }
 const matches=[...all.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.league.localeCompare(b.league)||a.id.localeCompare(b.id));
 const previous=matches.filter(m=>season(m.date)==='previous'),current=matches.filter(m=>season(m.date)==='current');
 const domestic=snapshot.filter(m=>m.league!=='uefa.champions'),continental=snapshot.filter(m=>m.league==='uefa.champions');
 const findJoin=(m:any)=>all.get(m.league+':'+(m.fixtureId.split(':').at(-1)??''));
 const joins=[...snapshot].map(m=>{const r=findJoin(m);return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate});
 const teamsByLeague:any={};
 for(const league of LEAGUES){
  const ps=previous.filter(m=>m.league===league),cs=current.filter(m=>m.league===league);
  teamsByLeague[league]={previousSeasonMatches:ps.length,previousSeasonTeams:new Set(ps.flatMap(m=>[m.homeId,m.awayId])).size,currentSeasonMatches:cs.length,currentSeasonTeams:new Set(cs.flatMap(m=>[m.homeId,m.awayId])).size,overlapTeamIds:[...new Set(ps.flatMap(m=>[m.homeId,m.awayId]))].filter(id=>new Set(cs.flatMap(m=>[m.homeId,m.awayId])).has(id)).length};
 }
 const report={status:'ESPN_TWO_SEASON_HISTORY_COMPLETE',source:'ESPN scoreboard yearly calendar query',requests:calls.length,calls,previousSeason:{start:START_PREVIOUS,end:END_PREVIOUS,matches:previous.length,teams:new Set(previous.flatMap(m=>[m.homeId,m.awayId])).size},currentSeason:{start:START_CURRENT,end:END_CURRENT,matches:current.length,teams:new Set(current.flatMap(m=>[m.homeId,m.awayId])).size},matchesByLeague:teamsByLeague,snapshot:{rows:933,domesticRows:domestic.length,continentalRows:continental.length,exactJoins:joins.filter(Boolean).length,allFixturesJoined:joins.every(Boolean)},dataQuality:{uniqueEventIds:new Set(matches.map(m=>m.league+':'+m.id)).size===matches.length,validScores:matches.every(m=>Number.isInteger(m.homeGoals)&&m.homeGoals>=0&&Number.isInteger(m.awayGoals)&&m.awayGoals>=0),noSelfMatches:matches.every(m=>m.homeId!==m.awayId),datesInScope:matches.every(m=>season(m.date)!==null)},matches,sha256:createHash('sha256').update(JSON.stringify(matches)).digest('hex')};
 if(previous.length<1000)abort('previous season history unexpectedly sparse: '+previous.length);
 if(current.length<500)abort('current season history unexpectedly sparse: '+current.length);
 if(!joins.every(Boolean))abort('one or more frozen fixtures failed exact event/team/date join');
 if(!Object.values(report.dataQuality).every(Boolean))abort('archive data-quality checks failed');
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');
 console.log('[TWO_SEASON_ARCHIVE_REPORT]',JSON.stringify({...report,matches:undefined},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
