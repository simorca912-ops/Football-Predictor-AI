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
const captured:Rec[]=[];
for(const league of leagues){
  invalidateFootballDataCache();
  const result=await runHistoricalWalkForwardBacktest(league,120,{persist:false});
  captured.push(...(result.previewRecords??[]).filter((r:Rec)=>r.actualResult&&r.adjustedPoisson&&Number.isFinite(r.adjustedPoisson.lambdaHome)&&Number.isFinite(r.adjustedPoisson.lambdaAway)));
  console.log('[CAPTURE]',league,result.evaluatedFixtures);
}
frozen=true;
const replayed:Rec[]=[];
for(const league of leagues){
  invalidateFootballDataCache();
  const result=await runHistoricalWalkForwardBacktest(league,120,{persist:false});
  replayed.push(...(result.previewRecords??[]).filter((r:Rec)=>r.actualResult&&r.adjustedPoisson&&Number.isFinite(r.adjustedPoisson.lambdaHome)&&Number.isFinite(r.adjustedPoisson.lambdaAway)));
  console.log('[FROZEN_REPLAY]',league,result.evaluatedFixtures);
}
const unique=new Map<string,Rec>();
for(const r of replayed)unique.set(r.leagueSlug+':'+r.eventId,r);
const all=[...unique.values()].sort((a,b)=>Date.parse(a.matchDate)-Date.parse(b.matchDate));
if(all.length<601) throw new Error('Need more than 600 independent walk-forward fixtures; available='+all.length);
console.log('[FIXTURE_COUNT]',all.length,'[ESPN_RESPONSES]',saved.size);

