import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';
import { holmAdjust, pairedBootstrapDifference } from '../src/shared/forecastEvaluation.ts';

type R={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type C={home:number;away:number;probability:number};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json', MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT='artifacts/exact-score-zero-inflated-poisson-933-report.json', EPS=1e-12;
const GRID=Array.from({length:101},(_,i)=>i*.005);
function abort(s:string):never{throw new Error('[ZIP_933_ABORTED] '+s);}
function logPois(y:number,mu:number){return -mu+y*Math.log(mu)-Array.from({length:y},(_,i)=>Math.log(i+1)).reduce((a,b)=>a+b,0);}
function zipPmf(y:number,mu:number,pi:number){
 if(y===0)return pi+(1-pi)*poissonPmf(0,mu/(1-pi));
 return (1-pi)*poissonPmf(y,mu/(1-pi));
}
function fit(rows:R[]){
 let best={pi:0,ll:Number.NEGATIVE_INFINITY};
 for(const pi of GRID){let ll=0;for(const r of rows){
  ll+=Math.log(Math.max(EPS,zipPmf(r.actualHomeGoals,r.lambdaHome,pi)));
  ll+=Math.log(Math.max(EPS,zipPmf(r.actualAwayGoals,r.lambdaAway,pi)));
 }if(ll>best.ll)best={pi,ll};}
 return {pi:best.pi,n:rows.length,logLikelihood:best.ll};
}
function dist(r:R,pi:number):C[]{
 const mh=Math.max(poissonTailSafeMaxGoals(r.lambdaHome),poissonTailSafeMaxGoals(r.lambdaHome/(1-pi)));
 const ma=Math.max(poissonTailSafeMaxGoals(r.lambdaAway),poissonTailSafeMaxGoals(r.lambdaAway/(1-pi)));
 const cells:C[]=[];let mass=0;
 for(let h=0;h<=mh;h++)for(let a=0;a<=ma;a++){
  const p=zipPmf(h,r.lambdaHome,pi)*zipPmf(a,r.lambdaAway,pi);
  if(!Number.isFinite(p)||p<0)abort('Invalid probability '+r.fixtureId);
  cells.push({home:h,away:a,probability:p});mass+=p;
 }
 if(Math.abs(1-mass)>1e-8)abort('Tail mass failure '+r.fixtureId+' '+mass);
 for(const c of cells)c.probability/=mass;return cells;
}
function score(r:R,pi:number){
 const cells=dist(r,pi),key=r.actualHomeGoals+'-'+r.actualAwayGoals;
 const actual=cells.find(c=>c.home+'-'+c.away===key);
 let brier=0;for(const c of cells){const y=c.home+'-'+c.away===key?1:0;brier+=(c.probability-y)**2;}
 const top=[...cells].sort((a,b)=>b.probability-a.probability||a.home-b.home||a.away-b.away).slice(0,5).map(c=>c.home+'-'+c.away);
 return {logLoss:-Math.log(Math.max(EPS,actual?.probability??0)),brier,top1:top[0]===key,top3:top.slice(0,3).includes(key),top5:top.includes(key)};
}
function summarize(rows:R[],pis:Map<string,number>){
 const base=rows.map(r=>score(r,0)),cand=rows.map(r=>score(r,pis.get(r.league)??0));
 const avg=(x:number[])=>x.reduce((a,b)=>a+b,0)/Math.max(1,x.length);
 const bl=base.map(x=>x.logLoss),cl=cand.map(x=>x.logLoss),bb=base.map(x=>x.brier),cb=cand.map(x=>x.brier);
 return {n:rows.length,poisson:{logLoss:avg(bl),brier:avg(bb),top1:100*avg(base.map(x=>+x.top1)),top3:100*avg(base.map(x=>+x.top3)),top5:100*avg(base.map(x=>+x.top5))},
 candidate:{logLoss:avg(cl),brier:avg(cb),top1:100*avg(cand.map(x=>+x.top1)),top3:100*avg(cand.map(x=>+x.top3)),top5:100*avg(cand.map(x=>+x.top5))},
 pairedLogLoss:pairedBootstrapDifference(bl,cl,{replicates:10000,seed:20261231}),
 pairedBrier:pairedBootstrapDifference(bb,cb,{replicates:10000,seed:20261232}),
 topDeltas:{top1:100*avg(cand.map((x,i)=>+x.top1-(+base[i].top1))),top3:100*avg(cand.map((x,i)=>+x.top3-(+base[i].top3))),top5:100*avg(cand.map((x,i)=>+x.top5-(+base[i].top5)))},
 raw:{bl,cl}};
}
function clean(x:ReturnType<typeof summarize>){const{raw,...rest}=x;return rest;}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),rows=JSON.parse(raw) as R[];
 const sha=createHash('sha256').update(raw).digest('hex');
 if(rows.length!==933||manifest.fixtureCount!==933||manifest.inputSha256!==sha)abort('Frozen snapshot/hash mismatch');
 const ids=new Set<string>();
 for(const r of rows){if(!r.fixtureId||ids.has(r.fixtureId))abort('Duplicate fixture');ids.add(r.fixtureId);
  if(r.sourceCohort!=='exploratory-933'||r.walkForwardAsOf!==true||r.matchDate>=manifest.holdoutStartDate||Date.parse(r.historyCutoffUtc)>=Date.parse(r.kickoffUtc))abort('Cohort/walk-forward/holdout guard failed');
  if(![r.lambdaHome,r.lambdaAway].every(x=>Number.isFinite(x)&&x>0)||![r.actualHomeGoals,r.actualAwayGoals].every(x=>Number.isInteger(x)&&x>=0))abort('Invalid row');
 }
 const sorted=[...rows].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=sorted.slice(0,594),valid=sorted.slice(594);if(train.length!==594||valid.length!==339||train.at(-1)!.matchDate>=valid[0].matchDate)abort('Split changed');
 const by=new Map<string,R[]>();for(const r of train)by.set(r.league,[...(by.get(r.league)??[]),r]);
 const pooled=fit(train),fits:Record<string,unknown>={},pis=new Map<string,number>();
 for(const l of new Set(valid.map(r=>r.league))){const sample=by.get(l)??[],f=sample.length>=60?fit(sample):pooled;pis.set(l,f.pi);fits[l]={...f,fittedLocally:sample.length>=60};}
 const overall=summarize(valid,pis),pooledOverall=summarize(valid,new Map(valid.map(r=>[r.league,pooled.pi])));
 const leagues=[...new Set(valid.map(r=>r.league))].sort(),p1:number[]=[],p2:number[]=[],per:Record<string,unknown>={};
 for(const l of leagues){const subset=valid.filter(r=>r.league===l),local=summarize(subset,new Map([[l,pis.get(l)??0]])),pool=summarize(subset,new Map([[l,pooled.pi]]));p1.push(local.pairedLogLoss.pValue);p2.push(pool.pairedLogLoss.pValue);per[l]={n:subset.length,fit:fits[l],local:clean(local),pooled:clean(pool)};}
 const h1=holmAdjust(p1),h2=holmAdjust(p2);leagues.forEach((l,i)=>{(per[l] as any).local.holmAdjustedP=h1[i];(per[l] as any).pooled.holmAdjustedP=h2[i];});
 const oh=holmAdjust([overall.pairedLogLoss.pValue,pooledOverall.pairedLogLoss.pValue]);
 const report={status:'ZERO_INFLATED_POISSON_EXACT_SCORE_FROZEN_933_COMPLETE',protocol:'Independent zero-inflated Poisson goal marginals; mean lambdas preserved by scaling active Poisson component mu/(1-pi); pi fitted on 594 training rows only; final 339 chronological validation rows untouched; exact-score only.',
 input:{sha256:sha,fixtures:rows.length},split:{training:train.length,validation:valid.length,uniqueIds:ids.size,droppedRows:0,trainingDates:[train[0].matchDate,train.at(-1)!.matchDate],validationDates:[valid[0].matchDate,valid.at(-1)!.matchDate]},
 calibration:{pooledTrainingFit:pooled,leagueFits:fits,piGrid:{min:0,max:.5,step:.005}},overall:{leagueSpecific:{...clean(overall),holmAdjustedLogLossP:oh[0]},pooled:{...clean(pooledOverall),holmAdjustedLogLossP:oh[1]}},perLeague:per,
 conclusions:{localLogLossImproved:overall.candidate.logLoss<overall.poisson.logLoss,pooledLogLossImproved:pooledOverall.candidate.logLoss<pooledOverall.poisson.logLoss,localStatisticallySupported:oh[0]<.05&&overall.pairedLogLoss.confidence95[0]>0,pooledStatisticallySupported:oh[1]<.05&&pooledOverall.pairedLogLoss.confidence95[0]>0,productionChanged:false,holdoutOpened:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2));console.log('[ZIP_EXACT_SCORE_933_FINAL]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
