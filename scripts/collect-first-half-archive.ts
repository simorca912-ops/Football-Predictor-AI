#!/usr/bin/env node
/**
 * Research-only ESPN first-half archive collector.
 * Usage:
 *   npx tsx scripts/collect-first-half-archive.ts --from 2024-08-01 --to 2025-05-31 --leagues eng.1,esp.1,ger.1 --out research/first-half-goal/data/archive.csv
 *
 * ESPN endpoints are undocumented. Use only where permitted by applicable terms.
 * Missing/ambiguous HT labels are written with blank HT fields, never coerced to 0.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseNonNegativeInteger, parseTwoHalfScores, reconcileHalfScores, validateIsoDate, validateFixtureIdentity, parseCsvRecords, fixtureIdentityKey } from '../src/shared/firstHalfArchive.ts';

type Json = Record<string, any>;
type EventRow = {
  provider: string; provider_event_id: string; league_slug: string; season: string;
  kickoff_utc: string; home_team_id: string; away_team_id: string;
  home_team_name: string; away_team_name: string; final_home_goals: string; final_away_goals: string;
  ht_home_goals: string; ht_away_goals: string; second_half_home_goals: string; second_half_away_goals: string;
  ht_total_goals: string; ht_goal_label_1plus: string; match_status: string;
  summary_fetched_at_utc: string; scoreboard_fetched_at_utc: string; summary_sha256: string;
  label_source: string; label_validation_status: string; missing_reason: string;
};
const BASE='https://site.api.espn.com/apis/site/v2/sports/soccer';
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function args(){const a=process.argv.slice(2);const m=new Map<string,string>();for(let i=0;i<a.length;i+=2)m.set(a[i],a[i+1]??'');return m;}
function day(s:string){return validateIsoDate(s);}
function dates(from:string,to:string){const out:string[]=[];for(let d=new Date(from+'T00:00:00Z');d<=new Date(to+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1))out.push(d.toISOString().slice(0,10).replaceAll('-',''));return out;}
async function get(url:string){const response=await fetch(url,{headers:{'user-agent':'SimoKora-FirstHalfResearch/1.0','accept':'application/json'}});if(response.status===403||response.status===429)throw new Error('ESPN access denied/rate limited; stop collection and review permissions/rate limits.');if(!response.ok)throw new Error('HTTP '+response.status+' for '+url);return {data:await response.json() as Json,fetchedAt:new Date().toISOString()};}
function status(e:Json){return String(e.status?.type?.state??e.competitions?.[0]?.status?.type?.state??'unknown');}
function score(c:Json):number|null{return parseNonNegativeInteger(c?.score);}
function parseLabel(summary:Json,homeId:string,awayId:string,fh:number,fa:number){
 const cs=summary.header?.competitions?.[0]?.competitors??[];
 const h=cs.find((x:Json)=>String(x.id)===homeId),a=cs.find((x:Json)=>String(x.id)===awayId);
 const hl=parseTwoHalfScores(h?.linescores),al=parseTwoHalfScores(a?.linescores);
 if(reconcileHalfScores(hl,al,fh,fa))return {hh:hl![0],ah:al![0],sh:hl![1],sa:al![1],source:'linescores'};
 const ev=(summary.keyEvents??[]).filter((x:Json)=>x.scoringPlay&&(x.period?.number===1||x.period?.number===2));
 if(ev.length===fh+fa){let hh=0,ah=0,sh=0,sa=0;for(const x of ev){const id=String(x.team?.id??'');if(id===homeId){if(x.period.number===1)hh++;else sh++;}else if(id===awayId){if(x.period.number===1)ah++;else sa++;}else return null;}if(hh+sh===fh&&ah+sa===fa)return {hh,ah,sh,sa,source:'keyEvents_reconciled'};}
 return null;
}
function csvCell(v:string){return '"'+v.replaceAll('"','""')+'"';}
const header='provider,provider_event_id,league_slug,season,kickoff_utc,home_team_id,away_team_id,home_team_name,away_team_name,final_home_goals,final_away_goals,ht_home_goals,ht_away_goals,second_half_home_goals,second_half_away_goals,ht_total_goals,ht_goal_label_1plus,match_status,summary_fetched_at_utc,scoreboard_fetched_at_utc,summary_sha256,label_source,label_validation_status,missing_reason';
function rowCsv(r:EventRow){return Object.values(r).map(csvCell).join(',');}
async function main(){
 const a=args(),from=day(a.get('--from')??''),to=day(a.get('--to')??'');if(from>to)throw new Error('--from must be <= --to');
 const leagues=(a.get('--leagues')??'').split(',').map(x=>x.trim()).filter(Boolean);if(!leagues.length||leagues.some(x=>!/^[a-z0-9._-]+$/i.test(x)))throw new Error('Provide --leagues as comma-separated ESPN slugs.');
 const out=resolve(a.get('--out')??'research/first-half-goal/data/archive.csv');await mkdir(dirname(out),{recursive:true});
 let existing='';try{existing=await readFile(out,'utf8')}catch{};if(!existing){existing=header+'\n';await writeFile(out,existing);}
 const parsedExisting=parseCsvRecords(existing);
 if(!parsedExisting||!parsedExisting.length||parsedExisting[0].join(',')!==header)throw new Error('Existing archive CSV is malformed or has an unexpected header; refusing to append.');
 const columns=parsedExisting[0],columnIndex=new Map(columns.map((name,index)=>[name,index]));
 const requiredColumns=['provider','provider_event_id','league_slug','season','kickoff_utc','home_team_id','away_team_id'];
 if(requiredColumns.some(name=>!columnIndex.has(name)))throw new Error('Existing archive CSV is missing identity columns; refusing to append.');
 const seenFixtureKeys=new Set<string>(),seenByProviderEventId=new Map<string,string>();
 for(const row of parsedExisting.slice(1)){
  if(row.length!==columns.length)throw new Error('Existing archive CSV contains a row with the wrong number of columns; refusing to append.');
  const identity={provider:row[columnIndex.get('provider')!],providerEventId:row[columnIndex.get('provider_event_id')!],leagueId:row[columnIndex.get('league_slug')!],season:row[columnIndex.get('season')!],kickoffUtc:row[columnIndex.get('kickoff_utc')!],homeTeamId:row[columnIndex.get('home_team_id')!],awayTeamId:row[columnIndex.get('away_team_id')!]};
  const key=fixtureIdentityKey(identity);
  if(!key)throw new Error('Existing archive CSV contains an invalid fixture identity; refusing to append.');
  const prior=seenByProviderEventId.get(identity.providerEventId);
  if(prior)throw new Error('Existing archive CSV contains a repeated provider event ID (duplicate or identity conflict): '+identity.providerEventId);
  seenByProviderEventId.set(identity.providerEventId,key);seenFixtureKeys.add(key);
 }
 let listed=0,completed=0,verified=0,missing=0,failed=0,duplicates=0,identityConflicts=0;
 for(const date of dates(from,to))for(const league of leagues){
  let board;try{board=await get(`${BASE}/${league}/scoreboard?dates=${date}`);}catch(e){failed++;process.stderr.write(String(e)+'\n');if(String(e).includes('access denied'))throw e;continue;}
  const events=board.data.events??[];
  for(const ev of events){listed++;const id=String(ev.id??'');if(!id)continue;
   const comp=ev.competitions?.[0],cs=comp?.competitors??[];const home=cs.find((x:Json)=>x.homeAway==='home'),away=cs.find((x:Json)=>x.homeAway==='away');
   const hs=home?score(home):null,as=away?score(away):null;const st=status(ev);if(st!=='post'||hs===null||as===null)continue;
   const season=String(ev.season?.year??ev.season?.displayName??'');
   const identity={provider:'ESPN',providerEventId:id,leagueId:league,season,kickoffUtc:String(ev.date??''),homeTeamId:String(home?.id??''),awayTeamId:String(away?.id??'')};
   if(!validateFixtureIdentity(identity)){failed++;process.stderr.write('Skipping completed event with incomplete or invalid fixture identity: '+id+'\n');continue;}
   const identityKey=fixtureIdentityKey(identity);
   const priorIdentityKey=seenByProviderEventId.get(id);
   if(priorIdentityKey&&priorIdentityKey!==identityKey){identityConflicts++;failed++;process.stderr.write('Provider event ID maps to conflicting fixture identity; skipping: '+id+'\n');continue;}
   if(priorIdentityKey===identityKey||seenFixtureKeys.has(identityKey!)){duplicates++;continue;}
   completed++;
   let summary:Json|null=null,fetchedAt='',digest='',label:any=null,reason='';
   try{const got=await get(`${BASE}/${league}/summary?event=${encodeURIComponent(id)}`);summary=got.data;fetchedAt=got.fetchedAt;digest=createHash('sha256').update(JSON.stringify(summary)).digest('hex');label=parseLabel(summary,String(home.id),String(away.id),hs,as);if(!label)reason='missing_or_unreconciled_half_time_data';}
   catch(e){reason='summary_fetch_failed: '+String(e);failed++;}
   // Do not persist a failed summary fetch as a completed archive row. Leaving the
   // event unrecorded makes it eligible for a clean retry on the next run.
   if(!summary)continue;
   if(label)verified++;else missing++;
   const r:EventRow={provider:'ESPN',provider_event_id:id,league_slug:league,season,kickoff_utc:String(ev.date??''),home_team_id:String(home?.id??''),away_team_id:String(away?.id??''),home_team_name:String(home?.team?.displayName??''),away_team_name:String(away?.team?.displayName??''),final_home_goals:String(hs),final_away_goals:String(as),ht_home_goals:label?String(label.hh):'',ht_away_goals:label?String(label.ah):'',second_half_home_goals:label?String(label.sh):'',second_half_away_goals:label?String(label.sa):'',ht_total_goals:label?String(label.hh+label.ah):'',ht_goal_label_1plus:label?String(Number(label.hh+label.ah>0)):'',match_status:st,summary_fetched_at_utc:fetchedAt,scoreboard_fetched_at_utc:board.fetchedAt,summary_sha256:digest,label_source:label?.source??'',label_validation_status:label?'verified':'missing',missing_reason:reason};
   await appendFile(out,rowCsv(r)+'\n');seenFixtureKeys.add(identityKey!);seenByProviderEventId.set(id,identityKey!);await sleep(250);
  }
  await sleep(300);
 }
 const report={from,to,leagues,listed,completed,verified_ht_labels:verified,missing_ht_labels:missing,failed_requests:failed,duplicate_fixtures:duplicates,identity_conflicts:identityConflicts,verified_coverage_pct:completed?Number((verified/completed*100).toFixed(2)):null,output:out,generated_at:new Date().toISOString()};
 const reportPath=out.replace(/\.csv$/,'-coverage.json');await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');process.stdout.write(JSON.stringify(report,null,2)+'\n');
}
main().catch(e=>{process.stderr.write(String(e)+'\n');process.exitCode=1;});