const clamp=(x:number)=>Math.max(1e-12,Math.min(1-1e-12,x));
const poissonPmf=(k:number,lambda:number)=>{
  let f=1;for(let i=2;i<=k;i++)f*=i;
  return Math.exp(-lambda)*Math.pow(lambda,k)/f;
};
const nbPmf=(k:number,mean:number,shape:number)=>{
  const p0=Math.pow(shape/(shape+mean),shape);
  let p=p0;
  for(let i=0;i<k;i++)p*=((i+shape)/(i+1))*(mean/(shape+mean));
  return p;
};
const cmpPmfArray=(mean:number,nu:number,max:number)=>{
  const logFact=[0];for(let k=1;k<=max;k++)logFact[k]=logFact[k-1]+Math.log(k);
  const weights=(logLambda:number)=>{const raw=Array.from({length:max+1},(_,k)=>Math.exp(Math.max(-745,Math.min(700,k*logLambda-nu*logFact[k]))));const z=raw.reduce((a,b)=>a+b,0);return raw.map(x=>x/Math.max(1e-300,z));};
  let lo=-8,hi=6;
  for(let i=0;i<70;i++){const mid=(lo+hi)/2,p=weights(mid),m=p.reduce((sum,x,k)=>sum+x*k,0);if(m<mean)lo=mid;else hi=mid;}
  return weights((lo+hi)/2);
};
const generalizedPoissonArray=(mean:number,delta:number,max:number)=>{
  const lambda=mean*(1-delta);
  if(!(lambda>0)||delta<0&&lambda+delta*max<=0)throw new Error('Invalid generalized-Poisson parameters');
  const logFact=[0];for(let k=1;k<=max;k++)logFact[k]=logFact[k-1]+Math.log(k);
  const raw=Array.from({length:max+1},(_,k)=>k===0?Math.exp(-lambda):Math.exp(Math.log(lambda)+(k-1)*Math.log(lambda+delta*k)-lambda-delta*k-logFact[k]));
  const z=raw.reduce((a,b)=>a+b,0);return raw.map(x=>x/Math.max(1e-300,z));
};
const poissonLognormalArray=(mean:number,sigma:number,max:number)=>{
  const nodes=[-2.5,-1.8,-1.2,-.6,0,.6,1.2,1.8,2.5];
  const rawWeights=nodes.map(z=>Math.exp(-.5*z*z));const wz=rawWeights.reduce((a,b)=>a+b,0);const weights=rawWeights.map(x=>x/wz);
  const out=Array(max+1).fill(0);
  for(let i=0;i<nodes.length;i++){
    const rate=mean*Math.exp(sigma*nodes[i]-.5*sigma*sigma);
    let p=Math.exp(-rate);out[0]+=weights[i]*p;
    for(let k=1;k<=max;k++){p*=rate/k;out[k]+=weights[i]*p;}
  }
  const z=out.reduce((a,b)=>a+b,0);return out.map(x=>x/Math.max(1e-300,z));
};
type Cell={h:number;a:number;p:number};
type Dist={grid:number[][];top:Cell[];homeWin:number;draw:number;awayWin:number;btts:number;over25:number};
function buildDist(lh:number,la:number,kind:'poisson'|'dc'|'nb'|'biv'|'zip'|'cmp'|'gpois'|'pln',options:any={}):Dist{
  lh=Math.max(.05,Math.min(5,lh));la=Math.max(.05,Math.min(5,la));
  const shared=kind==='biv'?Math.max(0,Math.min(Math.min(lh,la)*.45,options.shared??0)):0;
  const max=Math.max(kind==='cmp'||kind==='pln'?36:18,poissonTailSafeMaxGoals(lh),poissonTailSafeMaxGoals(la));
  const cmpHome=kind==='cmp'?cmpPmfArray(lh,options.nuHome??1,max):null;
  const cmpAway=kind==='cmp'?cmpPmfArray(la,options.nuAway??1,max):null;
  const gpHome=kind==='gpois'?generalizedPoissonArray(lh,options.deltaHome??0,max):null;
  const gpAway=kind==='gpois'?generalizedPoissonArray(la,options.deltaAway??0,max):null;
  const plnHome=kind==='pln'?poissonLognormalArray(lh,options.sigmaHome??.2,max):null;
  const plnAway=kind==='pln'?poissonLognormalArray(la,options.sigmaAway??.2,max):null;
  const grid:number[][]=[];const cells:Cell[]=[];let total=0,homeWin=0,draw=0,awayWin=0,btts=0,over25=0;
  for(let h=0;h<=max;h++){
    grid[h]=[];
    for(let a=0;a<=max;a++){
      let p=0;
      if(kind==='biv'){
        for(let k=0;k<=Math.min(h,a);k++)p+=poissonPmf(h-k,lh-shared)*poissonPmf(a-k,la-shared)*poissonPmf(k,shared);
      }else if(kind==='cmp'){
        p=(cmpHome?.[h]??0)*(cmpAway?.[a]??0);
      }else if(kind==='gpois'){
        p=(gpHome?.[h]??0)*(gpAway?.[a]??0);
      }else if(kind==='pln'){
        p=(plnHome?.[h]??0)*(plnAway?.[a]??0);
      }else{
        const zipPmf=(k:number,lambda:number,pi:number)=>{const z=Math.max(0,Math.min(.25,pi));return k===0?z+(1-z)*poissonPmf(0,lambda/Math.max(.75,1-z)):(1-z)*poissonPmf(k,lambda/Math.max(.75,1-z));};
        const ph=kind==='nb'?nbPmf(h,lh,options.kHome):kind==='zip'?zipPmf(h,lh,options.piHome):poissonPmf(h,lh);
        const pa=kind==='nb'?nbPmf(a,la,options.kAway):kind==='zip'?zipPmf(a,la,options.piAway):poissonPmf(a,la);
        const tau=kind==='dc'?dixonColesTau(h,a,lh,la,options.rho??0):1;
        p=ph*pa*tau;
      }
      if(!Number.isFinite(p)||p<0)throw new Error('Invalid score probability');
      grid[h][a]=p;total+=p;
    }
  }
  if(!(total>0))throw new Error('Zero probability mass');
  for(let h=0;h<=max;h++)for(let a=0;a<=max;a++){
    const p=grid[h][a]/total;grid[h][a]=p;cells.push({h,a,p});
    if(h>a)homeWin+=p;else if(h===a)draw+=p;else awayWin+=p;
    if(h>0&&a>0)btts+=p;if(h+a>2.5)over25+=p;
  }
  cells.sort((x,y)=>y.p-x.p);
  return {grid,top:cells.slice(0,5),homeWin,draw,awayWin,btts,over25};
}
function makeRecencyCalibration(prior:Rec[],targetTime:number,halfLifeDays:number){
  const weights=prior.map(r=>Math.pow(0.5,Math.max(0,targetTime-Date.parse(r.matchDate))/(halfLifeDays*86400000)));
  const weightSum=weights.reduce((a,b)=>a+b,0);
  const effectiveN=weightSum*weightSum/Math.max(1e-9,weights.reduce((a,w)=>a+w*w,0));
  const observedH=prior.reduce((s,r,i)=>s+weights[i]*r.actualResult.homeGoals,0)/Math.max(1e-9,weightSum);
  const observedA=prior.reduce((s,r,i)=>s+weights[i]*r.actualResult.awayGoals,0)/Math.max(1e-9,weightSum);
  const expectedH=prior.reduce((s,r,i)=>s+weights[i]*r.adjustedPoisson.lambdaHome,0)/Math.max(1e-9,weightSum);
  const expectedA=prior.reduce((s,r,i)=>s+weights[i]*r.adjustedPoisson.lambdaAway,0)/Math.max(1e-9,weightSum);
  const shrink=effectiveN/(effectiveN+100);
  return {
    n:effectiveN,
    homeFactor:Math.max(.85,Math.min(1.15,1+shrink*(observedH/Math.max(.001,expectedH)-1))),
    awayFactor:Math.max(.85,Math.min(1.15,1+shrink*(observedA/Math.max(.001,expectedA)-1)))
  };
}
function blendKernelScorelines(base:Dist,prior:Rec[],lh:number,la:number,bandwidth:number,priorStrength:number):Dist{
  const max=base.grid.length-1;
  const empirical=Array.from({length:max+1},()=>Array(max+1).fill(0));
  let weightSum=0;
  for(const r of prior){
    const ph=r.adjustedPoisson.lambdaHome,pa=r.adjustedPoisson.lambdaAway;
    if(!Number.isFinite(ph)||!Number.isFinite(pa))continue;
    const distance2=((ph-lh)*(ph-lh)+(pa-la)*(pa-la))/(bandwidth*bandwidth);
    const w=Math.exp(-0.5*distance2);
    if(w<1e-8)continue;
    const h=r.actualResult.homeGoals,a=r.actualResult.awayGoals;
    if(h<=max&&a<=max){empirical[h][a]+=w;weightSum+=w;}
  }
  if(weightSum<=1e-8)return base;
  const blend=weightSum/(weightSum+priorStrength);
  const cells:Cell[]=[];
  const grid=base.grid.map((row,h)=>row.map((p,a)=>{
    const ep=empirical[h][a]/weightSum;
    const mixed=(1-blend)*p+blend*ep;
    cells.push({h,a,p:mixed});
    return mixed;
  }));
  cells.sort((x,y)=>y.p-x.p);
  let homeWin=0,draw=0,awayWin=0,btts=0,over25=0;
  for(const x of cells){if(x.h>x.a)homeWin+=x.p;else if(x.h===x.a)draw+=x.p;else awayWin+=x.p;if(x.h>0&&x.a>0)btts+=x.p;if(x.h+x.a>2.5)over25+=x.p;}
  return {grid,top:cells.slice(0,5),homeWin,draw,awayWin,btts,over25};
}
function temperatureDist(base:Dist,temperature:number):Dist{
  const t=Math.max(.5,Math.min(2,temperature));
  const raw=base.grid.map(row=>row.map(p=>Math.pow(Math.max(1e-15,p),1/t)));
  const total=raw.reduce((s,row)=>s+row.reduce((a,p)=>a+p,0),0);
  const cells:Cell[]=[];let homeWin=0,draw=0,awayWin=0,btts=0,over25=0;
  for(let h=0;h<raw.length;h++)for(let a=0;a<raw[h].length;a++){
    const p=raw[h][a]/Math.max(1e-15,total);raw[h][a]=p;cells.push({h,a,p});
    if(h>a)homeWin+=p;else if(h===a)draw+=p;else awayWin+=p;
    if(h>0&&a>0)btts+=p;if(h+a>2.5)over25+=p;
  }
  cells.sort((x,y)=>y.p-x.p);
  return {grid:raw,top:cells.slice(0,5),homeWin,draw,awayWin,btts,over25};
}
function estimateScoreTemperature(prior:Rec[],strength:number){
  if(prior.length<30)return 1;
  const sample=prior.slice(-80),grid=[.7,.8,.9,1,1.1,1.2,1.35,1.5];
  let best=1,bestLoss=Infinity;
  for(const t of grid){
    let loss=0;
    for(const r of sample){
      const d=temperatureDist(buildDist(r.adjustedPoisson.lambdaHome,r.adjustedPoisson.lambdaAway,'poisson'),t);
      loss-=Math.log(clamp(d.grid[r.actualResult.homeGoals]?.[r.actualResult.awayGoals]??1e-12));
    }
    if(loss<bestLoss){bestLoss=loss;best=t;}
  }
  const effectiveN=sample.length;
  const shrink=effectiveN/(effectiveN+40)*strength;
  return Math.max(.7,Math.min(1.5,1+(best-1)*shrink));
}
// Dynamic team-state correction: estimate each team's attack and defensive leakage
// from strictly prior fixtures, with exponential decay and strong shrinkage.
function estimateDynamicTeamState(prior:Rec[],teamId:string,targetTime:number,halfLifeDays=120){
  let attackObserved=0,attackExpected=0,defenseObserved=0,defenseExpected=0,weightSum=0,weightSq=0;
  for(const r of prior){
    const isHome=String(r.homeTeamId)===teamId;
    const isAway=String(r.awayTeamId)===teamId;
    if(!isHome&&!isAway)continue;
    const age=Math.max(0,targetTime-Date.parse(r.matchDate));
    const w=Math.pow(.5,age/(halfLifeDays*86400000));
    const scored=isHome?r.actualResult.homeGoals:r.actualResult.awayGoals;
    const conceded=isHome?r.actualResult.awayGoals:r.actualResult.homeGoals;
    const expectedFor=isHome?r.adjustedPoisson.lambdaHome:r.adjustedPoisson.lambdaAway;
    const expectedAgainst=isHome?r.adjustedPoisson.lambdaAway:r.adjustedPoisson.lambdaHome;
    attackObserved+=w*scored;attackExpected+=w*expectedFor;
    defenseObserved+=w*conceded;defenseExpected+=w*expectedAgainst;
    weightSum+=w;weightSq+=w*w;
  }
  const effectiveN=weightSum*weightSum/Math.max(1e-9,weightSq);
  const shrink=effectiveN/(effectiveN+12);
  const attackRatio=attackObserved/Math.max(.001,attackExpected);
  const defenseRatio=defenseObserved/Math.max(.001,defenseExpected);
  return {
    effectiveN,
    attack:Math.max(.8,Math.min(1.2,1+shrink*(attackRatio-1))),
    defenseLeak:Math.max(.8,Math.min(1.2,1+shrink*(defenseRatio-1)))
  };
}
// League-normalized team residual state: compare a team's observed/expected
// attack and defensive leakage with the same league's contemporaneous residual baseline.
// This isolates team-specific residuals instead of re-applying league-wide bias.
function estimateLeagueNormalizedTeamState(prior:Rec[],teamId:string,targetTime:number,halfLifeDays:number,priorStrength:number){
  let teamAttackObs=0,teamAttackExp=0,teamDefenseObs=0,teamDefenseExp=0,teamWeight=0,teamWeightSq=0;
  let leagueGoals=0,leagueExpected=0,leagueWeight=0;
  for(const r of prior){
    const age=Math.max(0,targetTime-Date.parse(r.matchDate));
    const w=Math.pow(.5,age/(halfLifeDays*86400000));
    const hg=r.actualResult.homeGoals,ag=r.actualResult.awayGoals;
    const eh=r.adjustedPoisson.lambdaHome,ea=r.adjustedPoisson.lambdaAway;
    leagueGoals+=w*(hg+ag);leagueExpected+=w*(eh+ea);leagueWeight+=w;
    const isHome=String(r.homeTeamId)===teamId,isAway=String(r.awayTeamId)===teamId;
    if(!isHome&&!isAway)continue;
    teamAttackObs+=w*(isHome?hg:ag);
    teamAttackExp+=w*(isHome?eh:ea);
    teamDefenseObs+=w*(isHome?ag:hg);
    teamDefenseExp+=w*(isHome?ea:eh);
    teamWeight+=w;teamWeightSq+=w*w;
  }
  const effectiveN=teamWeight*teamWeight/Math.max(1e-9,teamWeightSq);
  const shrink=effectiveN/(effectiveN+priorStrength);
  const leagueRate=leagueGoals/Math.max(.001,leagueExpected);
  const attackRatio=(teamAttackObs/Math.max(.001,teamAttackExp))/Math.max(.001,leagueRate);
  const defenseRatio=(teamDefenseObs/Math.max(.001,teamDefenseExp))/Math.max(.001,leagueRate);
  return {effectiveN,attack:Math.max(.9,Math.min(1.1,1+shrink*(attackRatio-1))),defenseLeak:Math.max(.9,Math.min(1.1,1+shrink*(defenseRatio-1)))};
}

