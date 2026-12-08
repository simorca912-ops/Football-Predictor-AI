import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const PENDING='artifacts/forecast-audit-v1-pending.json';
const READY='artifacts/forecast-audit-v1-ready.json';
const FROZEN='artifacts/forecast-shadow-holdout-frozen-manifest.json';
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
function parseCsvLine(line:string){
 const out:string[]=[];let i=0;
 while(i<line.length){if(line[i]==='"'){i++;let v='';while(i<line.length){if(line[i]==='"'&&line[i+1]==='"'){v+='"';i+=2;}else if(line[i]==='"'){i++;break;}else v+=line[i++];}out.push(v);if(line[i]===',')i++;}
 else{let j=line.indexOf(',',i);if(j<0)j=line.length;out.push(line.slice(i,j));i=j+1;}}
 return out;
}
async function csvOdds(){
 const res=await fetch('https://raw.githubusercontent.com/tipsaudit/track-record-public/main/datasets/tipsaudit-predictions-all.csv');
 if(!res.ok)throw new Error('TipsAudit CSV HTTP '+res.status);
 const csv=await res.text(),lines=csv.trim().split('\n'),headers=parseCsvLine(lines[0]),ix=(name:string)=>headers.indexOf(name);
 const indexes={id:ix('id'),hash:ix('record_hash'),void:ix('void_reason'),reversed:ix('teams_reversed_after_logging'),home:ix('fair_prob_home'),draw:ix('fair_prob_draw'),away:ix('fair_prob_away'),homeOdds:ix('pin_open_home'),drawOdds:ix('pin_open_draw'),awayOdds:ix('pin_open_away')};
 const map=new Map<string,any>();
 for(const line of lines.slice(1)){const c=parseCsvLine(line);if(c.length!==headers.length||c[indexes.void]||c[indexes.reversed]==='1')continue;map.set(String(c[indexes.id])+'|'+c[indexes.hash],{
  fairProbHome:Number(c[indexes.home]),fairProbDraw:Number(c[indexes.draw]),fairProbAway:Number(c[indexes.away]),
  oddsHome:Number(c[indexes.homeOdds]),oddsDraw:Number(c[indexes.drawOdds]),oddsAway:Number(c[indexes.awayOdds]),
 });}
 return {map,hash:sha(csv),rows:lines.length-1};
}
async function main(){
 const pending=JSON.parse(await readFile(PENDING,'utf8')) as any[];
 let priorReady:any[]=[];try{priorReady=JSON.parse(await readFile(READY,'utf8'));}catch{}
 let odds:{map:Map<string,any>;hash:string;rows:number}={map:new Map(),hash:'unavailable',rows:0};try{odds=await csvOdds();}catch(e){console.warn('[TIPS_AUDIT_CSV_UNAVAILABLE]',e instanceof Error?e.message:String(e));}
 const ready:any[]=[...priorReady],unsettled:any[]=[],rejected:any[]=[];const settledIds=new Set(priorReady.map(x=>x.fixtureId));let oddsJoined=0;
 for(const row of pending){
  if(settledIds.has(row.fixtureId))continue;
  if(!row.forecasts||!['Poisson','NBMarketTemperature','Isotonic','MarketBlendTuned'].every((name:string)=>row.forecasts[name])||!Array.isArray(row.forecasts.Poisson.exactScoreTop5)||!Object.prototype.hasOwnProperty.call(row,'poissonLearning')){rejected.push({fixtureId:row.fixtureId,reason:'preregistered_full_app_shadow_forecasts_missing'});continue;}
  const eventId=String(row.fixtureId).split(':').pop()??'',slug=row.league;if(!eventId){rejected.push({fixtureId:row.fixtureId,reason:'missing_event_id'});continue;}
  try{
   const url='https://site.api.espn.com/apis/site/v2/sports/soccer/'+slug+'/summary?event='+encodeURIComponent(eventId);
   const res=await fetch(url,{headers:{accept:'application/json'}});
   if(!res.ok){unsettled.push({fixtureId:row.fixtureId,reason:'summary_http_'+res.status});continue;}
   const summary:any=await res.json(),comp=summary.header?.competitions?.[0];
   if(!comp?.status?.type?.completed){unsettled.push({fixtureId:row.fixtureId,reason:'not_completed'});continue;}
   const home=comp.competitors?.find((x:any)=>String(x.id)===String(row.homeTeamId))??comp.competitors?.find((x:any)=>x.homeAway==='home');
   const away=comp.competitors?.find((x:any)=>String(x.id)===String(row.awayTeamId))??comp.competitors?.find((x:any)=>x.homeAway==='away');
   const hg=Number.parseInt(String(home?.score??''),10),ag=Number.parseInt(String(away?.score??''),10);
   if(!Number.isInteger(hg)||hg<0||!Number.isInteger(ag)||ag<0){unsettled.push({fixtureId:row.fixtureId,reason:'score_missing'});continue;}
   const settledDate=comp.date??summary.header?.competitions?.[0]?.date??null;
   if(settledDate&&new Date(settledDate).toISOString().slice(0,10)!==row.matchDate){rejected.push({fixtureId:row.fixtureId,reason:'kickoff_date_changed',sourceDate:settledDate,expectedDate:row.matchDate});continue;}
   const result={...row,actualHomeGoals:hg,actualAwayGoals:ag,settledAt:new Date().toISOString(),outcomeSource:'ESPN official match summary',outcomeSnapshotHash:sha(JSON.stringify(summary))};
   const tip=row.tipsAuditRecord;
   if(tip?.id!==undefined&&tip?.hash){const market=odds.map.get(String(tip.id)+'|'+String(tip.hash));if(market&&[market.fairProbHome,market.fairProbDraw,market.fairProbAway].every((x:number)=>Number.isFinite(x)&&x>=0&&x<=1)&&Math.abs(market.fairProbHome+market.fairProbDraw+market.fairProbAway-1)<=1e-4){Object.assign(result,market,{oddsCapturedAt:tip.oddsCapturedAt,oddsSource:'TipsAudit CC-BY-4.0',oddsRecordHash:tip.hash});oddsJoined++;}}
   delete result.tipsAuditRecord;
   ready.push(result);settledIds.add(row.fixtureId);
  }catch(e){unsettled.push({fixtureId:row.fixtureId,reason:e instanceof Error?e.message:String(e)});}
 }
 await mkdir('artifacts',{recursive:true});await writeFile(READY,JSON.stringify(ready,null,2));
 const eligible=[...new Map(ready.filter(x=>x.forecasts&&x.preKickoffSnapshotHash&&x.outcomeSnapshotHash).map(x=>[x.fixtureId,x])).values()].sort((a,b)=>Date.parse(a.kickoffUtc)-Date.parse(b.kickoffUtc));
 let frozenManifestCreated=false;
 try{await readFile(FROZEN,'utf8');}catch{
  if(eligible.length>=200){
   const manifest={schema:'forecast-shadow-holdout-frozen/v1',status:'FROZEN_NOT_SCORED',frozenAt:new Date().toISOString(),preregistration:'artifacts/forecast-shadow-holdout-preregistration.json',explorationMaxDate:'2026-12-07',minimumSettledFixtures:200,eligibleSettledFixtures:eligible.length,fixtures:eligible.map(x=>({fixtureId:x.fixtureId,league:x.league,matchDate:x.matchDate,kickoffUtc:x.kickoffUtc,homeTeam:x.homeTeam,awayTeam:x.awayTeam,preKickoffSnapshotHash:x.preKickoffSnapshotHash,outcomeSnapshotHash:x.outcomeSnapshotHash})),scoring:'FORBIDDEN until this manifest is committed; no holdout evaluation is run by the capture/settlement workflow.'};
   await writeFile(FROZEN,JSON.stringify(manifest,null,2));frozenManifestCreated=true;
  }
 }
 const report={settledAt:new Date().toISOString(),pendingRows:pending.length,previouslySettledRows:priorReady.length,newlySettledRows:ready.length-priorReady.length,settledRows:ready.length,eligibleShadowSettledRows:eligible.length,targetSettledFixtures:200,remainingToFreeze:Math.max(0,200-eligible.length),frozenManifestCreated,unsettledRows:unsettled.length,rejectedRows:rejected.length,oddsJoined,oddsSourceRows:odds.rows,oddsCsvSha256:odds.hash,unsettled,rejected};
 await writeFile('artifacts/forecast-audit-v1-settlement-log.json',JSON.stringify(report,null,2));
 console.log('[FORECAST_AUDIT_SETTLEMENT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error('[FORECAST_AUDIT_SETTLEMENT_ABORTED]',e instanceof Error?e.stack:e);process.exitCode=1;});
