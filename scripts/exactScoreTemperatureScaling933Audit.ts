// Trigger dedicated workflow after its registration.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';
import { holmAdjust, pairedBootstrapDifference } from '../src/shared/forecastEvaluation.ts';

type Fixture={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type Cell={home:number;away:number;p:number};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT='artifacts/exact-score-temperature-scaling-933-report.json';
const TRAIN=594,VALID=339,MIN_LOCAL=60,EPS=1e-12;
const TEMPERATURES=Array.from({length:201},(_,i)=>0.5+i*0.01);
function abort(s:string):never{throw new Error('[EXACT_SCORE_TEMPERATURE_ABORTED] '+s);}
function cells(r:Fixture):Cell[]{
 const mh=poissonTailSafeMaxGoals(r.lambdaHome),ma=poissonTailSafeMaxGoals(r.lambdaAway);
 const hp=Array.from({length:mh+1},(_,i)=>poissonPmf(i,r.lambdaHome));
 const ap=Array.from({length:ma+1},(_,i)=>poissonPmf(i,r.lambdaAway));
 const out:Cell[]=[];let mass=0;
 for(let h=0;h<=mh;h++)for(let a=0;a<=ma;a++){const p=hp[h]*ap[a];if(!Number.isFinite(p)||p<0)abort('Invalid baseline cell '+r.fixtureId);out.push({home:h,away:a,p});mass+=p;}
 if(!Number.isFinite(mass)||Math.abs(1-mass)>1e-8)abort('Baseline tail mass failure '+r.fixtureId+' '+mass);
 return out.map(c=>({...c,p:c.p/mass}));
}
function transformed(cs:Cell[],t:number):Cell[]{
 const weights=cs.map(c=>Math.pow(Math.max(EPS,c.p),1/t));const z=weights.reduce((a,b)=>a+b,0);
 if(!Number.isFinite(z)||z<=0)abort('Temperature normalization failure');
 return cs.map((c,i)=>({...c,p:weights[i]/z}));
}
function actualLogLoss(r:Fixture,t:number,base:Cell[]):number{
 const key=base.findIndex(c=>c.home===r.actualHomeGoals&&c.away===r.actualAwayGoals);
 if(key<0)return -Math.log(EPS);
 return -Math.log(Math.max(EPS,transformed(base,t)[key].p));
}
function fit(rows:Fixture[]){
 const cached=rows.map(r=>({r,cs:cells(r)}));let best={temperature:1,logLoss:Number.POSITIVE_INFINITY};
 for(const t of TEMPERATURES){let total=0;for(const x of cached)total+=actualLogLoss(x.r,t,x.cs);const mean=total/Math.max(1,cached.length);if(mean<best.logLoss)best={temperature:t,logLoss:mean};}
 return {...best,n:rows.length};
}
function score(r:Fixture,t:number,base:Cell[]){
 const cs=transformed(base,t),key=r.actualHomeGoals+'-'+r.actualAwayGoals;
 const actual=cs.find(c=>c.home+'-'+c.away===key);
 let brier=0;for(const c of cs){const y=c.home+'-'+c.away===key?1:0;brier+=(c.p-y)**2;}
 const top=[...cs].sort((a,b)=>b.p-a.p||a.home-b.home||a.away-b.away).slice(0,5).map(c=>c.home+'-'+c.away);
 return {logLoss:-Math.log(Math.max(EPS,actual?.p??0)),brier,top1:top[0]===key,top3:top.slice(0,3).includes(key),top5:top.includes(key)};
}
function summarize(rows:Fixture[],temperature:number){
 const base=rows.map(r=>cells(r)),b=rows.map((r,i)=>score(r,1,base[i])),c=rows.map((r,i)=>score(r,temperature,base[i]));
 const avg=(xs:number[])=>xs.reduce((a,x)=>a+x,0)/Math.max(1,xs.length);
 const bl=b.map(x=>x.logLoss),cl=c.map(x=>x.logLoss),bb=b.map(x=>x.brier),cb=c.map(x=>x.brier);
 return {n:rows.length,poisson:{logLoss:avg(bl),brier:avg(bb),top1:100*avg(b.map(x=>+x.top1)),top3:100*avg(b.map(x=>+x.top3)),top5:100*avg(b.map(x=>+x.top5))},
 candidate:{logLoss:avg(cl),brier:avg(cb),top1:100*avg(c.map(x=>+x.top1)),top3:100*avg(c.map(x=>+x.top3)),top5:100*avg(c.map(x=>+x.top5))},
 pairedLogLoss:pairedBootstrapDifference(bl,cl,{replicates:10000,seed:20261241}),
 pairedBrier:pairedBootstrapDifference(bb,cb,{replicates:10000,seed:20261242}),
 topDeltas:{top1:100*avg(c.map((x,i)=>+x.top1-(+b[i].top1))),top3:100*avg(c.map((x,i)=>+x.top3-(+b[i].top3))),top5:100*avg(c.map((x,i)=>+x.top5-(+b[i].top5))) }};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),rows=JSON.parse(raw) as Fixture[];
 const sha=createHash('sha256').update(raw).digest('hex');
 if(rows.length!==933||manifest.fixtureCount!==933||manifest.inputSha256!==sha)abort('Frozen snapshot/hash mismatch');
 const ids=new Set<string>();
 for(const r of rows){if(!r.fixtureId||ids.has(r.fixtureId))abort('Duplicate fixture ID');ids.add(r.fixtureId);
  if(r.sourceCohort!=='exploratory-933'||r.walkForwardAsOf!==true||r.matchDate>=manifest.holdoutStartDate||Date.parse(r.historyCutoffUtc)>=Date.parse(r.kickoffUtc))abort('Cohort/walk-forward/holdout guard failed');
  if(![r.lambdaHome,r.lambdaAway].every(x=>Number.isFinite(x)&&x>0)||![r.actualHomeGoals,r.actualAwayGoals].every(x=>Number.isInteger(x)&&x>=0))abort('Invalid fixture row');
 }
 const sorted=[...rows].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=sorted.slice(0,TRAIN),valid=sorted.slice(TRAIN);
 if(train.length!==TRAIN||valid.length!==VALID||train.at(-1)!.matchDate>=valid[0].matchDate)abort('Chronological 594/339 split changed');
 const byLeague=new Map<string,Fixture[]>();for(const r of train)byLeague.set(r.league,[...(byLeague.get(r.league)??[]),r]);
 const pooled=fit(train),fits:Record<string,unknown>={},temps=new Map<string,number>();
 for(const league of new Set(valid.map(r=>r.league))){const sample=byLeague.get(league)??[],local=sample.length>=MIN_LOCAL, f=local?fit(sample):pooled;temps.set(league,f.temperature);fits[league]={...f,fittedLocally:local};}
 const summarizeBy=(map:Map<string,number>)=>{
  const base=valid.map(r=>cells(r)),b=valid.map((r,i)=>score(r,1,base[i])),c=valid.map((r,i)=>score(r,map.get(r.league)??1,base[i]));
  const avg=(xs:number[])=>xs.reduce((a,x)=>a+x,0)/xs.length,bl=b.map(x=>x.logLoss),cl=c.map(x=>x.logLoss),bb=b.map(x=>x.brier),cb=c.map(x=>x.brier);
  return {n:valid.length,poisson:{logLoss:avg(bl),brier:avg(bb),top1:100*avg(b.map(x=>+x.top1)),top3:100*avg(b.map(x=>+x.top3)),top5:100*avg(b.map(x=>+x.top5))},
   candidate:{logLoss:avg(cl),brier:avg(cb),top1:100*avg(c.map(x=>+x.top1)),top3:100*avg(c.map(x=>+x.top3)),top5:100*avg(c.map(x=>+x.top5))},
   pairedLogLoss:pairedBootstrapDifference(bl,cl,{replicates:10000,seed:20261243}),pairedBrier:pairedBootstrapDifference(bb,cb,{replicates:10000,seed:20261244})};
 };
 const local=summarizeBy(temps),pooledMap=new Map(valid.map(r=>[r.league,pooled.temperature])),pool=summarizeBy(pooledMap);
 const leagues=[...new Set(valid.map(r=>r.league))].sort(),per:Record<string,unknown>={},lp:number[]=[],pp:number[]=[];
 for(const [i,l] of leagues.entries()){const subset=valid.filter(r=>r.league===l),t=temps.get(l)??1,pLocal=summarize(subset,t),pPool=summarize(subset,pooled.temperature);lp.push(pLocal.pairedLogLoss.pValue);pp.push(pPool.pairedLogLoss.pValue);per[l]={n:subset.length,fit:fits[l],local:pLocal,pooled:pPool};}
 const lh=holmAdjust(lp),ph=holmAdjust(pp);leagues.forEach((l,i)=>{(per[l] as any).local.holmAdjustedLogLossP=lh[i];(per[l] as any).pooled.holmAdjustedLogLossP=ph[i];});
 const oh=holmAdjust([local.pairedLogLoss.pValue,pool.pairedLogLoss.pValue]);
 const report={status:'EXACT_SCORE_TEMPERATURE_SCALING_FROZEN_933_COMPLETE',protocol:'Exact-score distribution temperature scaling; exponent 1/T applied to normalized independent Poisson score-cell probabilities; T fitted on training only by exact-score log loss; league-local only with >=60 training fixtures, otherwise pooled; untouched chronological validation; exact-score only.',
 input:{sha256:sha,fixtures:rows.length},split:{training:train.length,validation:valid.length,uniqueIds:ids.size,droppedRows:0,trainingDates:[train[0].matchDate,train.at(-1)!.matchDate],validationDates:[valid[0].matchDate,valid.at(-1)!.matchDate]},
 calibration:{pooledTrainingFit:pooled,leagueFits:fits,temperatureGrid:{min:.5,max:2.5,step:.01}},overall:{leagueSpecific:{...local,holmAdjustedLogLossP:oh[0]},pooled:{...pool,holmAdjustedLogLossP:oh[1]}},perLeague:per,
 conclusions:{localLogLossImproved:local.candidate.logLoss<local.poisson.logLoss,pooledLogLossImproved:pool.candidate.logLoss<pool.poisson.logLoss,localStatisticallySupported:oh[0]<.05&&local.pairedLogLoss.confidence95[0]>0,pooledStatisticallySupported:oh[1]<.05&&pool.pairedLogLoss.confidence95[0]>0,productionChanged:false,holdoutOpened:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2));console.log('[EXACT_SCORE_TEMPERATURE_933_FINAL]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
