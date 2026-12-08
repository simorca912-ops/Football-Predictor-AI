import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { analyzeMatchPrediction } from '../server/footballData.ts';
import { loadShadowForecastFactory } from '../src/shared/shadowForecast.ts';

const PREREGISTERED_AT_UTC='2026-12-07T22:55:41Z';
const LEAGUES=[
 {slug:'eng.1',tips:'Premier League'},
 {slug:'esp.1',tips:'La Liga'},
 {slug:'ita.1',tips:'Serie A'},
 {slug:'ger.1',tips:'Bundesliga'},
 {slug:'fra.1',tips:'Ligue 1'},
 {slug:'uefa.champions',tips:'UEFA Champions League'},
 {slug:'ksa.1',tips:'Saudi Pro League'},
 {slug:'ned.1',tips:'Eredivisie'},
 {slug:'por.1',tips:'Primeira Liga'},
 {slug:'tur.1',tips:'Süper Lig'},
];
const OUT='artifacts/forecast-audit-v1-pending.json';
const MAX_FIXTURES=60, WINDOW_DAYS=180;
const norm=(s:string)=>String(s??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
const ymd=(d:Date)=>d.toISOString().slice(0,10).replace(/-/g,'');
const sha=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function json(url:string){const r=await fetch(url,{headers:{accept:'application/json'}});if(!r.ok)throw new Error('HTTP '+r.status+' for '+url);return r.json();}
async function loadTipsAudit(){
 try{
  const data=await json('https://raw.githubusercontent.com/tipsaudit/track-record-public/main/data/latest.json');
  const rows=Array.isArray(data.predictions)?data.predictions:[];
  const map=new Map<string,any>();
  for(const row of rows){
   if(row.logged_before_kickoff!==1||row.teams_reversed_after_logging===1||row.void_reason)continue;
   const kickoff=Date.parse(row.kickoff_utc??'');const logged=Date.parse(row.logged_at_utc??'');const snapshotAt=Date.parse(data.generated_at??'');
   const filled=row.pin_filled_at_utc?Date.parse(row.pin_filled_at_utc):logged;
   if(!Number.isFinite(kickoff)||!Number.isFinite(logged)||!Number.isFinite(filled)||!Number.isFinite(snapshotAt)||snapshotAt>=kickoff||Math.max(logged,filled)>=kickoff)continue;
   const key=[row.league,row.kickoff_utc.slice(0,10),norm(row.home),norm(row.away)].join('|');
   map.set(key,{id:row.id,hash:row.hash,league:row.league,home:row.home,away:row.away,kickoffUtc:row.kickoff_utc,loggedAtUtc:row.logged_at_utc,pinFilledAtUtc:row.pin_filled_at_utc,oddsCapturedAt:new Date(Math.max(logged,filled)).toISOString(),snapshotGeneratedAt:data.generated_at,loggedBeforeKickoff:true,teamsReversedAfterLogging:false,voidReason:null});
  }
  return map;
 }catch(e){console.warn('[TIPS_AUDIT_UNAVAILABLE]',e instanceof Error?e.message:String(e));return new Map<string,any>();}
}
async function main(){
 const now=new Date();if(now.getTime()<Date.parse(PREREGISTERED_AT_UTC))throw new Error('Capture cannot start before preregistration.');
 const end=new Date(now.getTime()+WINDOW_DAYS*86400000);
 const tips=await loadTipsAudit();
 const buildShadowForecasts=await loadShadowForecastFactory();
 let existing:any[]=[];try{existing=JSON.parse(await readFile(OUT,'utf8'));}catch{}
 // Recapture a provisional legacy row only while its kickoff is still in the future.
 const seen=new Set(existing.filter(x=>(x.forecasts?.Poisson?.exactScoreTop5&&Object.prototype.hasOwnProperty.call(x,'poissonLearning'))||Date.parse(x.kickoffUtc)<=now.getTime()).map(x=>x.fixtureId));
 const candidates:any[]=[];
 for(const league of LEAGUES){
  for(let day=0;day<=WINDOW_DAYS;day++){
   const date=new Date(now.getTime()+day*86400000);
   const url='https://site.api.espn.com/apis/site/v2/sports/soccer/'+league.slug+'/scoreboard?dates='+ymd(date)+'&limit=100';
   try{
    const data:any=await json(url);
    for(const ev of data.events??[]){
     const kickoff=Date.parse(ev.date??'');if(!Number.isFinite(kickoff)||kickoff<=now.getTime()||kickoff>end.getTime())continue;
     const comp=ev.competitions?.[0];if(comp?.status?.type?.completed)continue;
     const home=comp?.competitors?.find((x:any)=>x.homeAway==='home');
     const away=comp?.competitors?.find((x:any)=>x.homeAway==='away');
     if(!home?.id||!away?.id)continue;
     const fixtureId=league.slug+':'+String(ev.id);
     if(seen.has(fixtureId)||candidates.some(x=>x.fixtureId===fixtureId))continue;
     candidates.push({league,ev,comp,home,away,kickoff,fixtureId});
    }
   }catch(e){console.warn('[SCOREBOARD_UNAVAILABLE]',league.slug,ymd(date),e instanceof Error?e.message:String(e));}
  }
 }
 candidates.sort((a,b)=>a.kickoff-b.kickoff);
 const captured:any[]=[],failures:any[]=[];
 for(const item of candidates.slice(0,MAX_FIXTURES)){
  try{
   const prediction=await analyzeMatchPrediction(item.league.slug,String(item.home.id),String(item.away.id),{
    skipBacktestSave:true,skipAiAnalysis:true,knownUpcomingMatchId:String(item.ev.id),knownUpcomingMatchDate:item.ev.date,
   });
   const capturedAt=prediction.generatedAt;
   const kickoffUtc=item.ev.date;
   if(!Number.isFinite(Date.parse(capturedAt))||Date.parse(capturedAt)<Date.parse(PREREGISTERED_AT_UTC)||Date.parse(capturedAt)>=Date.parse(kickoffUtc))throw new Error('Prediction timestamp failed the pre-kickoff gate');
   const lambdaHome=prediction.poisson.lambdaHome,lambdaAway=prediction.poisson.lambdaAway;
   if(!Number.isFinite(lambdaHome)||lambdaHome<=0||!Number.isFinite(lambdaAway)||lambdaAway<=0)throw new Error('Poisson lambdas missing');
   const appPoisson=prediction.poisson;
   const forecasts=buildShadowForecasts(lambdaHome,lambdaAway,{
    homeWinProb:appPoisson.homeWinProb/100,drawProb:appPoisson.drawProb/100,awayWinProb:appPoisson.awayWinProb/100,
    over25Prob:appPoisson.over25Prob/100,bttsYesProb:appPoisson.bttsYesProb/100,
    topCorrectScores:appPoisson.topCorrectScores.map((score:any)=>({...score,probability:score.probability/100}))
   });
   const tipsKey=[item.league.tips,kickoffUtc.slice(0,10),norm(item.home.team?.displayName??item.home.team?.name??''),norm(item.away.team?.displayName??item.away.team?.name??'')].join('|');
   const tipsRecord=tips.get(tipsKey)??null;
   const row:any={
    fixtureId:item.fixtureId,matchDate:kickoffUtc.slice(0,10),kickoffUtc,league:item.league.slug,
    homeTeamId:String(item.home.id),awayTeamId:String(item.away.id),
    homeTeam:item.home.team?.displayName??item.home.team?.name??String(item.home.id),
    awayTeam:item.away.team?.displayName??item.away.team?.name??String(item.away.id),
    lambdaHome,lambdaAway,predictionCapturedAt:capturedAt,sourceCohort:'prospective-v1',
    preKickoffSnapshotHash:sha({fixtureId:item.fixtureId,kickoffUtc,capturedAt,lambdaHome,lambdaAway,forecasts,poissonLearning:prediction.poissonLearning??null,sources:prediction.sourcesUsed,sourceRecords:prediction.sourceRecords??[]}),
    forecasts,
    poissonLearning:prediction.poissonLearning??null,
    tipsAuditRecord:tipsRecord,
    sourceRecords:prediction.sourceRecords??[],sourcesUsed:prediction.sourcesUsed??[],
   };
   captured.push(row);seen.add(item.fixtureId);
  }catch(e){failures.push({fixtureId:item.fixtureId,error:e instanceof Error?e.message:String(e)});}
 }
 const mergedById=new Map<string,any>(existing.map(row=>[row.fixtureId,row]));
 for(const row of captured)mergedById.set(row.fixtureId,row);
 const merged=[...mergedById.values()].sort((a,b)=>Date.parse(a.kickoffUtc)-Date.parse(b.kickoffUtc));
 await mkdir('artifacts',{recursive:true});await writeFile(OUT,JSON.stringify(merged,null,2));
 const report={capturedAt:now.toISOString(),windowEnd:end.toISOString(),discovered:candidates.length,attempted:Math.min(candidates.length,MAX_FIXTURES),captured:captured.length,existing:existing.length,totalPending:merged.length,withShadowForecasts:merged.filter(x=>x.forecasts&&['Poisson','NBMarketTemperature','Isotonic','MarketBlendTuned'].every(name=>x.forecasts[name])).length,withTipsAuditRecord:merged.filter(x=>x.tipsAuditRecord).length,failures};
 await writeFile('artifacts/forecast-audit-v1-capture-log.json',JSON.stringify(report,null,2));
 console.log('[FORECAST_AUDIT_CAPTURE]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error('[FORECAST_AUDIT_CAPTURE_ABORTED]',e instanceof Error?e.stack:e);process.exitCode=1;});