function blendDistributions(distributions:Dist[],weights:number[]):Dist{
  if(!distributions.length||distributions.length!==weights.length)throw new Error('Invalid ensemble inputs');
  const max=Math.max(...distributions.map(d=>d.grid.length-1));
  const raw=Array.from({length:max+1},(_,h)=>Array.from({length:max+1},(_,a)=>
    distributions.reduce((sum,d,i)=>sum+weights[i]*(d.grid[h]?.[a]??0),0)
  ));
  const total=raw.reduce((sum,row)=>sum+row.reduce((a,p)=>a+p,0),0);
  if(!(total>0))throw new Error('Ensemble has zero probability mass');
  const cells:Cell[]=[];let homeWin=0,draw=0,awayWin=0,btts=0,over25=0;
  for(let h=0;h<=max;h++)for(let a=0;a<=max;a++){
    const p=raw[h][a]/total;raw[h][a]=p;cells.push({h,a,p});
    if(h>a)homeWin+=p;else if(h===a)draw+=p;else awayWin+=p;
    if(h>0&&a>0)btts+=p;if(h+a>2.5)over25+=p;
  }
  cells.sort((x,y)=>y.p-x.p);
  return {grid:raw,top:cells.slice(0,5),homeWin,draw,awayWin,btts,over25};
}

