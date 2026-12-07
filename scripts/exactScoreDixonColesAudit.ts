import { mkdir, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { runHistoricalWalkForwardBacktest, invalidateFootballDataCache } from '../server/footballData.ts';
import { estimateDixonColesRho, dixonColesTau, type DixonColesTrainingSample } from '../src/shared/dixonColes.ts';
import { poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';

type Rec = any;
type Saved = { status:number; statusText:string; headers:[string,string][]; body:string };
const saved = new Map<string,Saved>();
const nativeFetch = globalThis.fetch.bind(globalThis);
let frozen = false;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (!url.includes('site.api.espn.com/apis/site/v2/sports/soccer/')) return nativeFetch(input,init);
  const hit = saved.get(url);
  if (hit) return new Response(Buffer.from(hit.body,'base64'),{status:hit.status,statusText:hit.statusText,headers:hit.headers});
  if (frozen) throw new Error('Frozen snapshot miss: '+url);
  const res = await nativeFetch(input,init);
  const body = Buffer.from(await res.clone().arrayBuffer()).toString('base64');
  if (res.ok || (res.status !== 429 && res.status < 500)) saved.set(url,{status:res.status,statusText:res.statusText,headers:Array.from(res.headers.entries()),body});
  return new Response(Buffer.from(body,'base64'),{status:res.status,statusText:res.statusText,headers:res.headers});
};

const leagues = ['eng.1','esp.1','ita.1','ger.1','fra.1','uefa.champions','ksa.1','ned.1','por.1','tur.1'];
const captured: Rec[] = [];
for (const league of leagues) {
  invalidateFootballDataCache();
  const result = await runHistoricalWalkForwardBacktest(league,250,{persist:false});
  captured.push(...(result.previewRecords ?? []).filter((r:Rec) => r.actualResult && r.baselinePoisson && Number.isFinite(r.baselinePoisson.lambdaHome) && Number.isFinite(r.baselinePoisson.lambdaAway)));
  console.log('[CAPTURE]',league,result.evaluatedFixtures);
}
if (captured.length < 200) throw new Error('Insufficient captured historical records: '+captured.length);

frozen = true;
const replayed: Rec[] = [];
for (const league of leagues) {
  invalidateFootballDataCache();
  const result = await runHistoricalWalkForwardBacktest(league,250,{persist:false});
  replayed.push(...(result.previewRecords ?? []).filter((r:Rec) => r.actualResult && r.baselinePoisson && Number.isFinite(r.baselinePoisson.lambdaHome) && Number.isFinite(r.baselinePoisson.lambdaAway)));
  console.log('[FROZEN_REPLAY]',league,result.evaluatedFixtures);
}
const unique = new Map<string,Rec>();
for (const r of replayed) unique.set(r.leagueSlug+':'+r.eventId,r);
const all = [...unique.values()].sort((a,b) => Date.parse(a.matchDate)-Date.parse(b.matchDate));
const clamp = (x:number) => Math.max(1e-12,Math.min(1-1e-12,x));
type Dist = { grid:number[][]; top:Array<{h:number;a:number;p:number}> };
function poissonPmf(k:number,lambda:number):number {
  let f=1; for(let i=2;i<=k;i++) f*=i;
  return Math.exp(-lambda)*Math.pow(lambda,k)/f;
}
function distribution(r:Rec,rho:number):Dist {
  const lh=r.baselinePoisson.lambdaHome, la=r.baselinePoisson.lambdaAway;
  const max=Math.max(18,poissonTailSafeMaxGoals(lh),poissonTailSafeMaxGoals(la));
  const grid:number[][]=[];
  let total=0;
  for(let h=0;h<=max;h++) {
    grid[h]=[];
    for(let a=0;a<=max;a++) {
      const tau=rho===0?1:dixonColesTau(h,a,lh,la,rho);
      const p=poissonPmf(h,lh)*poissonPmf(a,la)*tau;
      if(!Number.isFinite(p)||p<0) throw new Error('Invalid score probability for '+r.eventId);
      grid[h][a]=p; total+=p;
    }
  }
  if(!(total>0)) throw new Error('Invalid score probability mass for '+r.eventId);
  const cells:Array<{h:number;a:number;p:number}>=[];
  for(let h=0;h<=max;h++) for(let a=0;a<=max;a++) {
    grid[h][a]/=total; cells.push({h,a,p:grid[h][a]});
  }
  cells.sort((x,y)=>y.p-x.p);
  return {grid,top:cells.slice(0,5)};
}
function metrics(rows:Rec[],rhoFor:(r:Rec)=>number) {
  let top1=0,top3=0,top5=0,logLoss=0,lowScoreLogLoss=0,lowScoreCount=0;
  const perMatch:number[]=[];
  for(const r of rows) {
    const p=distribution(r,rhoFor(r));
    const h=r.actualResult.homeGoals,a=r.actualResult.awayGoals;
    const scoreProb=p.grid[h]?.[a]??1e-12;
    const loss=-Math.log(clamp(scoreProb));
    logLoss+=loss; perMatch.push(loss);
    const actual=h+','+a, ranked=p.top.map(x=>x.h+','+x.a);
    if(ranked[0]===actual) top1++;
    if(ranked.slice(0,3).includes(actual)) top3++;
    if(ranked.slice(0,5).includes(actual)) top5++;
    if(h<=1&&a<=1){lowScoreCount++;lowScoreLogLoss+=loss;}
  }
  const n=rows.length||1;
  return {n,exactScoreLogLoss:Number((logLoss/n).toFixed(6)),exactTop1Pct:Number((100*top1/n).toFixed(2)),exactTop3Pct:Number((100*top3/n).toFixed(2)),exactTop5Pct:Number((100*top5/n).toFixed(2)),lowScoreSample:lowScoreCount,lowScoreExactLogLoss:lowScoreCount?Number((lowScoreLogLoss/lowScoreCount).toFixed(6)):null,perMatchLogLoss:perMatch};
}
const pooledTrainingSamples:DixonColesTrainingSample[]=[];
for(const league of leagues){
 const leagueRows=all.filter(r=>r.leagueSlug===league);
 const trainEnd=Math.floor(leagueRows.length*.6);
 for(const r of leagueRows.slice(0,trainEnd)) pooledTrainingSamples.push({lambdaHome:r.baselinePoisson.lambdaHome,lambdaAway:r.baselinePoisson.lambdaAway,homeGoals:r.actualResult.homeGoals,awayGoals:r.actualResult.awayGoals});
}
const pooledMeanH=pooledTrainingSamples.reduce((s,x)=>s+x.lambdaHome,0)/Math.max(1,pooledTrainingSamples.length);
const pooledMeanA=pooledTrainingSamples.reduce((s,x)=>s+x.lambdaAway,0)/Math.max(1,pooledTrainingSamples.length);
const globalEstimate=estimateDixonColesRho(pooledTrainingSamples,pooledMeanH,pooledMeanA);
console.log('[GLOBAL_POOLED_RHO]',globalEstimate?.rho??'not-calibrated','training',pooledTrainingSamples.length,'lowScore',pooledTrainingSamples.filter(x=>x.homeGoals<=1&&x.awayGoals<=1).length);
const output:any={
 generatedAt:new Date().toISOString(),
 method:'Paired frozen ESPN historical replay. Each league is sorted chronologically and split 60% train / 20% validation / 20% untouched test. All models use the same original baselinePoisson lambdas. Arm A is independent Poisson. Arm B estimates league-specific Dixon-Coles rho from that league training split only, subject to safeguards. Arm C estimates one globally pooled rho from the union of all leagues training splits only, then applies it to every league. Neither validation nor test labels are used to fit either rho. Failed local calibration falls back to rho=0; pooled calibration is reported independently. Metrics are pooled by test fixture count.',
 snapshot:{espnResponses:saved.size,uniqueFixtures:all.length},
 pooledCalibration:{available:Boolean(globalEstimate),rho:globalEstimate?.rho??null,trainingSampleSize:globalEstimate?.sampleSize??pooledTrainingSamples.length,lowScoreTrainingSampleSize:globalEstimate?.lowScoreSampleSize??pooledTrainingSamples.filter(x=>x.homeGoals<=1&&x.awayGoals<=1).length},
 leagueResults:[],models:[]
};
for(const league of leagues) {
 const rows=all.filter(r=>r.leagueSlug===league);
 if(rows.length<30) { output.leagueResults.push({league,excluded:true,reason:'Fewer than 30 replayable completed fixtures',fixtures:rows.length}); continue; }
 const trainEnd=Math.floor(rows.length*.6),validationEnd=Math.floor(rows.length*.8);
 const train=rows.slice(0,trainEnd),validation=rows.slice(trainEnd,validationEnd),test=rows.slice(validationEnd);
 const trainingSamples:DixonColesTrainingSample[]=train.map(r=>({lambdaHome:r.baselinePoisson.lambdaHome,lambdaAway:r.baselinePoisson.lambdaAway,homeGoals:r.actualResult.homeGoals,awayGoals:r.actualResult.awayGoals}));
 // Estimate using train only. Current lambdas are the training league means, never test data.
 const meanH=trainingSamples.reduce((s,x)=>s+x.lambdaHome,0)/Math.max(1,trainingSamples.length);
 const meanA=trainingSamples.reduce((s,x)=>s+x.lambdaAway,0)/Math.max(1,trainingSamples.length);
 const estimate=estimateDixonColesRho(trainingSamples,meanH,meanA);
 const base=metrics(test,()=>0);
 const dc=metrics(test,()=>estimate?.rho??0);
 const globalDc=metrics(test,()=>globalEstimate?.rho??0);
 const deltas=base.perMatchLogLoss.map((x,i)=>x-dc.perMatchLogLoss[i]);
 const globalDeltas=base.perMatchLogLoss.map((x,i)=>x-globalDc.perMatchLogLoss[i]);
 const globalMeanDelta=globalDeltas.reduce((s,x)=>s+x,0)/Math.max(1,globalDeltas.length);
 const globalVariance=globalDeltas.reduce((s,x)=>s+(x-globalMeanDelta)**2,0)/Math.max(1,globalDeltas.length-1);
 const globalSe=Math.sqrt(globalVariance/Math.max(1,globalDeltas.length));
 const meanDelta=deltas.reduce((s,x)=>s+x,0)/Math.max(1,deltas.length);
 const variance=deltas.reduce((s,x)=>s+(x-meanDelta)**2,0)/Math.max(1,deltas.length-1);
 const se=Math.sqrt(variance/Math.max(1,deltas.length));
 output.leagueResults.push({
  league,train:train.length,validation:validation.length,test:test.length,
  calibration:{available:Boolean(estimate),rho:estimate?.rho??null,trainingSampleSize:estimate?.sampleSize??trainingSamples.length,lowScoreTrainingSampleSize:estimate?.lowScoreSampleSize??trainingSamples.filter(x=>x.homeGoals<=1&&x.awayGoals<=1).length},
  independentPoisson:{...base,perMatchLogLoss:undefined},
  originalPlusDixonColes:{...dc,perMatchLogLoss:undefined},
  originalPlusGlobalDixonColes:{...globalDc,perMatchLogLoss:undefined},
  pairedDelta:{meanLogLossImprovement:Number(meanDelta.toFixed(6)),approx95CI:[Number((meanDelta-1.96*se).toFixed(6)),Number((meanDelta+1.96*se).toFixed(6))],matchesImproved:deltas.filter(x=>x>0).length,matchesWorsened:deltas.filter(x=>x<0).length,ties:deltas.filter(x=>x===0).length},
  globalPairedDelta:{meanLogLossImprovement:Number(globalMeanDelta.toFixed(6)),approx95CI:[Number((globalMeanDelta-1.96*globalSe).toFixed(6)),Number((globalMeanDelta+1.96*globalSe).toFixed(6))],matchesImproved:globalDeltas.filter(x=>x>0).length,matchesWorsened:globalDeltas.filter(x=>x<0).length,ties:globalDeltas.filter(x=>x===0).length}
 });
 console.log('[EXACT_SCORE_LEAGUE]',league,'test',test.length,'rho',estimate?.rho??'not-calibrated','Top5',base.exactTop5Pct,'->',dc.exactTop5Pct,'LogLoss',base.exactScoreLogLoss,'->',dc.exactScoreLogLoss);
}
const included=output.leagueResults.filter((x:any)=>!x.excluded);
if(included.length<5) throw new Error('Insufficient leagues with valid test splits: '+included.length);
for(const [key,label] of [['independentPoisson','Original baseline Poisson'],['originalPlusDixonColes','Original baseline Poisson + league-specific Dixon-Coles'],['originalPlusGlobalDixonColes','Original baseline Poisson + globally pooled Dixon-Coles']]) {
 const rows=included.map((x:any)=>x[key]),n=rows.reduce((s:number,x:any)=>s+x.n,0);
 const weighted=(field:string)=>Number((rows.reduce((s:number,x:any)=>s+x.n*x[field],0)/Math.max(1,n)).toFixed(6));
 output.models.push({model:label,leagueCount:included.length,pooledTest:{n,exactScoreLogLoss:weighted('exactScoreLogLoss'),exactTop1Pct:weighted('exactTop1Pct'),exactTop3Pct:weighted('exactTop3Pct'),exactTop5Pct:weighted('exactTop5Pct'),lowScoreSample:rows.reduce((s:number,x:any)=>s+x.lowScoreSample,0),lowScoreExactLogLoss:Number((rows.reduce((s:number,x:any)=>s+(x.lowScoreSample*(x.lowScoreExactLogLoss??0)),0)/Math.max(1,rows.reduce((s:number,x:any)=>s+x.lowScoreSample,0))).toFixed(6))}});
}
const pooledBase=output.models[0].pooledTest,pooledDc=output.models[1].pooledTest,pooledGlobal=output.models[2].pooledTest;
output.pooledPairedDelta={
 exactScoreLogLossImprovement:Number((pooledBase.exactScoreLogLoss-pooledDc.exactScoreLogLoss).toFixed(6)),
 exactTop1DeltaPct:Number((pooledDc.exactTop1Pct-pooledBase.exactTop1Pct).toFixed(2)),
 exactTop3DeltaPct:Number((pooledDc.exactTop3Pct-pooledBase.exactTop3Pct).toFixed(2)),
 exactTop5DeltaPct:Number((pooledDc.exactTop5Pct-pooledBase.exactTop5Pct).toFixed(2)),
 leaguesWithLowerLogLoss:included.filter((x:any)=>x.originalPlusDixonColes.exactScoreLogLoss<x.independentPoisson.exactScoreLogLoss).length,
 leaguesWithHigherLogLoss:included.filter((x:any)=>x.originalPlusDixonColes.exactScoreLogLoss>x.independentPoisson.exactScoreLogLoss).length,
 globalDixonColes:{exactScoreLogLossImprovement:Number((pooledBase.exactScoreLogLoss-pooledGlobal.exactScoreLogLoss).toFixed(6)),exactTop1DeltaPct:Number((pooledGlobal.exactTop1Pct-pooledBase.exactTop1Pct).toFixed(2)),exactTop3DeltaPct:Number((pooledGlobal.exactTop3Pct-pooledBase.exactTop3Pct).toFixed(2)),exactTop5DeltaPct:Number((pooledGlobal.exactTop5Pct-pooledBase.exactTop5Pct).toFixed(2)),leaguesWithLowerLogLoss:included.filter((x:any)=>x.originalPlusGlobalDixonColes.exactScoreLogLoss<x.independentPoisson.exactScoreLogLoss).length,leaguesWithHigherLogLoss:included.filter((x:any)=>x.originalPlusGlobalDixonColes.exactScoreLogLoss>x.independentPoisson.exactScoreLogLoss).length}
};
if(output.leagueResults.some((x:any)=>!x.excluded&&x.test<=0)) throw new Error('One or more leagues has an empty test split.');
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/exact-score-dixon-coles-report.json',JSON.stringify(output,null,2));
await writeFile('artifacts/exact-score-dixon-coles-frozen-snapshot.json',JSON.stringify({capturedAt:output.generatedAt,responses:Object.fromEntries(saved)},null,2));
console.log('[EXACT_SCORE_DIXON_COLES_FINAL]',JSON.stringify(output,null,2));
