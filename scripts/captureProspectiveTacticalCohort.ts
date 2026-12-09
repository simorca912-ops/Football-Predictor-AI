import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { getDailyMatchesByDate, analyzeMatchPrediction } from '../server/footballData.ts';

type Json = Record<string, any>;
const ROOT = process.env.TACTICAL_DATA_ROOT || 'artifacts';
const MODEL_PATH = ROOT + '/tactical-b-frozen-model.json';
const OUTPUT = ROOT + '/prospective-tactical-predictions.json';
const MIN_CUTOFF_MS = 6 * 60 * 60 * 1000;
const DAYS_AHEAD = 30;
const MAX_FIXTURES = 600;
const ANALYSIS_CONCURRENCY = 2;
const SUMMARY_CONCURRENCY = 5;

function abort(message:string):never{throw new Error('[PROSPECTIVE_CAPTURE_ABORT] '+message);}
async function readJson(path:string):Promise<any>{return JSON.parse(await readFile(path,'utf8'));}
async function mapLimit<T,R>(items:T[],limit:number,fn:(item:T,index:number)=>Promise<R>,onItemComplete?:(item:R,index:number,completed:R[])=>Promise<void>):Promise<R[]>{
  const out=new Array<R>(items.length);let next=0;
  await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while(true){const i=next++;if(i>=items.length)return;console.log(`[capture] started ${i+1}/${items.length}`);out[i]=await fn(items[i],i);if(onItemComplete)await onItemComplete(out[i],i,out.filter((v):v is R=>v!==undefined));}
  }));
  return out;
}
function num(value:unknown):number|null{
  if(value===null||value===undefined||value==='')return null;
  const n=Number(String(value).replace('%','').replace(',','.'));
  return Number.isFinite(n)?n:null;
}
function statValue(stats:any[],name:string):number|null{
  const raw=num(stats?.find((x:any)=>x.name===name)?.displayValue);
  if(raw===null)return null;
  return name==='passPct'&&raw<=1.2?raw*100:raw;
}
function avg(values:Array<number|null>):number|null{
  const xs=values.filter((v):v is number=>v!==null&&Number.isFinite(v));
  return xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
}
async function fetchSummary(eventId:string,leagueSlug:string){
  const urls=[
    'https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event='+encodeURIComponent(eventId),
    'https://site.api.espn.com/apis/site/v2/sports/soccer/'+encodeURIComponent(leagueSlug)+'/summary?event='+encodeURIComponent(eventId),
  ];
  for(const url of urls){
    try{
      const response=await fetch(url,{headers:{Accept:'application/json','User-Agent':'SimouProspectiveTactical/1.0'},signal:AbortSignal.timeout(18000)});
      if(!response.ok)continue;
      const data=await response.json() as Json;
      const competition=data.header?.competitions?.[0];
      const returnedId=String(data.header?.id||competition?.id||'');
      if(returnedId!==eventId||competition?.status?.type?.completed!==true)continue;
      return {data,url};
    }catch{}
  }
  return null;
}
async function profile(teamId:string,records:any[],leagueSlug:string,predictedAtMs:number){
  const eligible=records.filter(r=>{
    const t=Date.parse(r.date);
    return Number.isFinite(t)&&t<=predictedAtMs-MIN_CUTOFF_MS;
  }).slice(-5);
  const summaries=await mapLimit(eligible,SUMMARY_CONCURRENCY,async r=>{
    const fetched=await fetchSummary(String(r.id),leagueSlug);
    if(!fetched)return null;
    const comp=fetched.data.header?.competitions?.[0];
    const eventDate=Date.parse(comp?.date||'');
    const sourceTeam=(comp?.competitors||[]).find((x:any)=>String(x.id)===teamId);
    const own=fetched.data.boxscore?.teams?.find((x:any)=>String(x.team?.id)===teamId);
    const opponent=fetched.data.boxscore?.teams?.find((x:any)=>String(x.team?.id)!==teamId);
    if(!Number.isFinite(eventDate)||eventDate>predictedAtMs-MIN_CUTOFF_MS||!sourceTeam||!own||!opponent)return null;
    const os=own.statistics||[],xs=opponent.statistics||[];
    return [
      statValue(os,'possessionPct'),statValue(os,'totalShots'),statValue(os,'shotsOnTarget'),
      statValue(os,'passPct'),statValue(os,'wonCorners'),statValue(xs,'possessionPct'),
      statValue(xs,'totalShots'),statValue(xs,'shotsOnTarget'),statValue(os,'effectiveTackles'),
      statValue(os,'interceptions'),statValue(os,'effectiveClearance'),
    ];
  });
  const valid=summaries.filter((x):x is number[]=>Array.isArray(x));
  return {features:Array.from({length:11},(_,i)=>avg(valid.map(row=>row[i]))),usableGames:valid.length,eligibleGames:eligible.length};
}
function residual(model:any,features:Array<number|null>){
  let value=model.coefficients[0];
  for(let i=0;i<model.featureNames.length;i++){
    const raw=features[i]===null?model.means[i]:features[i] as number;
    value+=((raw-model.means[i])/model.scales[i])*model.coefficients[i+1];
  }
  return Math.max(-model.maxLogResidual,Math.min(model.maxLogResidual,value))*model.gamma;
}
function poissonPmf(lambda:number,max=10){
  const out:number[]=[Math.exp(-lambda)];
  for(let i=1;i<=max;i++)out.push(out[i-1]*lambda/i);
  return out;
}
function markets(lambdaHome:number,lambdaAway:number){
  const h=poissonPmf(lambdaHome),a=poissonPmf(lambdaAway);
  const grid:Array<{homeGoals:number;awayGoals:number;probability:number}>=[];
  let total=0;
  for(let hg=0;hg<h.length;hg++)for(let ag=0;ag<a.length;ag++){
    const p=h[hg]*a[ag];total+=p;grid.push({homeGoals:hg,awayGoals:ag,probability:p});
  }
  for(const row of grid)row.probability/=total;
  let home=0,draw=0,away=0,over25=0,btts=0;
  for(const row of grid){
    if(row.homeGoals>row.awayGoals)home+=row.probability;
    else if(row.homeGoals===row.awayGoals)draw+=row.probability;
    else away+=row.probability;
    if(row.homeGoals+row.awayGoals>=3)over25+=row.probability;
    if(row.homeGoals>0&&row.awayGoals>0)btts+=row.probability;
  }
  const top5=[...grid].sort((x,y)=>y.probability-x.probability).slice(0,5).map(x=>({...x,probabilityPct:Number((x.probability*100).toFixed(4))}));
  return {homeWinPct:home*100,drawPct:draw*100,awayWinPct:away*100,over25Pct:over25*100,bttsYesPct:btts*100,top5};
}
function dateKey(offset:number){
  const now=new Date();
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Casablanca',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const y=Number(parts.find(x=>x.type==='year')!.value),m=Number(parts.find(x=>x.type==='month')!.value),d=Number(parts.find(x=>x.type==='day')!.value);
  const date=new Date(Date.UTC(y,m-1,d+offset));
  return date.toISOString().slice(0,10);
}
async function main(){
  const model=await readJson(MODEL_PATH);
  if(model.modelSha256!=='16262c8d68937a2468b018ba9de1420f45f03ed7c1c2b3a463db297ef1929e57')abort('frozen model hash mismatch');
  const now=Date.now(),byId=new Map<string,Json>();
  for(let day=0;day<DAYS_AHEAD;day++){
    const daily=await getDailyMatchesByDate(dateKey(day));
    for(const match of daily.matches||[]){
      const kickoff=Date.parse(match.date);
      if(match.statusState!=='pre'||!Number.isFinite(kickoff)||kickoff-now<MIN_CUTOFF_MS)continue;
      if(!match.verifiedTeamsData||!match.eventId||!match.competitionSlug)continue;
      byId.set(String(match.eventId),match);
    }
  }
  const fixtures=[...byId.values()].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)).slice(0,MAX_FIXTURES);
  let checkpointQueue=Promise.resolve();
  const writeCheckpoint=async(completed:any[])=>{
    await mkdir(ROOT,{recursive:true});
    const eligibleNow=completed.filter((r:any)=>r?.eligible);
    const excludedNow=completed.filter((r:any)=>!r?.eligible);
    const excludedReasons=Object.fromEntries([...new Set(excludedNow.map((r:any)=>r.reason||'Unknown'))].map(reason=>[reason,excludedNow.filter((r:any)=> (r.reason||'Unknown')===reason).length]));
    const snapshot={schemaVersion:1,cohortName:'prospective-tactical-B-vs-production-Poisson-A',researchOnly:true,productionChanged:false,partial:true,createdAt:new Date().toISOString(),modelSha256:model.modelSha256,minimumKickoffBufferHours:6,discovery:{daysAhead:DAYS_AHEAD,uniqueScheduledFixtures:fixtures.length,maximumPerRun:MAX_FIXTURES},progress:{completed:completed.length,total:fixtures.length},coverage:{attempted:completed.length,eligible:eligibleNow.length,excluded:excludedNow.length,excludedReasons},records:completed,warning:'PARTIAL CHECKPOINT. Do not score until the run completes and final validation passes. Append-only run artifact; preserve earliest valid forecast per eventId.'};
    const temp=OUTPUT+'.tmp';
    await writeFile(temp,JSON.stringify(snapshot,null,2)+'\n');
    await rename(temp,OUTPUT);
  };
  const records=await mapLimit(fixtures,ANALYSIS_CONCURRENCY,async match=>{
    const predictionAt=new Date().toISOString();
    const predictionMs=Date.parse(predictionAt);
    try{
      const result=await analyzeMatchPrediction(match.competitionSlug,match.homeTeamId,match.awayTeamId,{
        skipBacktestSave:true,skipAiAnalysis:true,knownUpcomingMatchId:String(match.eventId),
        knownUpcomingMatchDate:match.date,allowFixtureDiscovery:false,
      });
      const generatedAt=result.generatedAt||predictionAt;
      const cutoffMs=Date.parse(generatedAt);
      const kickoffMs=Date.parse(match.date);
      if(!Number.isFinite(kickoffMs)||kickoffMs-cutoffMs<MIN_CUTOFF_MS)return {eventId:match.eventId,eligible:false,reason:'Prediction completed less than six hours before kickoff'};
      const baseline=result.recalculation?.baselinePoisson;
      const lambdaHome=num(baseline?.lambdaHome),lambdaAway=num(baseline?.lambdaAway);
      if(lambdaHome===null||lambdaAway===null||lambdaHome<=0||lambdaAway<=0)return {eventId:match.eventId,eligible:false,reason:'Missing valid baseline Poisson lambdas'};
      const [hp,ap]=await Promise.all([
        profile(String(result.home.team.id),result.home.last5Matches||[],match.competitionSlug,cutoffMs),
        profile(String(result.away.team.id),result.away.last5Matches||[],match.competitionSlug,cutoffMs),
      ]);
      if(hp.usableGames<3||ap.usableGames<3)return {eventId:match.eventId,eligible:false,reason:'Fewer than three verified tactical prior matches for one or both teams',homePrior:hp.usableGames,awayPrior:ap.usableGames};
      const homeFeatures=[...hp.features.slice(0,5),...ap.features.slice(5)];
      const awayFeatures=[...ap.features.slice(0,5),...hp.features.slice(5)];
      const homeObservedFeatures=homeFeatures.filter((value):value is number=>value!==null&&Number.isFinite(value)).length;
      const awayObservedFeatures=awayFeatures.filter((value):value is number=>value!==null&&Number.isFinite(value)).length;
      const MIN_OBSERVED_FEATURES_PER_TEAM=8;
      if(homeObservedFeatures<MIN_OBSERVED_FEATURES_PER_TEAM||awayObservedFeatures<MIN_OBSERVED_FEATURES_PER_TEAM){
        return {eventId:String(match.eventId),eligible:false,reason:'Tactical feature coverage below 8/11 for one or both teams',homePrior:hp.usableGames,awayPrior:ap.usableGames,homeObservedFeatures,awayObservedFeatures};
      }
      const bHome=lambdaHome*Math.exp(residual(model.home,homeFeatures));
      const bAway=lambdaAway*Math.exp(residual(model.away,awayFeatures));
      return {
        eligible:true,eventId:String(match.eventId),leagueSlug:match.competitionSlug,
        leagueName:match.competitionNameEn,matchDate:match.date,predictedAt:generatedAt,
        informationCutoff:new Date(cutoffMs).toISOString(),homeTeamId:String(match.homeTeamId),
        homeTeam:match.homeTeamNameEn,awayTeamId:String(match.awayTeamId),awayTeam:match.awayTeamNameEn,
        source:'ESPN scoreboard + production analysis + completed prior-match ESPN summaries',
        model:{name:model.modelName,sha256:model.modelSha256,featureSchemaVersion:model.schemaVersion},
        priorHistory:{home:hp.usableGames,away:ap.usableGames,minimumBufferHours:6},
        featureCoverage:{homeObserved:homeObservedFeatures,awayObserved:awayObservedFeatures,requiredPerTeam:8,totalPerTeam:11},
        features:{home:homeFeatures,away:awayFeatures},
        A:{lambdaHome,lambdaAway,homeWinPct:baseline.homeWinProb,drawPct:baseline.drawProb,awayWinPct:baseline.awayWinProb,over25Pct:baseline.over25Prob,bttsYesPct:baseline.bttsYesProb,top5:baseline.topCorrectScores},
        B:{lambdaHome:bHome,lambdaAway:bAway,...markets(bHome,bAway)},
      };
    }catch(error){return {eventId:String(match.eventId),eligible:false,reason:error instanceof Error?error.message:String(error)};}
  },async (_record,_index,completed)=>{
    if(completed.length!==1&&completed.length%10!==0&&completed.length!==fixtures.length)return;
    checkpointQueue=checkpointQueue.then(()=>writeCheckpoint(completed));
    await checkpointQueue;
    console.log(`[capture] checkpoint saved ${completed.length}/${fixtures.length}`);
  });
  const eligible=records.filter((r:any)=>r.eligible);
  const seen=new Set<string>();
  const validation={uniqueEventIds:true,minimumSixHourCutoff:true,validProbabilities:true,validTopFive:true,priorHistoryCoverage:true};
  for(const row of eligible){
    const id=String(row.eventId);
    if(seen.has(id))validation.uniqueEventIds=false;
    seen.add(id);
    if(Date.parse(row.matchDate)-Date.parse(row.predictedAt)<MIN_CUTOFF_MS)validation.minimumSixHourCutoff=false;
    const a=row.A,b=row.B;
    const aSum=a.homeWinPct+a.drawPct+a.awayWinPct;
    const bSum=b.homeWinPct+b.drawPct+b.awayWinPct;
    if(Math.abs(aSum-100)>0.25||Math.abs(bSum-100)>1e-8||
      ![a.over25Pct,a.bttsYesPct,b.over25Pct,b.bttsYesPct].every((p:number)=>Number.isFinite(p)&&p>=0&&p<=100)||
      ![a.lambdaHome,a.lambdaAway,b.lambdaHome,b.lambdaAway].every((v:number)=>Number.isFinite(v)&&v>0))validation.validProbabilities=false;
    if(!Array.isArray(a.top5)||a.top5.length!==5||!Array.isArray(b.top5)||b.top5.length!==5)validation.validTopFive=false;
    if(row.priorHistory.home<3||row.priorHistory.away<3)validation.priorHistoryCoverage=false;
  }
  if(Object.values(validation).some(value=>!value))abort('prospective prediction validation failed: '+JSON.stringify(validation));
  const excluded=records.filter((r:any)=>!r.eligible);
  const excludedReasons=Object.fromEntries([...new Set(excluded.map((r:any)=>r.reason||'Unknown'))].map(reason=>[reason,excluded.filter((r:any)=>(r.reason||'Unknown')===reason).length]));
  const output={
    schemaVersion:1,cohortName:'prospective-tactical-B-vs-production-Poisson-A',
    researchOnly:true,productionChanged:false,partial:false,createdAt:new Date().toISOString(),
    modelSha256:model.modelSha256,minimumKickoffBufferHours:6,
    discovery:{daysAhead:DAYS_AHEAD,uniqueScheduledFixtures:fixtures.length,maximumPerRun:MAX_FIXTURES},
    coverage:{attempted:records.length,eligible:eligible.length,excluded:excluded.length,excludedReasons},
    validation,
    records,
    warning:'Append-only run artifact. Merge multiple run artifacts by eventId only after preserving the earliest valid pre-kickoff prediction. Do not overwrite predictions or refit B during the prospective cohort.',
  };
  await mkdir(ROOT,{recursive:true});
  await writeFile(OUTPUT,JSON.stringify(output,null,2)+'\n');
  console.log(JSON.stringify({output:OUTPUT,modelSha256:model.modelSha256,discovery:output.discovery,coverage:output.coverage,eligibleEventIds:eligible.map((r:any)=>r.eventId)},null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