function makeStats(prior:Rec[]){
  const n=prior.length;
  const sum=(f:(r:Rec)=>number)=>prior.reduce((s,r)=>s+f(r),0);
  const meanH=sum(r=>r.adjustedPoisson.lambdaHome)/Math.max(1,n);
  const meanA=sum(r=>r.adjustedPoisson.lambdaAway)/Math.max(1,n);
  const rhoSamples:DixonColesTrainingSample[]=prior.map(r=>({lambdaHome:r.adjustedPoisson.lambdaHome,lambdaAway:r.adjustedPoisson.lambdaAway,homeGoals:r.actualResult.homeGoals,awayGoals:r.actualResult.awayGoals}));
  const dc=n>=60?estimateDixonColesRho(rhoSamples,meanH,meanA):null;
  const ratioH=sum(r=>r.actualResult.homeGoals)/Math.max(.001,sum(r=>r.adjustedPoisson.lambdaHome));
  const ratioA=sum(r=>r.actualResult.awayGoals)/Math.max(.001,sum(r=>r.adjustedPoisson.lambdaAway));
  const shrink=n/(n+100);
  const calibrationH=Math.max(.85,Math.min(1.15,1+shrink*(ratioH-1)));
  const calibrationA=Math.max(.85,Math.min(1.15,1+shrink*(ratioA-1)));
  const estimateZero=(side:'home'|'away')=>{
    const observed=prior.filter(r=>(side==='home'?r.actualResult.homeGoals:r.actualResult.awayGoals)===0).length/Math.max(1,n);
    const expected=prior.reduce((s,r)=>s+Math.exp(-(side==='home'?r.adjustedPoisson.lambdaHome:r.adjustedPoisson.lambdaAway)),0)/Math.max(1,n);
    return Math.max(0,Math.min(.25,observed-expected))*shrink;
  };
  const estimateK=(side:'home'|'away')=>{
    if(n<60)return 100000;
    const goals=sum(r=>side==='home'?r.actualResult.homeGoals:r.actualResult.awayGoals)/n;
    const variance=sum(r=>{const g=side==='home'?r.actualResult.homeGoals:r.actualResult.awayGoals;return (g-goals)**2;})/Math.max(1,n-1);
    const excess=Math.max(0,variance-goals);
    if(excess<=.0001||goals<=0)return 100000;
    const alpha=(excess/(goals*goals))*shrink;
    return Math.max(2,Math.min(100000,1/Math.max(.00001,alpha)));
  };
  let shared=0;
  if(n>=60){
    const residuals=prior.map(r=>[r.actualResult.homeGoals-r.adjustedPoisson.lambdaHome,r.actualResult.awayGoals-r.adjustedPoisson.lambdaAway] as const);
    const mh=residuals.reduce((s,x)=>s+x[0],0)/n,ma=residuals.reduce((s,x)=>s+x[1],0)/n;
    const covariance=residuals.reduce((s,x)=>s+(x[0]-mh)*(x[1]-ma),0)/Math.max(1,n-1);
    shared=Math.max(0,covariance)*shrink;
  }
  return {n,dcRho:dc?.rho??0,dcAvailable:Boolean(dc),calibrationH,calibrationA,kHome:estimateK('home'),kAway:estimateK('away'),zipHome:estimateZero('home'),zipAway:estimateZero('away'),shared};
}
type Candidate={name:string;family:string;params:any};
const candidates:Candidate[]=[
 {name:'Current app adjustedPoisson',family:'baseline',params:{}},
 ...[.25,.5,.75,1,1.25].map(s=>({name:'Rolling league Dixon-Coles x'+s,family:'dc',params:{scale:s}})),
 ...[.25,.5,.75,1].map(s=>({name:'Rolling global Dixon-Coles x'+s,family:'global-dc',params:{scale:s}})),
 ...[.25,.5,.75,1].map(s=>({name:'League goal-rate calibration x'+s,family:'calibration',params:{scale:s}})),
 ...[.25,.5,1].map(s=>({name:'Negative-binomial score marginals x'+s,family:'nb',params:{scale:s}})),
 ...[.25,.5,1].map(s=>({name:'Bivariate Poisson shared-goal x'+s,family:'bivariate',params:{scale:s}})),
 ...[.25,.5,.75].map(s=>({name:'Calibrated Poisson + Dixon-Coles x'+s,family:'calibrated-dc',params:{scale:s}})),
 ...[.25,.5,.75,1].map(s=>({name:'Zero-inflated Poisson marginals x'+s,family:'zip',params:{scale:s}})),
 ...[60,120,240].flatMap(days=>[.5,1].map(scale=>({name:'Recency-weighted league calibration '+days+'d x'+scale,family:'ew-calibration',params:{days,scale}}))),
 ...[.35,.6,1,1.5].flatMap(bandwidth=>[15,40,80].map(priorStrength=>({name:'Kernel scoreline empirical Bayes bw'+bandwidth+' prior'+priorStrength,family:'kernel-scoreline',params:{bandwidth,priorStrength}}))),
 ...[.5,1].map(strength=>({name:'Walk-forward scoreline temperature calibration x'+strength,family:'temperature',params:{strength}})),
 ...[.25,.5,.75,1].map(scale=>({name:'Dynamic team attack-defence state 120d x'+scale,family:'dynamic-team-state',params:{scale}})),
 ...[.25,.5,.75,1].map(scale=>({name:'Venue-aware dynamic team state 120d x'+scale,family:'dynamic-team-venue',params:{scale}})),
 ...[180,365,730].flatMap(days=>[20,40].flatMap(priorStrength=>[.25,.5].map(scale=>({name:'League-normalized dynamic team residual '+days+'d prior'+priorStrength+' x'+scale,family:'league-normalized-team',params:{days,priorStrength,scale}})))),
 ...[
  {home:.8,away:.8,label:'overdispersed both'},
  {home:1.2,away:1.2,label:'underdispersed both'},
  {home:.8,away:1.2,label:'home over / away under'},
  {home:1.2,away:.8,label:'home under / away over'}
 ].map(v=>({name:'Conway-Maxwell-Poisson '+v.label,family:'cmp',params:{nuHome:v.home,nuAway:v.away}})),
 ...[
  {home:.05,away:.05,label:'mild overdispersion'},
  {home:.1,away:.1,label:'moderate overdispersion'},
  {home:.2,away:.2,label:'strong overdispersion'},
  {home:.05,away:.1,label:'home mild / away moderate'},
  {home:.1,away:.05,label:'home moderate / away mild'},
  {home:.1,away:.2,label:'home moderate / away strong'},
  {home:.2,away:.1,label:'home strong / away moderate'}
 ].map(v=>({name:'Generalized Poisson '+v.label,family:'gpois',params:{deltaHome:v.home,deltaAway:v.away}})),
 ...[
  {home:.15,away:.15,label:'low volatility'},
  {home:.25,away:.25,label:'moderate volatility'},
  {home:.4,away:.4,label:'high volatility'},
  {home:.15,away:.25,label:'home low / away moderate'},
  {home:.25,away:.15,label:'home moderate / away low'},
  {home:.25,away:.4,label:'home moderate / away high'},
  {home:.4,away:.25,label:'home high / away moderate'}
 ].map(v=>({name:'Poisson-lognormal '+v.label,family:'pln',params:{sigmaHome:v.home,sigmaAway:v.away}})),
 {name:'Ensemble NB + ZIP equal',family:'ensemble-nb-zip',params:{}},
 {name:'Ensemble NB + calibrated Poisson equal',family:'ensemble-nb-cal',params:{}},
 {name:'Ensemble NB + Dixon-Coles equal',family:'ensemble-nb-dc',params:{}},
 {name:'Ensemble ZIP + calibrated Poisson equal',family:'ensemble-zip-cal',params:{}},
 {name:'Ensemble NB + ZIP + Dixon-Coles',family:'ensemble-nb-zip-dc',params:{}},
 {name:'Ensemble NB + ZIP + Kernel',family:'ensemble-nb-zip-kernel',params:{}},
 {name:'Ensemble NB + ZIP + Temperature',family:'ensemble-nb-zip-temperature',params:{}},
 {name:'Ensemble baseline + NB + ZIP + Kernel',family:'ensemble-four-way',params:{}},
 {name:'Ensemble NB + calibration + Dixon-Coles',family:'ensemble-nb-cal-dc',params:{}},
 ...[25,50,100].map(eta=>({name:'Adaptive prior-loss ensemble NB + ZIP + DC + calibration eta'+eta,family:'ensemble-adaptive',params:{eta}}))
];
const outcomes:any={};
for(const c of candidates)outcomes[c.name]={n:0,logLoss:0,top1:0,top3:0,top5:0,oneXtwoLogLoss:0,oneXtwoBrier:0,bttsBrier:0,over25Brier:0,perMatch:[] as number[],datedLosses:[] as {date:number;loss:number}[]};
const globalHistory:Rec[]=[];
const leagueHistory=new Map<string,Rec[]>();
for(const r of all){
  const date=Date.parse(r.matchDate);
  const local=leagueHistory.get(r.leagueSlug)??[];
  const localPrior=local.filter(x=>Date.parse(x.matchDate)<date);
  const globalPrior=globalHistory.filter(x=>Date.parse(x.matchDate)<date);
  const ls=makeStats(localPrior),gs=makeStats(globalPrior);
  const actualH=r.actualResult.homeGoals,actualA=r.actualResult.awayGoals;
  for(const c of candidates){
    let lh=r.adjustedPoisson.lambdaHome,la=r.adjustedPoisson.lambdaAway;
    let kind:'poisson'|'dc'|'nb'|'biv'|'zip'|'cmp'|'gpois'|'pln'='poisson',options:any={};
    const scale=c.params.scale??1;
    if(c.family==='dc'){kind='dc';options.rho=ls.dcRho*scale;}
    if(c.family==='global-dc'){kind='dc';options.rho=gs.dcRho*scale;}
    if(c.family==='calibration'){lh*=1+(ls.calibrationH-1)*scale;la*=1+(ls.calibrationA-1)*scale;}
    if(c.family==='nb'){
      kind='nb';
      const alphaH=ls.kHome>=99999?0:1/ls.kHome,alphaA=ls.kAway>=99999?0:1/ls.kAway;
      options.kHome=alphaH===0?100000:1/Math.max(.00001,alphaH*scale);
      options.kAway=alphaA===0?100000:1/Math.max(.00001,alphaA*scale);
    }
    if(c.family==='bivariate'){kind='biv';options.shared=ls.shared*scale;}
    if(c.family==='zip'){kind='zip';options.piHome=ls.zipHome*scale;options.piAway=ls.zipAway*scale;}
    if(c.family==='cmp'){kind='cmp';options.nuHome=c.params.nuHome;options.nuAway=c.params.nuAway;}
    if(c.family==='gpois'){kind='gpois';options.deltaHome=c.params.deltaHome;options.deltaAway=c.params.deltaAway;}
    if(c.family==='pln'){kind='pln';options.sigmaHome=c.params.sigmaHome;options.sigmaAway=c.params.sigmaAway;}
    if(c.family==='ew-calibration'){const rec=makeRecencyCalibration(localPrior,date,c.params.days);lh*=1+(rec.homeFactor-1)*scale;la*=1+(rec.awayFactor-1)*scale;}
    if(c.family==='calibrated-dc'){lh*=1+(ls.calibrationH-1)*scale;la*=1+(ls.calibrationA-1)*scale;kind='dc';options.rho=ls.dcRho*scale;}
    if(c.family==='dynamic-team-state'){
      const hs=estimateDynamicTeamState(globalPrior,String(r.homeTeamId),date,120);
      const as=estimateDynamicTeamState(globalPrior,String(r.awayTeamId),date,120);
      lh*=1+(hs.attack-1)*scale;
      lh*=1+(as.defenseLeak-1)*scale;
      la*=1+(as.attack-1)*scale;
      la*=1+(hs.defenseLeak-1)*scale;
    }
    if(c.family==='league-normalized-team'){
      const homeId=String(r.homeTeamId),awayId=String(r.awayTeamId);
      const hs=estimateLeagueNormalizedTeamState(localPrior,homeId,date,c.params.days,c.params.priorStrength);
      const as=estimateLeagueNormalizedTeamState(localPrior,awayId,date,c.params.days,c.params.priorStrength);
      lh*=1+(hs.attack-1)*scale;
      lh*=1+(as.defenseLeak-1)*scale;
      la*=1+(as.attack-1)*scale;
      la*=1+(hs.defenseLeak-1)*scale;
    }
    if(c.family==='dynamic-team-venue'){
      const homeId=String(r.homeTeamId),awayId=String(r.awayTeamId);
      const hs=estimateDynamicTeamState(globalPrior,homeId,date,120);
      const as=estimateDynamicTeamState(globalPrior,awayId,date,120);
      const hVenue=estimateDynamicTeamState(globalPrior.filter(x=>String(x.homeTeamId)===homeId),homeId,date,120);
      const aVenue=estimateDynamicTeamState(globalPrior.filter(x=>String(x.awayTeamId)===awayId),awayId,date,120);
      const hw=hVenue.effectiveN/(hVenue.effectiveN+8),aw=aVenue.effectiveN/(aVenue.effectiveN+8);
      const hAttack=hs.attack*(1-hw)+hVenue.attack*hw;
      const hLeak=hs.defenseLeak*(1-hw)+hVenue.defenseLeak*hw;
      const aAttack=as.attack*(1-aw)+aVenue.attack*aw;
      const aLeak=as.defenseLeak*(1-aw)+aVenue.defenseLeak*aw;
      lh*=1+(hAttack-1)*scale;
      lh*=1+(aLeak-1)*scale;
      la*=1+(aAttack-1)*scale;
      la*=1+(hLeak-1)*scale;
    }
    let d:Dist;
    if(c.family.startsWith('ensemble-')){
      const baseDist=buildDist(lh,la,'poisson');
      const nbDist=buildDist(lh,la,'nb',{kHome:ls.kHome>=99999?100000:ls.kHome,kAway:ls.kAway>=99999?100000:ls.kAway});
      const zipDist=buildDist(lh,la,'zip',{piHome:ls.zipHome,piAway:ls.zipAway});
      const calDist=buildDist(lh*(1+(ls.calibrationH-1)*.25),la*(1+(ls.calibrationA-1)*.25),'poisson');
      const dcDist=buildDist(lh,la,'dc',{rho:ls.dcRho*.25});
      const kernelDist=blendKernelScorelines(baseDist,localPrior,lh,la,.6,40);
      const temperatureDistn=temperatureDist(baseDist,estimateScoreTemperature(localPrior,.5));
      if(c.family==='ensemble-nb-zip')d=blendDistributions([nbDist,zipDist],[.5,.5]);
      else if(c.family==='ensemble-nb-cal')d=blendDistributions([nbDist,calDist],[.5,.5]);
      else if(c.family==='ensemble-nb-dc')d=blendDistributions([nbDist,dcDist],[.5,.5]);
      else if(c.family==='ensemble-zip-cal')d=blendDistributions([zipDist,calDist],[.5,.5]);
      else if(c.family==='ensemble-nb-zip-dc')d=blendDistributions([nbDist,zipDist,dcDist],[.34,.33,.33]);
      else if(c.family==='ensemble-nb-zip-kernel')d=blendDistributions([nbDist,zipDist,kernelDist],[.3,.3,.4]);
      else if(c.family==='ensemble-nb-zip-temperature')d=blendDistributions([nbDist,zipDist,temperatureDistn],[.3,.3,.4]);
      else if(c.family==='ensemble-four-way')d=blendDistributions([baseDist,nbDist,zipDist,kernelDist],[.25,.25,.25,.25]);
      else if(c.family==='ensemble-adaptive'){
        const expertNames=['Negative-binomial score marginals x1','Zero-inflated Poisson marginals x1','Rolling league Dixon-Coles x0.25','League goal-rate calibration x0.25'];
        const expertDists=[nbDist,zipDist,dcDist,calDist];
        const recentLosses=expertNames.map(name=>outcomes[name].datedLosses.filter((entry:{date:number;loss:number})=>entry.date<date).slice(-120).map((entry:{date:number;loss:number})=>entry.loss));
        const means=recentLosses.map(xs=>xs.length>=30?xs.reduce((sum:number,x:number)=>sum+x,0)/xs.length:3.15);
        const minLoss=Math.min(...means),rawWeights=means.map(loss=>Math.exp(-c.params.eta*(loss-minLoss)));
        const weightTotal=rawWeights.reduce((sum:number,x:number)=>sum+x,0);
        const adaptiveWeights=rawWeights.map((weight:number)=>weight/Math.max(1e-12,weightTotal));
        d=blendDistributions(expertDists,adaptiveWeights);
      }
      else d=blendDistributions([nbDist,calDist,dcDist],[.34,.33,.33]);
    }else{
      d=buildDist(lh,la,kind,options);
      if(c.family==='kernel-scoreline')d=blendKernelScorelines(d,localPrior,lh,la,c.params.bandwidth,c.params.priorStrength);
      if(c.family==='temperature')d=temperatureDist(d,estimateScoreTemperature(localPrior,c.params.strength));
    }
    const probability=clamp(d.grid[actualH]?.[actualA]??1e-12);
    const loss=-Math.log(probability);
    const m=outcomes[c.name];m.n++;m.logLoss+=loss;m.perMatch.push(loss);m.datedLosses.push({date,loss});
    const actual=actualH+','+actualA,ranked=d.top.map(x=>x.h+','+x.a);
    if(ranked[0]===actual)m.top1++;if(ranked.slice(0,3).includes(actual))m.top3++;if(ranked.slice(0,5).includes(actual))m.top5++;
    const probs=[d.homeWin,d.draw,d.awayWin],actualIndex=actualH>actualA?0:actualH===actualA?1:2;
    m.oneXtwoLogLoss-=Math.log(clamp(probs[actualIndex]));
    m.oneXtwoBrier+=probs.reduce((s,p,i)=>s+(p-(i===actualIndex?1:0))**2,0);
    const bttsActual=actualH>0&&actualA>0?1:0,overActual=actualH+actualA>2.5?1:0;
    m.bttsBrier+=(d.btts-bttsActual)**2;m.over25Brier+=(d.over25-overActual)**2;
  }
  local.push(r);leagueHistory.set(r.leagueSlug,local);globalHistory.push(r);
}
const baseline=outcomes[candidates[0].name];
const results=candidates.map(c=>{
  const m=outcomes[c.name],n=m.n||1;
  const mean=m.logLoss/n,baseMean=baseline.logLoss/Math.max(1,baseline.n);
  const deltas=baseline.perMatch.map((x:number,i:number)=>x-m.perMatch[i]);
  const delta=deltas.reduce((s:number,x:number)=>s+x,0)/Math.max(1,n);
  const variance=deltas.reduce((s:number,x:number)=>s+(x-delta)**2,0)/Math.max(1,n-1);
  const se=Math.sqrt(variance/Math.max(1,n));
  const top3=100*m.top3/n,top5=100*m.top5/n;
  const baseTop3=100*baseline.top3/Math.max(1,baseline.n),baseTop5=100*baseline.top5/Math.max(1,baseline.n);
  const improvementPct=100*(baseMean-mean)/Math.max(.000001,baseMean);
  return {model:c.name,family:c.family,n,exactScoreLogLoss:Number(mean.toFixed(6)),exactScoreLogLossImprovementPct:Number(improvementPct.toFixed(3)),exactTop1Pct:Number((100*m.top1/n).toFixed(3)),exactTop3Pct:Number(top3.toFixed(3)),exactTop5Pct:Number(top5.toFixed(3)),top3DeltaPct:Number((top3-baseTop3).toFixed(3)),top5DeltaPct:Number((top5-baseTop5).toFixed(3)),oneXtwoLogLoss:Number((m.oneXtwoLogLoss/n).toFixed(6)),oneXtwoBrier:Number((m.oneXtwoBrier/n).toFixed(6)),bttsBrier:Number((m.bttsBrier/n).toFixed(6)),over25Brier:Number((m.over25Brier/n).toFixed(6)),pairedLogLossImprovement:Number(delta.toFixed(6)),paired95CI:[Number((delta-1.96*se).toFixed(6)),Number((delta+1.96*se).toFixed(6))],meetsFivePercentTarget:improvementPct>=5&&top3>=baseTop3&&top5>=baseTop5&&m.oneXtwoBrier/n<=baseline.oneXtwoBrier/baseline.n*1.005};
});
results.sort((a,b)=>b.exactScoreLogLossImprovementPct-a.exactScoreLogLossImprovementPct);
const winner=results.find(x=>x.model!=='Current app adjustedPoisson'&&x.meetsFivePercentTarget)??null;
const report={
 generatedAt:new Date().toISOString(),
 protocol:'All scored fixtures are strictly out-of-sample walk-forward predictions produced before their actual result. Every learned correction is recalibrated using only fixtures in the same league (or global pool) with kickoff strictly earlier than the target. No random split and no future labels. Identical adjustedPoisson lambdas are used for the unmodified baseline. Frozen ESPN response replay guarantees identical inputs across candidate models.',
 snapshot:{espnResponses:saved.size,uniqueFixtures:all.length,scoredTestFixtures:baseline.n,leagueCount:new Set(all.map(x=>x.leagueSlug)).size},
 baseline:results.find(x=>x.model==='Current app adjustedPoisson'),
 candidates:results.filter(x=>x.model!=='Current app adjustedPoisson'),
 winner,
 stoppingRule:'Stop only if a candidate improves exact-score log loss by at least 5% relative to the current app, does not reduce Exact Top 3 or Top 5, and does not worsen 1X2 Brier by more than 0.5%. Otherwise continue with a new formula family / parameter round.',
 nextRoundRequired:!winner
};
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/poisson-formula-tournament-report.json',JSON.stringify(report,null,2));
await writeFile('artifacts/poisson-formula-tournament-frozen-snapshot.json',JSON.stringify({capturedAt:report.generatedAt,responses:Object.fromEntries(saved)},null,2));
console.log('[POISSON_FORMULA_TOURNAMENT_FINAL]',JSON.stringify(report,null,2));
