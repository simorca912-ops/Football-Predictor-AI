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
const all:Rec[]=[];
for(const league of leagues){
  invalidateFootballDataCache();
  try {
    const r=await runHistoricalWalkForwardBacktest(league,120,{persist:false});
    all.push(...(r.previewRecords??[]).filter((x:Rec)=>x.actualResult&&x.adjustedPoisson&&x.baselinePoisson&&x.strengthSnapshot));
    console.log('[COLLECT]',league,r.evaluatedFixtures);
  } catch(e){ console.error('[COLLECT_FAILED]',league,e instanceof Error?e.message:String(e)); }
}
if(all.length<120) throw new Error('Insufficient frozen walk-forward records: '+all.length);
// Discard the capture-pass predictions and rebuild every league from the frozen
// ESPN response map. This makes the evaluated dataset a true deterministic replay.
frozen=true;
all.length=0;
for(const league of leagues){
  invalidateFootballDataCache();
  const r=await runHistoricalWalkForwardBacktest(league,120,{persist:false});
  all.push(...(r.previewRecords??[]).filter((x:Rec)=>x.actualResult&&x.adjustedPoisson&&x.baselinePoisson&&x.strengthSnapshot));
  console.log('[FROZEN_REPLAY]',league,r.evaluatedFixtures);
}
if(all.length<120) throw new Error('Insufficient frozen replay records: '+all.length);
const unique=new Map<string,Rec>();
for(const r of all) unique.set(r.leagueSlug+':'+r.eventId,r);
const records=[...unique.values()].sort((a,b)=>Date.parse(a.matchDate)-Date.parse(b.matchDate));
const splits=new Map<string,{train:Rec[];validation:Rec[];test:Rec[]}>();
for(const league of leagues){
 const rows=records.filter(r=>r.leagueSlug===league);
 if(rows.length<30) continue;
 const a=Math.floor(rows.length*.6), b=Math.floor(rows.length*.8);
 splits.set(league,{train:rows.slice(0,a),validation:rows.slice(a,b),test:rows.slice(b)});
}
const fact=(n:number)=>{let x=1;for(let i=2;i<=n;i++)x*=i;return x;};
const pois=(k:number,l:number)=>Math.exp(-l)*Math.pow(l,k)/fact(k);
const clamp=(x:number)=>Math.max(1e-9,Math.min(1-1e-9,x));
type Dist={grid:number[][];h:number;d:number;a:number;o:number;b:number;top:[number,number,number][]};
function summarize(grid:number[][]):Dist{
 let h=0,d=0,a=0,o=0,b=0,total=0;const cells:[number,number,number][]=[];
 for(let i=0;i<grid.length;i++)for(let j=0;j<grid[i].length;j++){const p=grid[i][j];total+=p;if(i>j)h+=p;else if(i===j)d+=p;else a+=p;if(i+j>=3)o+=p;if(i>0&&j>0)b+=p;cells.push([i,j,p]);}
 if(total<=0)throw new Error('Invalid probability mass');
 cells.sort((x,y)=>y[2]-x[2]);
 return {grid,h:h/total,d:d/total,a:a/total,o:o/total,b:b/total,top:cells.slice(0,5)};
}
function independent(lh:number,la:number):Dist{
 const n=14,g=Array.from({length:n+1},(_,i)=>Array.from({length:n+1},(_,j)=>pois(i,lh)*pois(j,la)));
 return summarize(g);
}
function negbin(k:number,mean:number,size:number){const p=size/(size+mean);let c=1;for(let i=0;i<k;i++)c*=((size+i)/(i+1))*(1-p);return c*Math.pow(p,size);}
function cmpPmf(max:number,lambda:number,nu:number){let w=[1];for(let k=1;k<=max;k++)w[k]=w[k-1]*lambda/Math.pow(k,nu);const z=w.reduce((a,b)=>a+b,0);return w.map(x=>x/z);}
function fit(rows:Rec[]){
 const n=rows.length||1;
 const meanH=rows.reduce((s,r)=>s+r.actualResult.homeGoals,0)/n;
 const meanA=rows.reduce((s,r)=>s+r.actualResult.awayGoals,0)/n;
 const varH=rows.reduce((s,r)=>s+(r.actualResult.homeGoals-meanH)**2,0)/n;
 const varA=rows.reduce((s,r)=>s+(r.actualResult.awayGoals-meanA)**2,0)/n;
 const zeroH=rows.filter(r=>r.actualResult.homeGoals===0).length/n;
 const zeroA=rows.filter(r=>r.actualResult.awayGoals===0).length/n;
 const low=rows.filter(r=>r.actualResult.homeGoals<=1&&r.actualResult.awayGoals<=1);
 let rho=0;
 if(low.length>=20){let best=-Infinity;for(let x=-.12;x<=.12001;x+=.002){let ll=0;for(const r of low){const h=r.adjustedPoisson.lambdaHome,a=r.adjustedPoisson.lambdaAway,g=r.actualResult.homeGoals,v=r.actualResult.awayGoals;const tau=g===0&&v===0?1-h*a*x:g===0&&v===1?1+h*x:g===1&&v===0?1+a*x:g===1&&v===1?1-x:1;if(tau<=0){ll=-Infinity;break;}ll+=Math.log(tau);}if(ll>best){best=ll;rho=x;}}}
 const cov=rows.reduce((s,r)=>s+(r.actualResult.homeGoals-meanH)*(r.actualResult.awayGoals-meanA),0)/n;
 const elo=new Map<string,number>();
 for(const r of rows){const h=r.homeTeamId,a=r.awayTeamId,Rh=elo.get(h)??1500,Ra=elo.get(a)??1500;const exp=1/(1+10**((Ra-Rh-55)/400));const actual=r.actualResult.outcome==='1'?1:r.actualResult.outcome==='X'?.5:0;const next=Rh+20*(actual-exp);elo.set(h,next);elo.set(a,Ra-20*(actual-exp));}
 return {meanH,meanA,varH,varA,zeroH,zeroA,rho,shared:Math.max(0,Math.min(.8, cov)),elo};
}
function predict(name:string,r:Rec,train:Rec[],f:any,knnK=25):Dist{
 const base=r.adjustedPoisson, standard=r.baselinePoisson;
 let lh=base.lambdaHome,la=base.lambdaAway;
 if(name==='Production adjustedPoisson')return independent(lh,la);
 if(name==='Standard Poisson')return independent(standard.lambdaHome,standard.lambdaAway);
 if(name==='Bayesian Poisson'){
  const prior=8, rh=(f.meanH*train.length+prior*lh)/(train.length+prior),ra=(f.meanA*train.length+prior*la)/(train.length+prior);
  lh=Math.max(.05,.5*lh+.5*rh);la=Math.max(.05,.5*la+.5*ra);return independent(lh,la);
 }
 if(name==='Weighted Poisson'){
  const now=Date.parse(r.matchDate);let sh=0,sa=0,sw=0;
  for(const t of train){const w=Math.exp(-Math.max(0,now-Date.parse(t.matchDate))/(180*86400000));sh+=w*t.actualResult.homeGoals;sa+=w*t.actualResult.awayGoals;sw+=w;}
  const scaleH=sw?(.65+.35*(sh/sw)/Math.max(.1,f.meanH)):1,scaleA=sw?(.65+.35*(sa/sw)/Math.max(.1,f.meanA)):1;
  return independent(lh*Math.max(.7,Math.min(1.3,scaleH)),la*Math.max(.7,Math.min(1.3,scaleA)));
 }
 if(name==='Elo + Poisson'){
  const diff=((f.elo.get(r.homeTeamId)??1500)-(f.elo.get(r.awayTeamId)??1500));
  const factor=Math.max(.75,Math.min(1.25,1+diff/1800));return independent(lh*factor,la/factor);
 }
 if(name==='KNN'){
  const near=train.map(t=>({t,d:(Math.log(t.adjustedPoisson.lambdaHome/lh))**2+(Math.log(t.adjustedPoisson.lambdaAway/la))**2})).sort((a,b)=>a.d-b.d).slice(0,Math.min(knnK,train.length));
  if(!near.length)return independent(lh,la);
  const g=Array.from({length:15},()=>Array(15).fill(.02));
  for(const x of near)g[x.t.actualResult.homeGoals][x.t.actualResult.awayGoals]+=1/near.length;
  return summarize(g);
 }
 if(name==='Dixon-Coles'){
  const g=independent(lh,la).grid.map(row=>row.slice()),rho=f.rho;
  g[0][0]*=1-lh*la*rho;g[0][1]*=1+lh*rho;g[1][0]*=1+la*rho;g[1][1]*=1-rho;return summarize(g);
 }
 if(name==='Bivariate Poisson'){
  const c=Math.min(lh,la,f.shared),x=lh-c,y=la-c,n=14,g=Array.from({length:n+1},()=>Array(n+1).fill(0));
  for(let z=0;z<=n;z++)for(let i=0;i<=n;i++)for(let j=0;j<=n;j++)if(i+z<=n&&j+z<=n)g[i+z][j+z]+=pois(i,x)*pois(j,y)*pois(z,c);
  return summarize(g);
 }
 if(name==='Negative Binomial'||name==='Zero-Inflated Poisson'||name==='Conway-Maxwell-Poisson'){
  const n=14;
  let ph:number[],pa:number[];
  if(name==='Negative Binomial'){const sh=f.varH>f.meanH?f.meanH*f.meanH/(f.varH-f.meanH):100,sa=f.varA>f.meanA?f.meanA*f.meanA/(f.varA-f.meanA):100;ph=Array.from({length:n+1},(_,k)=>negbin(k,lh,Math.max(.2,sh)));pa=Array.from({length:n+1},(_,k)=>negbin(k,la,Math.max(.2,sa)));}
  else if(name==='Zero-Inflated Poisson'){const piH=Math.max(0,Math.min(.65,(f.zeroH-Math.exp(-f.meanH))/(1-Math.exp(-f.meanH)))),piA=Math.max(0,Math.min(.65,(f.zeroA-Math.exp(-f.meanA))/(1-Math.exp(-f.meanA))));ph=Array.from({length:n+1},(_,k)=>(k===0?piH:0)+(1-piH)*pois(k,lh/Math.max(.35,1-piH)));pa=Array.from({length:n+1},(_,k)=>(k===0?piA:0)+(1-piA)*pois(k,la/Math.max(.35,1-piA)));}
  else {ph=cmpPmf(n,lh,Math.max(.65,Math.min(1.5,f.varH/Math.max(.1,f.meanH))));pa=cmpPmf(n,la,Math.max(.65,Math.min(1.5,f.varA/Math.max(.1,f.meanA))));}
  return summarize(Array.from({length:n+1},(_,i)=>Array.from({length:n+1},(_,j)=>ph[i]*pa[j])));
 }
 if(name==='Skellam + total goals')return independent(lh,la);
 throw new Error('Unknown model '+name);
}
const modelNames=['Production adjustedPoisson','Standard Poisson','Dixon-Coles','Bivariate Poisson','Negative Binomial','Zero-Inflated Poisson','Conway-Maxwell-Poisson','Skellam + total goals','Bayesian Poisson','Weighted Poisson','Elo + Poisson','KNN','Ensemble'];
function metrics(rows:Rec[],preds:Map<string,Dist>){
 let hit=0,brier=0,ll=0,bo=0,lo=0,bb=0,lb=0,t1=0,t3=0,t5=0;
 for(const r of rows){const p=preds.get(r.leagueSlug+':'+r.eventId)!;const y=r.actualResult.outcome,one=y==='1'?1:0,draw=y==='X'?1:0,two=y==='2'?1:0;const probs=[p.h,p.d,p.a];const best=probs.indexOf(Math.max(...probs));if((['1','X','2'][best])===y)hit++;brier+=(p.h-one)**2+(p.d-draw)**2+(p.a-two)**2;ll-=Math.log(clamp(y==='1'?p.h:y==='X'?p.d:p.a));const yo=r.actualResult.totalGoals>=3?1:0,yb=r.actualResult.btts?1:0;bo+=(p.o-yo)**2;lo-=Math.log(clamp(yo?p.o:1-p.o));bb+=(p.b-yb)**2;lb-=Math.log(clamp(yb?p.b:1-p.b));const actual=r.actualResult.homeGoals+','+r.actualResult.awayGoals;const top=p.top.map(x=>x[0]+','+x[1]);if(top[0]===actual)t1++;if(top.slice(0,3).includes(actual))t3++;if(top.slice(0,5).includes(actual))t5++;}
 const n=rows.length||1,round=(x:number)=>Number((x/n).toFixed(5));
 return {n,accuracy1X2Pct:Number((hit/n*100).toFixed(2)),brier1X2:round(brier),logLoss1X2:round(ll),over25Brier:round(bo),over25LogLoss:round(lo),bttsBrier:round(bb),bttsLogLoss:round(lb),exactTop1Pct:Number((t1/n*100).toFixed(2)),exactTop3Pct:Number((t3/n*100).toFixed(2)),exactTop5Pct:Number((t5/n*100).toFixed(2))};
}
const output:any={generatedAt:new Date().toISOString(),snapshot:{responseCount:saved.size},method:'Capture ESPN responses once, then discard capture predictions and replay all fixtures offline from the immutable response map; chronological 60/20/20 split per league; validation selects KNN k; final metrics use untouched test only.',models:[],leagueResults:[],excludedLeagues:[]};
const modelLeagueMetrics=new Map<string,any[]>();
for(const [league,part] of splits){
 const train=part.train,validation=part.validation,test=part.test;
 if(test.length<5){output.excludedLeagues.push({league,reason:'fewer than 5 untouched test fixtures'});continue;}
 const f=fit(train);
 let chosenK=25,bestVal=Infinity;
 for(const k of [5,10,15,25,40]){const pp=new Map<string,Dist>();for(const r of validation){const d=predict('KNN',r,train,f,k);pp.set(r.leagueSlug+':'+r.eventId,d);}const m=metrics(validation,pp);if(m.brier1X2<bestVal){bestVal=m.brier1X2;chosenK=k;}}
 const predictions=new Map<string,Map<string,Dist>>();
 for(const name of modelNames.filter(x=>x!=='Ensemble')){const map=new Map<string,Dist>();for(const r of test)map.set(r.leagueSlug+':'+r.eventId,predict(name,r,train,f,chosenK));predictions.set(name,map);}
 const ens=new Map<string,Dist>();
 for(const r of test){const dists=[...predictions.values()].map(m=>m.get(r.leagueSlug+':'+r.eventId)!);const g=Array.from({length:15},(_,i)=>Array.from({length:15},(_,j)=>dists.reduce((s,d)=>s+(d.grid[i]?.[j]??0),0)/dists.length));ens.set(r.leagueSlug+':'+r.eventId,summarize(g));}
 predictions.set('Ensemble',ens);
 for(const name of modelNames){const m=metrics(test,predictions.get(name)!);output.leagueResults.push({league,model:name,validationK:name==='KNN'?chosenK:undefined,metrics:m});const a=modelLeagueMetrics.get(name)??[];a.push(m);modelLeagueMetrics.set(name,a);}
 console.log('[LEAGUE_DONE]',league,'train',train.length,'validation',validation.length,'test',test.length);
}
for(const name of modelNames){const rows=modelLeagueMetrics.get(name)??[];const avg=(k:string)=>rows.length?Number((rows.reduce((s,r)=>s+r[k],0)/rows.length).toFixed(5)):null;output.models.push({model:name,leagueCount:rows.length,macroAverage:{accuracy1X2Pct:avg('accuracy1X2Pct'),brier1X2:avg('brier1X2'),logLoss1X2:avg('logLoss1X2'),over25Brier:avg('over25Brier'),over25LogLoss:avg('over25LogLoss'),bttsBrier:avg('bttsBrier'),bttsLogLoss:avg('bttsLogLoss'),exactTop1Pct:avg('exactTop1Pct'),exactTop3Pct:avg('exactTop3Pct'),exactTop5Pct:avg('exactTop5Pct')}});}
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/13-engine-frozen-snapshot.json',JSON.stringify({capturedAt:output.generatedAt,responses:Object.fromEntries(saved)},null,2));
await writeFile('artifacts/13-engine-benchmark.json',JSON.stringify(output,null,2));
console.log('[13_ENGINE_FINAL]',JSON.stringify(output,null,2));
if(output.models.some((m:any)=>m.leagueCount===0)||output.leagueResults.length<13*1)throw new Error('Benchmark incomplete: at least one model has no untouched test evaluation.');
