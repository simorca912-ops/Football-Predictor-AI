import { mkdir, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { runHistoricalWalkForwardBacktest, invalidateFootballDataCache } from '../server/footballData.ts';

type Rec = any;
type Saved = { status:number; statusText:string; headers:[string,string][]; body:string };
const saved = new Map<string,Saved>();
const nativeFetch = globalThis.fetch.bind(globalThis);
let frozen = false;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (!url.includes('site.api.espn.com/apis/site/v2/sports/soccer/')) return nativeFetch(input,init);
  const hit=saved.get(url);
  if(hit) return new Response(Buffer.from(hit.body,'base64'),{status:hit.status,statusText:hit.statusText,headers:hit.headers});
  if(frozen) throw new Error('Frozen snapshot miss: '+url);
  const res=await nativeFetch(input,init);
  const body=Buffer.from(await res.clone().arrayBuffer()).toString('base64');
  if(res.ok || (res.status!==429 && res.status<500)) saved.set(url,{status:res.status,statusText:res.statusText,headers:Array.from(res.headers.entries()),body});
  return new Response(Buffer.from(body,'base64'),{status:res.status,statusText:res.statusText,headers:res.headers});
};

const leagues=['eng.1','esp.1','ita.1','ger.1','fra.1','uefa.champions','ksa.1','ned.1','por.1','tur.1'];
const records:Rec[]=[];
for(const league of leagues){
  invalidateFootballDataCache();
  const result=await runHistoricalWalkForwardBacktest(league,250,{persist:false});
  records.push(...(result.previewRecords??[]).filter((r:Rec)=>r.actualResult&&r.adjustedPoisson&&r.baselinePoisson&&r.strengthSnapshot));
  console.log('[CAPTURE]',league,result.evaluatedFixtures);
}
if(records.length<200) throw new Error('Insufficient captured walk-forward records: '+records.length);
frozen=true;
records.length=0;
for(const league of leagues){
  invalidateFootballDataCache();
  const result=await runHistoricalWalkForwardBacktest(league,250,{persist:false});
  records.push(...(result.previewRecords??[]).filter((r:Rec)=>r.actualResult&&r.adjustedPoisson&&r.baselinePoisson&&r.strengthSnapshot));
  console.log('[FROZEN_REPLAY]',league,result.evaluatedFixtures);
}
const unique=new Map<string,Rec>();
for(const r of records) unique.set(r.leagueSlug+':'+r.eventId,r);
const all=[...unique.values()].sort((a,b)=>Date.parse(a.matchDate)-Date.parse(b.matchDate));
const fact=(n:number)=>{let x=1;for(let i=2;i<=n;i++)x*=i;return x;};
const clamp=(x:number)=>Math.max(1e-9,Math.min(1-1e-9,x));
type Dist={grid:number[][];h:number;d:number;a:number;o:number;b:number;top:[number,number,number][]};
function summarize(grid:number[][]):Dist{
 let h=0,d=0,a=0,o=0,b=0,total=0;const cells:[number,number,number][]=[];
 for(let i=0;i<grid.length;i++)for(let j=0;j<grid[i].length;j++){const p=grid[i][j];total+=p;if(i>j)h+=p;else if(i===j)d+=p;else a+=p;if(i+j>=3)o+=p;if(i>0&&j>0)b+=p;cells.push([i,j,p]);}
 if(total<=0)throw new Error('Invalid probability mass');
 cells.sort((x,y)=>y[2]-x[2]);
 return {grid,h:h/total,d:d/total,a:a/total,o:o/total,b:b/total,top:cells.slice(0,5)};
}
function cmpPmf(max:number,targetMean:number,nu:number){
 const pmf=(lambda:number)=>{const w=[1];for(let k=1;k<=max;k++)w[k]=w[k-1]*lambda/Math.pow(k,nu);const z=w.reduce((a,b)=>a+b,0);return w.map(x=>x/z);};
 let lo=0,hi=Math.max(2,targetMean*5+5);
 for(let i=0;i<70;i++){const mid=(lo+hi)/2,p=pmf(mid),mean=p.reduce((s,v,k)=>s+v*k,0);if(mean<targetMean)lo=mid;else hi=mid;}
 return pmf((lo+hi)/2);
}
function getLambda(r:Rec,source:'rawPoisson'|'adjustedPoisson',side:'lambdaHome'|'lambdaAway'){
 if(source==='adjustedPoisson') return r.adjustedPoisson[side];
 const s=r.strengthSnapshot;
 const raw=side==='lambdaHome'
  ?s.homeAttackStrength*s.awayDefenseStrength*s.leagueAvgHomeGoals
  :s.awayAttackStrength*s.homeDefenseStrength*s.leagueAvgAwayGoals;
 return Number(Math.max(.25,Math.min(4.2,raw)).toFixed(2));
}
function predict(r:Rec,nuH:number,nuA:number,source:'rawPoisson'|'adjustedPoisson'='adjustedPoisson'):Dist{
 // Original CMP receives raw team strengths and league goal rates, without production
 // rank/shrinkage/verified-absence adjustments. Enhanced CMP receives adjusted lambdas.
 const lh=getLambda(r,source,'lambdaHome'),la=getLambda(r,source,'lambdaAway'),n=80;
 const ph=cmpPmf(80,lh,nuH),pa=cmpPmf(80,la,nuA);
 return summarize(Array.from({length:n+1},(_,i)=>Array.from({length:n+1},(_,j)=>ph[i]*pa[j])));
}
function metrics(rows:Rec[],get:(r:Rec)=>Dist){
 let hit=0,brier=0,ll=0,bo=0,lo=0,bb=0,lb=0,t1=0,t3=0,t5=0,exactLL=0,lhErr=0,laErr=0;
 const actual=[0,0,0],predicted=[0,0,0],correct=[0,0,0];
 for(const r of rows){
  const p=get(r),y=r.actualResult.outcome,yi=y==='1'?0:y==='X'?1:2,one=yi===0?1:0,draw=yi===1?1:0,two=yi===2?1:0;
  const probs=[p.h,p.d,p.a],best=probs.indexOf(Math.max(...probs));actual[yi]++;predicted[best]++;
  if(best===yi){hit++;correct[yi]++;}
  brier+=(p.h-one)**2+(p.d-draw)**2+(p.a-two)**2;ll-=Math.log(clamp(probs[yi]));
  const yo=r.actualResult.totalGoals>=3?1:0,yb=r.actualResult.btts?1:0;
  bo+=(p.o-yo)**2;lo-=Math.log(clamp(yo?p.o:1-p.o));bb+=(p.b-yb)**2;lb-=Math.log(clamp(yb?p.b:1-p.b));
  const score=r.actualResult.homeGoals+','+r.actualResult.awayGoals,top=p.top.map(x=>x[0]+','+x[1]);
  if(top[0]===score)t1++;if(top.slice(0,3).includes(score))t3++;if(top.slice(0,5).includes(score))t5++;exactLL-=Math.log(clamp(p.grid[r.actualResult.homeGoals]?.[r.actualResult.awayGoals]??1e-9));
  let mass=0,eh=0,ea=0;for(let i=0;i<p.grid.length;i++)for(let j=0;j<p.grid[i].length;j++){const v=p.grid[i][j];mass+=v;eh+=i*v;ea+=j*v;}
  lhErr+=Math.abs(eh/mass-r.actualResult.homeGoals);laErr+=Math.abs(ea/mass-r.actualResult.awayGoals);
 }
 const n=rows.length||1,avg=(x:number)=>Number((x/n).toFixed(5)),ph=hit/n,z=1.96,den=1+z*z/n,center=(ph+z*z/(2*n))/den,half=z*Math.sqrt(ph*(1-ph)/n+z*z/(4*n*n))/den;
 return {n,accuracy1X2Pct:Number((ph*100).toFixed(2)),accuracy95WilsonPct:[Number((Math.max(0,center-half)*100).toFixed(2)),Number((Math.min(1,center+half)*100).toFixed(2))],outcomeBreakdown:{home:{actual:actual[0],predicted:predicted[0],correct:correct[0]},draw:{actual:actual[1],predicted:predicted[1],correct:correct[1]},away:{actual:actual[2],predicted:predicted[2],correct:correct[2]}},lambdaHomeMAE:avg(lhErr),lambdaAwayMAE:avg(laErr),brier1X2:avg(brier),logLoss1X2:avg(ll),over25Brier:avg(bo),over25LogLoss:avg(lo),bttsBrier:avg(bb),bttsLogLoss:avg(lb),exactScoreLogLoss:avg(exactLL),exactTop1Pct:Number((t1/n*100).toFixed(2)),exactTop3Pct:Number((t3/n*100).toFixed(2)),exactTop5Pct:Number((t5/n*100).toFixed(2))};
}
const output:any={generatedAt:new Date().toISOString(),method:'Paired frozen ESPN replay; chronological per-league 60/20/20 split. Production uses adjustedPoisson. Original CMP receives raw pre-rank/pre-shrinkage lambdas reconstructed from the same walk-forward raw team strengths and league home/away goal averages; it excludes production rank/shrinkage/verified-absence adjustments. Enhanced CMP receives adjustedPoisson. CMP mathematics is identical across both arms; dispersion is fitted on train and selected on validation only by exact-score negative log likelihood. Untouched test is used once. CMP support 0..80; production support 0..30. Pooled metrics weighted by fixture count.',snapshot:{espnResponses:saved.size,fixtureCount:all.length},models:[],leagueResults:[]};
for(const league of leagues){
 const rows=all.filter(r=>r.leagueSlug===league);if(rows.length<30)continue;
 const a=Math.floor(rows.length*.6),b=Math.floor(rows.length*.8),train=rows.slice(0,a),validation=rows.slice(a,b),test=rows.slice(b);
 const fitCmp=(source:'rawPoisson'|'adjustedPoisson')=>{
  const moment=(team:'homeGoals'|'awayGoals',lambda:'lambdaHome'|'lambdaAway')=>{
   const sumL=train.reduce((s,r)=>s+getLambda(r,source,lambda),0);
   const residual=train.reduce((s,r)=>s+(r.actualResult[team]-getLambda(r,source,lambda))**2,0);
   return Math.max(.65,Math.min(1.5,sumL>0?sumL/Math.max(1e-6,residual):1));
  };
  const baseNuH=moment('homeGoals','lambdaHome'),baseNuA=moment('awayGoals','lambdaAway');
  let best={nuH:1,nuA:1,loss:Infinity};
  for(const factorH of [.8,.9,1,1.1,1.2])for(const factorA of [.8,.9,1,1.1,1.2]){
   const nuH=Math.max(.65,Math.min(1.5,baseNuH*factorH)),nuA=Math.max(.65,Math.min(1.5,baseNuA*factorA));
   let loss=0;for(const r of validation){const p=predict(r,nuH,nuA,source);const gh=r.actualResult.homeGoals,ga=r.actualResult.awayGoals;loss-=Math.log(clamp(p.grid[gh]?.[ga]??1e-9));}
   loss/=Math.max(1,validation.length);if(loss<best.loss)best={nuH,nuA,loss};
  }
  return best;
 };
 const originalBest=fitCmp('rawPoisson');
 const enhancedBest=fitCmp('adjustedPoisson');
 const cmpOriginal=metrics(test,r=>predict(r,originalBest.nuH,originalBest.nuA,'rawPoisson'));
 const cmpEnhanced=metrics(test,r=>predict(r,enhancedBest.nuH,enhancedBest.nuA,'adjustedPoisson'));
 const prod=metrics(test,r=>{const lh=r.adjustedPoisson.lambdaHome,la=r.adjustedPoisson.lambdaAway,n=30,g=Array.from({length:n+1},(_,i)=>Array.from({length:n+1},(_,j)=>Math.exp(-lh)*Math.pow(lh,i)/fact(i)*Math.exp(-la)*Math.pow(la,j)/fact(j)));return summarize(g);});
 output.leagueResults.push({league,train:train.length,validation:validation.length,test:test.length,
  cmpOriginalNu:{home:Number(originalBest.nuH.toFixed(4)),away:Number(originalBest.nuA.toFixed(4)),validationExactScoreLogLoss:Number(originalBest.loss.toFixed(5))},
  cmpEnhancedNu:{home:Number(enhancedBest.nuH.toFixed(4)),away:Number(enhancedBest.nuA.toFixed(4)),validationExactScoreLogLoss:Number(enhancedBest.loss.toFixed(5))},
  production:prod,cmpOriginal,cmpEnhanced});
 console.log('[PAIRED_LEAGUE]',league,'test',test.length,'production Top5',prod.exactTop5Pct,'original CMP Top5',cmpOriginal.exactTop5Pct,'enhanced CMP Top5',cmpEnhanced.exactTop5Pct);
}
const keys=['accuracy1X2Pct','brier1X2','logLoss1X2','over25Brier','over25LogLoss','bttsBrier','bttsLogLoss','exactScoreLogLoss','exactTop1Pct','exactTop3Pct','exactTop5Pct','lambdaHomeMAE','lambdaAwayMAE'];
for(const model of ['production','cmpOriginal','cmpEnhanced']){
 const rows=output.leagueResults.map((x:any)=>x[model]);
 const n=rows.reduce((s:number,r:any)=>s+r.n,0);
 const pooled:any=Object.fromEntries(keys.map(k=>[k,n?Number((rows.reduce((s:number,r:any)=>s+r.n*r[k],0)/n).toFixed(5)):null]));
 const accuracy=pooled.accuracy1X2Pct/100,z=1.96,den=1+z*z/n,center=(accuracy+z*z/(2*n))/den,half=z*Math.sqrt(accuracy*(1-accuracy)/n+z*z/(4*n*n))/den;
 pooled.n=n;
 pooled.accuracy95WilsonPct=[Number((Math.max(0,center-half)*100).toFixed(2)),Number((Math.min(1,center+half)*100).toFixed(2))];
 output.models.push({model:model==='production'?'Simou Kora adjustedPoisson':model==='cmpOriginal'?'Original CMP (raw strengths, no production rank/shrinkage/absence adjustments)':'Enhanced CMP (adjustedPoisson production adjustments)',leagueCount:rows.length,pooledTest:pooled,macroAverage:Object.fromEntries(keys.map(k=>[k,rows.length?Number((rows.reduce((s:number,r:any)=>s+r[k],0)/rows.length).toFixed(5)):null]))});
}
if(output.leagueResults.length!==leagues.length)throw new Error('Paired benchmark incomplete: one or more leagues did not produce a test split.');
if(output.models.length!==3)throw new Error('Three-way CMP ablation incomplete.');
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/cmp-vs-production-report.json',JSON.stringify(output,null,2));
await writeFile('artifacts/cmp-vs-production-frozen-snapshot.json',JSON.stringify({capturedAt:output.generatedAt,responses:Object.fromEntries(saved)},null,2));
console.log('[CMP_VS_PRODUCTION_FINAL]',JSON.stringify(output,null,2));

// Paired benchmark revision trigger.
