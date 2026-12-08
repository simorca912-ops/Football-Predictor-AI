import { mkdir, readFile, writeFile, open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { binaryForecastMetrics, threeWayForecastMetrics, chronologicalPartitions, pairedBootstrapDifference, holmAdjust } from '../src/shared/forecastEvaluation.ts';
import { dixonColesTau } from '../src/shared/dixonColes.ts';
import { assertExploratory933Isolation } from '../src/shared/holdoutCohortGuard.ts';
import { applyBinaryTemperature, applyThreeWayTemperature, fitBinaryTemperature, fitThreeWayTemperature } from '../src/shared/auditMarketCalibration.ts';
import { applyPlattCalibrator, fitPlattCalibrator } from '../src/shared/probabilityCalibration.ts';
import { applyBetaCalibrator, fitBetaCalibrator } from '../src/shared/auditBetaCalibration.ts';

type Fixture = {
  fixtureId: string; matchDate: string; kickoffUtc: string; league: string;
  homeTeamId: string; awayTeamId: string; homeTeam: string; awayTeam: string;
  lambdaHome: number; lambdaAway: number; actualHomeGoals: number; actualAwayGoals: number;
  xgHome?: number; xgAway?: number; xgCapturedAt?: string;
  predictionCapturedAt: string; preKickoffSnapshotHash: string; sourceCohort: 'prospective-v1'|'exploratory-933';
  walkForwardAsOf?: boolean; historyCutoffUtc?: string;
  oddsHome?: number; oddsDraw?: number; oddsAway?: number; oddsCapturedAt?: string;
  fairProbHome?: number; fairProbDraw?: number; fairProbAway?: number; teamsReversedAfterLogging?: boolean;
};
type Cell = { h:number; a:number; p:number };
type Forecast = { grid:number[][]; p1x2:[number,number,number]; over25:number; btts:number };
type ModelName = 'Poisson'|'Temperature'|'TemperatureMarkets'|'PlattMarkets'|'NBMarketPlatt'|'BetaMarkets'|'NBBetaMarkets'|'MarketBlendTuned'|'LeagueTemperature'|'LeagueElo'|'Isotonic'|'Ensemble50'|'EnsembleTuned'|'TimeDecayShrinkage'|'DixonColesTime'|'BivariatePoisson'|'Elo'|'NegativeBinomial'|'NBOver25Tuned'|'NBBttsTuned'|'NBMarketIsotonic'|'NBMarketTemperature'|'PoissonLognormal'|'ZeroInflatedPoisson'|'GeneralizedPoisson';
const MODEL_NAMES: ModelName[] = ['Poisson','Temperature','TemperatureMarkets','PlattMarkets','NBMarketPlatt','BetaMarkets','NBBetaMarkets','MarketBlendTuned','LeagueTemperature','LeagueElo','Isotonic','Ensemble50','EnsembleTuned','TimeDecayShrinkage','DixonColesTime','BivariatePoisson','Elo','NegativeBinomial','NBOver25Tuned','NBBttsTuned','NBMarketIsotonic','NBMarketTemperature','PoissonLognormal','ZeroInflatedPoisson','GeneralizedPoisson'];
const EPS=1e-12, PREREGISTERED_AT_UTC='2026-12-07T22:55:41Z', clamp=(x:number)=>Math.max(EPS,Math.min(1-EPS,x));
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const poisson=(k:number,l:number)=>{let f=1;for(let i=2;i<=k;i++)f*=i;return Math.exp(-l)*Math.pow(l,k)/f;};
function summarize(grid:number[][]):Forecast{
 let h=0,d=0,a=0,o=0,b=0;for(let i=0;i<grid.length;i++)for(let j=0;j<grid[i].length;j++){const p=grid[i][j];if(i>j)h+=p;else if(i===j)d+=p;else a+=p;if(i+j>=3)o+=p;if(i>0&&j>0)b+=p;}
 return {grid,p1x2:[h,d,a],over25:o,btts:b};
}
function normalize(grid:number[][]):number[][]{const z=grid.flat().reduce((s,x)=>s+x,0);if(!(z>0))throw Error('Zero probability mass');return grid.map(r=>r.map(x=>x/z));}
function poissonForecast(lh:number,la:number,rho=0,shared=0,temp=1):Forecast{
 lh=Math.max(.05,Math.min(6,lh));la=Math.max(.05,Math.min(6,la));shared=Math.max(0,Math.min(Math.min(lh,la)*.4,shared));
 const max=18,grid=Array.from({length:max+1},()=>Array(max+1).fill(0));
 for(let h=0;h<=max;h++)for(let a=0;a<=max;a++){
  let p=0;
  if(shared>0){for(let k=0;k<=Math.min(h,a);k++)p+=poisson(h-k,lh-shared)*poisson(a-k,la-shared)*poisson(k,shared);}
  else p=poisson(h,lh)*poisson(a,la);
  if(rho!==0){const tau=h===0&&a===0?1-lh*la*rho:h===0&&a===1?1+lh*rho:h===1&&a===0?1+la*rho:h===1&&a===1?1-rho:1;p*=Math.max(.05,tau);}
  grid[h][a]=p;
 }
 let out=normalize(grid);
 if(temp!==1)out=normalize(out.map(r=>r.map(p=>Math.pow(Math.max(EPS,p),1/temp))));
 return summarize(out);
}
function oddsAdjust(f:Forecast,r:Fixture):Forecast|null{
 if(!r.oddsCapturedAt||!Number.isFinite(Date.parse(r.oddsCapturedAt))||Date.parse(r.oddsCapturedAt)>=Date.parse(r.kickoffUtc))return null;
 let market:number[];
 const fair=[r.fairProbHome,r.fairProbDraw,r.fairProbAway];
 if(fair.every(x=>Number.isFinite(x)&&Number(x)>=0&&Number(x)<=1)&&Math.abs(fair.reduce<number>((s,x)=>s+Number(x),0)-1)<=1e-4){
  // TipsAudit fair probabilities are already de-vigged. Never remove margin twice.
  market=fair.map(Number);
 }else{
  const prices=[r.oddsHome,r.oddsDraw,r.oddsAway];
  if(!prices.every(x=>Number.isFinite(x)&&Number(x)>1))return null;
  const raw=prices.map(x=>1/Number(x)),z=raw.reduce((s,x)=>s+x,0);
  if(!(z>0))return null;
  market=raw.map(x=>x/z);
 }
 const groups=[0,1,2].map(k=>{let s=0;for(let h=0;h<f.grid.length;h++)for(let a=0;a<f.grid.length;a++)if((h>a?0:h===a?1:2)===k)s+=f.grid[h][a];return s;});
 const grid=f.grid.map((row,h)=>row.map((p,a)=>{const k=h>a?0:h===a?1:2;return p*(.5+.5*market[k]/Math.max(EPS,groups[k]));}));
 return summarize(normalize(grid));
}
function teamCorrection(prior:Fixture[],team:string,target:string,mode:'attack'|'defense',halfLifeDays=180,shrinkPrior=30){
 let obs=0,exp=0,w=0,w2=0;const t=Date.parse(target);
 for(const r of prior){
  if(r.matchDate.slice(0,10)>=target.slice(0,10))continue;
  const home=r.homeTeamId===team,away=r.awayTeamId===team;if(!home&&!away)continue;
  const age=Math.max(0,t-Date.parse(r.kickoffUtc)),weight=Math.pow(.5,age/(halfLifeDays*86400000));
  const goalsObserved=mode==='attack'?(home?r.actualHomeGoals:r.actualAwayGoals):(home?r.actualAwayGoals:r.actualHomeGoals);
  const goalsExpected=mode==='attack'?(home?r.lambdaHome:r.lambdaAway):(home?r.lambdaAway:r.lambdaHome);
  obs+=weight*goalsObserved;exp+=weight*goalsExpected;w+=weight;w2+=weight*weight;
 }
 const n=w*w/Math.max(EPS,w2),shrink=n/(n+shrinkPrior);return Math.max(.85,Math.min(1.15,1+shrink*(obs/Math.max(EPS,exp)-1)));
}
function rhoEstimate(prior:Fixture[],target:string,halfLifeDays=180,shrinkPrior=100){
 const rows=prior.filter(r=>r.matchDate.slice(0,10)<target.slice(0,10)&&r.actualHomeGoals<=1&&r.actualAwayGoals<=1);
 if(rows.length<20)return 0;
 const targetTime=Date.parse(target);
 const weighted=rows.map(r=>({r,w:Math.pow(.5,Math.max(0,targetTime-Date.parse(r.kickoffUtc))/(halfLifeDays*86400000))}));
 let bestRho=0,bestLikelihood=Number.NEGATIVE_INFINITY;
 for(let step=-120;step<=120;step++){
  const rho=step/1000;let likelihood=0,valid=true;
  for(const {r,w} of weighted){const tau=dixonColesTau(r.actualHomeGoals,r.actualAwayGoals,r.lambdaHome,r.lambdaAway,rho);if(!(tau>0)||!Number.isFinite(tau)){valid=false;break;}likelihood+=w*Math.log(tau);}
  if(valid&&likelihood>bestLikelihood){bestLikelihood=likelihood;bestRho=rho;}
 }
 const weightSum=weighted.reduce((sum,x)=>sum+x.w,0),shrink=weightSum/(weightSum+shrinkPrior);
 return Math.max(-.12,Math.min(.12,bestRho*shrink));
}
function sharedEstimate(prior:Fixture[],target:string,shrinkPrior=100,minHistory=40,maxShared=.45){
 if(prior.length<minHistory)return 0;const xs=prior.filter(r=>r.matchDate.slice(0,10)<target.slice(0,10));if(xs.length<minHistory)return 0;
 const mh=xs.reduce((s,r)=>s+r.actualHomeGoals-r.lambdaHome,0)/xs.length,ma=xs.reduce((s,r)=>s+r.actualAwayGoals-r.lambdaAway,0)/xs.length;
 const cov=xs.reduce((s,r)=>s+(r.actualHomeGoals-r.lambdaHome-mh)*(r.actualAwayGoals-r.lambdaAway-ma),0)/(xs.length-1);
 return Math.max(0,Math.min(maxShared,cov*xs.length/(xs.length+shrinkPrior)));
}
function logLossScore(f:Forecast,r:Fixture){return -Math.log(clamp(f.grid[r.actualHomeGoals]?.[r.actualAwayGoals]??EPS));}
function temperatureFit(rows:Fixture[],base:Map<string,Forecast>){
 let best=1,bestLoss=Infinity;for(let t=.7;t<=1.501;t+=.05){let loss=0;for(const r of rows){const f=base.get(r.fixtureId)!;const g=normalize(f.grid.map(row=>row.map(p=>Math.pow(Math.max(EPS,p),1/t))));loss-=Math.log(clamp(g[r.actualHomeGoals]?.[r.actualAwayGoals]??EPS));}if(loss<bestLoss){bestLoss=loss;best=Number(t.toFixed(2));}}return best;
}
function fitMarketBinaryTemperature(rows:Fixture[],base:Map<string,Forecast>,market:'over25'|'btts'){
 return fitBinaryTemperature(rows.map(r=>{const f=base.get(r.fixtureId)!;return {probability:f[market],outcome:((market==='over25'?(r.actualHomeGoals+r.actualAwayGoals>=3):(r.actualHomeGoals>0&&r.actualAwayGoals>0))?1:0) as 0|1};}));
}
function fitMarketThreeWayTemperature(rows:Fixture[],base:Map<string,Forecast>){
 return fitThreeWayTemperature(rows.map(r=>({probabilities:base.get(r.fixtureId)!.p1x2,outcome:outcome(base.get(r.fixtureId)!,r) as 0|1|2})));
}
function isotonicFit(points:{p:number;y:number}[]){
 const sorted=[...points].sort((a,b)=>a.p-b.p);const blocks:{lo:number;hi:number;sum:number;n:number}[]=[];
 for(const x of sorted){blocks.push({lo:x.p,hi:x.p,sum:x.y,n:1});while(blocks.length>1){const b=blocks[blocks.length-1],a=blocks[blocks.length-2];if(a.sum/a.n<=b.sum/b.n)break;a.hi=b.hi;a.sum+=b.sum;a.n+=b.n;blocks.pop();}}
 return (p:number)=>{const b=blocks.find(x=>p>=x.lo&&p<=x.hi)??(p<blocks[0].lo?blocks[0]:blocks[blocks.length-1]);return b.sum/b.n;};
}
function negativeBinomialPmf(k:number,mean:number,shape=8){let p=Math.pow(shape/(shape+mean),shape);for(let n=0;n<k;n++)p*=((n+shape)/(n+1))*(mean/(shape+mean));return p;}
function negativeBinomialForecast(lh:number,la:number,shape=8):Forecast{
 const grid=Array.from({length:19},(_,h)=>Array.from({length:19},(_,a)=>negativeBinomialPmf(h,lh,shape)*negativeBinomialPmf(a,la,shape)));
 return summarize(normalize(grid));
}
function zeroInflatedPmf(k:number,mean:number,pi=.08){const z=Math.max(0,Math.min(.25,pi)),base=poisson(k,mean/Math.max(.75,1-z));return k===0?z+(1-z)*base:(1-z)*base;}
function zeroInflatedForecast(lh:number,la:number,pi=.08):Forecast{
 const grid=Array.from({length:19},(_,h)=>Array.from({length:19},(_,a)=>zeroInflatedPmf(h,lh,pi)*zeroInflatedPmf(a,la,pi)));
 return summarize(normalize(grid));
}
function generalizedPoissonPmf(k:number,mean:number,delta=.08){
 const lambda=mean*(1-delta);if(k===0)return Math.exp(-lambda);
 let fact=1;for(let i=2;i<=k;i++)fact*=i;
 const base=lambda+delta*k;if(!(base>0))return 0;
 return lambda*Math.pow(base,k-1)*Math.exp(-lambda-delta*k)/fact;
}
function generalizedPoissonForecast(lh:number,la:number,delta=.08):Forecast{
 const grid=Array.from({length:19},(_,h)=>Array.from({length:19},(_,a)=>generalizedPoissonPmf(h,lh,delta)*generalizedPoissonPmf(a,la,delta)));
 return summarize(normalize(grid));
}
function poissonLognormalForecast(lh:number,la:number,sigma=.35):Forecast{
 const nodes=[-2,-1,0,1,2],weights=[.0545,.2442,.4026,.2442,.0545],z=weights.reduce((a,b)=>a+b,0);
 const rates=(mean:number)=>nodes.map((node,i)=>({rate:mean*Math.exp(sigma*node-.5*sigma*sigma)/(weights.reduce((sum,w,j)=>sum+w*Math.exp(sigma*nodes[j]-.5*sigma*sigma),0)/z),weight:weights[i]/z}));
 const ph=rates(lh),pa=rates(la);
 const pmf=(k:number,mean:number)=>{let f=1;for(let i=2;i<=k;i++)f*=i;return Math.exp(-mean)*Math.pow(mean,k)/f;};
 const grid=Array.from({length:19},(_,h)=>Array.from({length:19},(_,a)=>ph.reduce((sum,x)=>sum+x.weight*pmf(h,x.rate),0)*pa.reduce((sum,x)=>sum+x.weight*pmf(a,x.rate),0)));
 return summarize(normalize(grid));
}
function eloAdjustedForecast(prior:Fixture[],r:Fixture,kFactor=20,homeAdvantage=55,scale=400,goalFactorScale=.18):Forecast{
 const ratings=new Map<string,number>(),rating=(id:string)=>ratings.get(id)??1500;
 const chronological=[...prior].filter(x=>x.matchDate.slice(0,10)<r.matchDate.slice(0,10)).sort((a,b)=>Date.parse(a.kickoffUtc)-Date.parse(b.kickoffUtc));
 for(const x of chronological){
  const rh=rating(x.homeTeamId),ra=rating(x.awayTeamId),expected=1/(1+Math.pow(10,-((rh+homeAdvantage)-ra)/scale));
  const actual=x.actualHomeGoals>x.actualAwayGoals?1:(x.actualHomeGoals===x.actualAwayGoals?0.5:0);
  const goalFactor=Math.log1p(Math.abs(x.actualHomeGoals-x.actualAwayGoals))*goalFactorScale+1;
  ratings.set(x.homeTeamId,rh+kFactor*goalFactor*(actual-expected));
  ratings.set(x.awayTeamId,ra-kFactor*goalFactor*(actual-expected));
 }
 const diff=rating(r.homeTeamId)+55-rating(r.awayTeamId),factor=Math.max(.78,Math.min(1.28,Math.exp(diff/(scale*2))));
 return poissonForecast(r.lambdaHome*factor,r.lambdaAway/factor);
}
function estimateLeagueHomeAdvantage(prior:Fixture[],league:string,target:string,shrinkPrior=40,scale=80){
 const xs=prior.filter(r=>r.matchDate.slice(0,10)<target.slice(0,10));
 if(!xs.length)return 55;
 const globalMean=xs.reduce((sum,r)=>sum+r.actualHomeGoals-r.actualAwayGoals,0)/xs.length;
 const local=xs.filter(r=>r.league===league);
 if(!local.length)return Math.max(25,Math.min(85,55+scale*(globalMean-.25)));
 const localMean=local.reduce((sum,r)=>sum+r.actualHomeGoals-r.actualAwayGoals,0)/local.length;
 const weight=local.length/(local.length+shrinkPrior),blended=globalMean*(1-weight)+localMean*weight;
 return Math.max(25,Math.min(85,55+scale*(blended-.25)));
}
function xgAdjustedForecast(r:Fixture):Forecast|null{
 if(!Number.isFinite(r.xgHome)||!Number.isFinite(r.xgAway)||!r.xgCapturedAt||Date.parse(r.xgCapturedAt)>=Date.parse(r.kickoffUtc))return null;
 return poissonForecast(.6*r.lambdaHome+.4*Number(r.xgHome),.6*r.lambdaAway+.4*Number(r.xgAway));
}
function outcome(f:Forecast,r:Fixture){return r.actualHomeGoals>r.actualAwayGoals?0:r.actualHomeGoals===r.actualAwayGoals?1:2;}
function metrics(rows:Fixture[],forecasts:Forecast[]){
 const three=rows.map((r,i)=>({probabilities:forecasts[i].p1x2,actual:outcome(forecasts[i],r) as 0|1|2}));
 const over=rows.map((r,i)=>({probability:forecasts[i].over25,actual:(r.actualHomeGoals+r.actualAwayGoals>=3?1:0) as 0|1}));
 const btts=rows.map((r,i)=>({probability:forecasts[i].btts,actual:(r.actualHomeGoals>0&&r.actualAwayGoals>0?1:0) as 0|1}));
 const exact=rows.map((r,i)=>-Math.log(clamp(forecasts[i].grid[r.actualHomeGoals]?.[r.actualAwayGoals]??EPS)));
 const exactBrier=rows.map((r,i)=>{let score=0;for(let h=0;h<forecasts[i].grid.length;h++)for(let a=0;a<forecasts[i].grid[h].length;a++)score+=(forecasts[i].grid[h][a]-((h===r.actualHomeGoals&&a===r.actualAwayGoals)?1:0))**2;return score;});
 const exactAccuracy=rows.map((r,i)=>{let bestH=0,bestA=0,bestP=-1;for(let h=0;h<forecasts[i].grid.length;h++)for(let a=0;a<forecasts[i].grid[h].length;a++)if(forecasts[i].grid[h][a]>bestP){bestP=forecasts[i].grid[h][a];bestH=h;bestA=a;}return bestH===r.actualHomeGoals&&bestA===r.actualAwayGoals?0:1;});
 const oneXtwoLoss=three.map(x=>-Math.log(clamp(x.probabilities[x.actual])));
 const oneXtwoBrier=three.map(x=>x.probabilities.reduce((sum,p,i)=>sum+(p-(i===x.actual?1:0))**2,0));
 const oneXtwoRps=three.map(x=>{const c0=x.probabilities[0]-(x.actual<=0?1:0),c1=x.probabilities[0]+x.probabilities[1]-(x.actual<=1?1:0);return (c0*c0+c1*c1)/2;});
 const oneXtwoAccuracy=three.map(x=>x.probabilities.indexOf(Math.max(...x.probabilities))===x.actual?0:1);
 const overLoss=over.map(x=>-(x.actual?Math.log(clamp(x.probability)):Math.log(clamp(1-x.probability))));
 const overBrier=over.map(x=>(x.probability-x.actual)**2),overAccuracy=over.map(x=>(x.probability>=.5?1:0)===x.actual?0:1);
 const bttsLoss=btts.map(x=>-(x.actual?Math.log(clamp(x.probability)):Math.log(clamp(1-x.probability))));
 const bttsBrier=btts.map(x=>(x.probability-x.actual)**2),bttsAccuracy=btts.map(x=>(x.probability>=.5?1:0)===x.actual?0:1);
 return {
  oneXtwo:threeWayForecastMetrics(three),over25:binaryForecastMetrics(over),btts:binaryForecastMetrics(btts),
  exactScore:{n:exact.length,logLoss:exact.reduce((sum,x)=>sum+x,0)/exact.length,brier:exactBrier.reduce((sum,x)=>sum+x,0)/exactBrier.length,accuracy:1-exactAccuracy.reduce<number>((sum,x)=>sum+x,0)/exactAccuracy.length},
  losses:{
   oneXtwo:{logLoss:oneXtwoLoss,brier:oneXtwoBrier,rps:oneXtwoRps,accuracy:oneXtwoAccuracy},
   over25:{logLoss:overLoss,brier:overBrier,accuracy:overAccuracy},
   btts:{logLoss:bttsLoss,brier:bttsBrier,accuracy:bttsAccuracy},
   exactScore:{logLoss:exact,brier:exactBrier,accuracy:exactAccuracy}
  }
 }; 
}
function bootstrap(a:number[],b:number[]){return pairedBootstrapDifference(a,b,{replicates:10000,seed:20261207});}
function marketLossVector(f:Forecast,r:Fixture):number[]{
 const outcomeIndex=r.actualHomeGoals>r.actualAwayGoals?0:r.actualHomeGoals===r.actualAwayGoals?1:2;
 const over=r.actualHomeGoals+r.actualAwayGoals>=3,btts=r.actualHomeGoals>0&&r.actualAwayGoals>0;
 return [
  -Math.log(clamp(f.p1x2[outcomeIndex])),
  -(over?Math.log(clamp(f.over25)):Math.log(clamp(1-f.over25))),
  -(btts?Math.log(clamp(f.btts)):Math.log(clamp(1-f.btts))),
  -Math.log(clamp(f.grid[r.actualHomeGoals]?.[r.actualAwayGoals]??EPS))
 ];
}
function normalizedFourMarketLoss(rows:Fixture[],forecastMap:Map<string,Forecast>,baselineMeans:number[]):number{
 const sums=[0,0,0,0];
 for(const r of rows){const f=forecastMap.get(r.fixtureId)!;const losses=marketLossVector(f,r);for(let i=0;i<4;i++)sums[i]+=losses[i];}
 return sums.reduce((sum,total,i)=>sum+(total/rows.length)/Math.max(EPS,baselineMeans[i]),0)/4;
}
function mainReport(rows:Fixture[],part:{tuning:Fixture[];calibration:Fixture[];validation:Fixture[];holdout:Fixture[]},openHoldout:boolean,cycle=1){
 const sorted=[...rows].sort((a,b)=>Date.parse(a.kickoffUtc)-Date.parse(b.kickoffUtc));
 const tuningIds=new Set(part.tuning.map(r=>r.fixtureId));
 const tuningEnd=part.tuning.reduce((max,r)=>r.matchDate.slice(0,10)>max?r.matchDate.slice(0,10):max,'0000-00-00');
 const tuningBaseline=part.tuning.map(r=>marketLossVector(poissonForecast(r.lambdaHome,r.lambdaAway),r));
 const tuningBaselineMeans=[0,1,2,3].map(i=>tuningBaseline.reduce((sum,v)=>sum+v[i],0)/part.tuning.length);
 const selectDistributionParameter=<T,>(grid:T[],build:(r:Fixture,p:T)=>Forecast):T=>{
  let selected=grid[0],bestLoss=Infinity;
  for(const parameter of grid){
   const candidateMap=new Map<string,Forecast>();
   for(const r of part.tuning)candidateMap.set(r.fixtureId,build(r,parameter));
   const loss=normalizedFourMarketLoss(part.tuning,candidateMap,tuningBaselineMeans);
   if(loss<bestLoss){bestLoss=loss;selected=parameter;}
  }
  return selected;
 };
 const distributionHyperparameters=cycle>=3?{
  negativeBinomialShape:selectDistributionParameter([3,4,6,8,12,16,24],(r,p)=>negativeBinomialForecast(r.lambdaHome,r.lambdaAway,p)),
  poissonLognormalSigma:selectDistributionParameter([.15,.25,.35,.45,.55],(r,p)=>poissonLognormalForecast(r.lambdaHome,r.lambdaAway,p)),
  zeroInflationPi:selectDistributionParameter([.02,.05,.08,.12,.16,.20],(r,p)=>zeroInflatedForecast(r.lambdaHome,r.lambdaAway,p)),
  generalizedPoissonDelta:selectDistributionParameter([0,.04,.08,.12,.16],(r,p)=>generalizedPoissonForecast(r.lambdaHome,r.lambdaAway,p))
 }:{negativeBinomialShape:8,poissonLognormalSigma:.35,zeroInflationPi:.08,generalizedPoissonDelta:.08};
 const selectNBMarketShape=(market:'over25'|'btts')=>{
  let selected=3,bestLoss=Infinity;
  for(const shape of [3,4,6,8,12,16,24]){
   let loss=0;
   for(const r of part.tuning){
    const f=negativeBinomialForecast(r.lambdaHome,r.lambdaAway,shape),p=clamp(f[market]);
    const y=market==='over25'?(r.actualHomeGoals+r.actualAwayGoals>=3):(r.actualHomeGoals>0&&r.actualAwayGoals>0);
    loss-=y?Math.log(p):Math.log(1-p);
   }
   loss/=part.tuning.length;
   if(loss<bestLoss){bestLoss=loss;selected=shape;}
  }
  return selected;
 };
 const nbMarketShapes=cycle>=7?{over25:selectNBMarketShape('over25'),btts:selectNBMarketShape('btts')}:{over25:distributionHyperparameters.negativeBinomialShape,btts:distributionHyperparameters.negativeBinomialShape};
 const selectHistoricalParameter=<T,>(grid:T[],build:(prior:Fixture[],r:Fixture,p:T)=>Forecast):T=>{
  let selected=grid[0],bestLoss=Infinity;
  for(const parameter of grid){
   const candidateMap=new Map<string,Forecast>(),history:Fixture[]=[];
   for(const r of sorted){
    if(r.matchDate.slice(0,10)>tuningEnd)break;
    const prior=history.filter(x=>x.matchDate.slice(0,10)<r.matchDate.slice(0,10));
    if(tuningIds.has(r.fixtureId))candidateMap.set(r.fixtureId,build(prior,r,parameter));
    history.push(r);
   }
   const loss=normalizedFourMarketLoss(part.tuning,candidateMap,tuningBaselineMeans);
   if(loss<bestLoss){bestLoss=loss;selected=parameter;}
  }
  return selected;
 };
 const historicalHyperparameters=cycle>=4?{
  timeDecay:selectHistoricalParameter(Array.from([60,90,120,180,270,365]).flatMap(halfLife=>[10,20,30,50].map(shrinkPrior=>({halfLife,shrinkPrior}))),
   (prior,r,p)=>{const ha=teamCorrection(prior,r.homeTeamId,r.matchDate,'attack',p.halfLife,p.shrinkPrior),hd=teamCorrection(prior,r.homeTeamId,r.matchDate,'defense',p.halfLife,p.shrinkPrior),aa=teamCorrection(prior,r.awayTeamId,r.matchDate,'attack',p.halfLife,p.shrinkPrior),ad=teamCorrection(prior,r.awayTeamId,r.matchDate,'defense',p.halfLife,p.shrinkPrior);return poissonForecast(r.lambdaHome*ha*ad,r.lambdaAway*aa*hd);}),
  dixonColes:selectHistoricalParameter([60,90,180,365].flatMap(halfLife=>[50,100,200].map(shrinkPrior=>({halfLife,shrinkPrior}))),
   (prior,r,p)=>poissonForecast(r.lambdaHome,r.lambdaAway,rhoEstimate(prior,r.matchDate,p.halfLife,p.shrinkPrior))),
  bivariate:selectHistoricalParameter([25,50,100,200].flatMap(shrinkPrior=>[.25,.45,.65].map(maxShared=>({shrinkPrior,maxShared}))),
   (prior,r,p)=>poissonForecast(r.lambdaHome,r.lambdaAway,0,sharedEstimate(prior,r.matchDate,p.shrinkPrior,40,p.maxShared))),
  elo:selectHistoricalParameter([10,15,20,25,30].flatMap(k=>[35,55,75].flatMap(homeAdvantage=>[400,600].map(scale=>({k,homeAdvantage,scale,goalFactorScale:.18})))),
   (prior,r,p)=>eloAdjustedForecast(prior,r,p.k,p.homeAdvantage,p.scale,p.goalFactorScale))
 }:{
  timeDecay:{halfLife:180,shrinkPrior:30},dixonColes:{halfLife:180,shrinkPrior:100},
  bivariate:{shrinkPrior:100,maxShared:.45},elo:{k:20,homeAdvantage:55,scale:400,goalFactorScale:.18}
 };
 const leagueEloHyperparameters=cycle>=6?selectHistoricalParameter(
  [20,40,80,120].flatMap(shrinkPrior=>[40,60,80,100].map(scale=>({shrinkPrior,scale}))),
  (prior,r,p)=>eloAdjustedForecast(prior,r,historicalHyperparameters.elo.k,estimateLeagueHomeAdvantage(prior,r.league,r.matchDate,p.shrinkPrior,p.scale),historicalHyperparameters.elo.scale)
 ):{shrinkPrior:40,scale:80};
 const tunedHyperparameters={...distributionHyperparameters,negativeBinomialOver25Shape:nbMarketShapes.over25,negativeBinomialBttsShape:nbMarketShapes.btts,...{leagueTemperatureShrinkPrior:100,
  timeDecayHalfLifeDays:historicalHyperparameters.timeDecay.halfLife,timeDecayShrinkPrior:historicalHyperparameters.timeDecay.shrinkPrior,
  dixonColesHalfLifeDays:historicalHyperparameters.dixonColes.halfLife,dixonColesShrinkPrior:historicalHyperparameters.dixonColes.shrinkPrior,
  bivariateShrinkPrior:historicalHyperparameters.bivariate.shrinkPrior,bivariateMaxShared:historicalHyperparameters.bivariate.maxShared,
  eloK:historicalHyperparameters.elo.k,eloHomeAdvantage:historicalHyperparameters.elo.homeAdvantage,eloScale:historicalHyperparameters.elo.scale,
  leagueEloShrinkPrior:leagueEloHyperparameters.shrinkPrior,leagueEloScale:leagueEloHyperparameters.scale
 }};
 const forecasts=new Map<ModelName,Map<string,Forecast>>(MODEL_NAMES.map(n=>[n,new Map()]));
 const history:Fixture[]=[];
 for(const r of sorted){
  const prior=history.filter(x=>x.matchDate.slice(0,10)<r.matchDate.slice(0,10));
  const base=poissonForecast(r.lambdaHome,r.lambdaAway);
  const zip=zeroInflatedForecast(r.lambdaHome,r.lambdaAway,tunedHyperparameters.zeroInflationPi),gp=generalizedPoissonForecast(r.lambdaHome,r.lambdaAway,tunedHyperparameters.generalizedPoissonDelta);
  const homeAttack=teamCorrection(prior,r.homeTeamId,r.matchDate,'attack',tunedHyperparameters.timeDecayHalfLifeDays,tunedHyperparameters.timeDecayShrinkPrior),homeDefense=teamCorrection(prior,r.homeTeamId,r.matchDate,'defense',tunedHyperparameters.timeDecayHalfLifeDays,tunedHyperparameters.timeDecayShrinkPrior);
  const awayAttack=teamCorrection(prior,r.awayTeamId,r.matchDate,'attack',tunedHyperparameters.timeDecayHalfLifeDays,tunedHyperparameters.timeDecayShrinkPrior),awayDefense=teamCorrection(prior,r.awayTeamId,r.matchDate,'defense',tunedHyperparameters.timeDecayHalfLifeDays,tunedHyperparameters.timeDecayShrinkPrior);
  const time=poissonForecast(r.lambdaHome*homeAttack*awayDefense,r.lambdaAway*awayAttack*homeDefense);
  const dc=poissonForecast(r.lambdaHome,r.lambdaAway,rhoEstimate(prior,r.matchDate,tunedHyperparameters.dixonColesHalfLifeDays,tunedHyperparameters.dixonColesShrinkPrior));
  const biv=poissonForecast(r.lambdaHome,r.lambdaAway,0,sharedEstimate(prior,r.matchDate,tunedHyperparameters.bivariateShrinkPrior,40,tunedHyperparameters.bivariateMaxShared));
  const leagueAdv=estimateLeagueHomeAdvantage(prior,r.league,r.matchDate,tunedHyperparameters.leagueEloShrinkPrior,tunedHyperparameters.leagueEloScale),leagueElo=eloAdjustedForecast(prior,r,tunedHyperparameters.eloK,leagueAdv,tunedHyperparameters.eloScale);
  const elo=eloAdjustedForecast(prior,r,tunedHyperparameters.eloK,tunedHyperparameters.eloHomeAdvantage,tunedHyperparameters.eloScale),nb=negativeBinomialForecast(r.lambdaHome,r.lambdaAway,tunedHyperparameters.negativeBinomialShape),nbOver=negativeBinomialForecast(r.lambdaHome,r.lambdaAway,tunedHyperparameters.negativeBinomialOver25Shape),nbBtts=negativeBinomialForecast(r.lambdaHome,r.lambdaAway,tunedHyperparameters.negativeBinomialBttsShape),pln=poissonLognormalForecast(r.lambdaHome,r.lambdaAway,tunedHyperparameters.poissonLognormalSigma);
  for(const [name,f] of [['Poisson',base],['TimeDecayShrinkage',time],['DixonColesTime',dc],['BivariatePoisson',biv],['Elo',elo],['LeagueElo',leagueElo],['NegativeBinomial',nb],['NBOver25Tuned',nbOver],['NBBttsTuned',nbBtts],['PoissonLognormal',pln],['ZeroInflatedPoisson',zip],['GeneralizedPoisson',gp]] as [ModelName,Forecast][])forecasts.get(name)!.set(r.fixtureId,f);
  history.push(r);
 }
 const calibration=part.calibration;
 const temp=temperatureFit(calibration,forecasts.get('Poisson')!);
 const calibratedTemp=new Map<string,Forecast>();
 for(const r of sorted){const f=forecasts.get('Poisson')!.get(r.fixtureId)!;calibratedTemp.set(r.fixtureId,summarize(normalize(f.grid.map(row=>row.map(p=>Math.pow(Math.max(EPS,p),1/temp))))));}
 forecasts.get('Temperature')!.clear();for(const [id,f] of calibratedTemp)forecasts.get('Temperature')!.set(id,f);
 const leagueTemperatures=new Map<string,number>();
 for(const league of [...new Set(calibration.map(r=>r.league))]){
  const subset=calibration.filter(r=>r.league===league);
  const localTemp=temperatureFit(subset,forecasts.get('Poisson')!);
  const localWeight=subset.length/(subset.length+tunedHyperparameters.leagueTemperatureShrinkPrior);
  leagueTemperatures.set(league,temp*(1-localWeight)+localTemp*localWeight);
 }
 for(const r of sorted){
  const f=forecasts.get('Poisson')!.get(r.fixtureId)!,leagueTemp=leagueTemperatures.get(r.league)??temp;
  forecasts.get('LeagueTemperature')!.set(r.fixtureId,summarize(normalize(f.grid.map(row=>row.map(p=>Math.pow(Math.max(EPS,p),1/leagueTemp))))));
 }
 const calRows=calibration.map(r=>{const f=forecasts.get('Poisson')!.get(r.fixtureId)!;return {r,f};});
 const iso1=[0,1,2].map(k=>isotonicFit(calRows.map(({r,f})=>({p:f.p1x2[k],y:outcome(f,r)===k?1:0}))));
 const isoOver=isotonicFit(calRows.map(({r,f})=>({p:f.over25,y:r.actualHomeGoals+r.actualAwayGoals>=3?1:0})));
 const isoBtts=isotonicFit(calRows.map(({r,f})=>({p:f.btts,y:r.actualHomeGoals>0&&r.actualAwayGoals>0?1:0})));
 for(const r of sorted){const f=forecasts.get('Poisson')!.get(r.fixtureId)!;const ps=iso1.map(fn=>fn(f.p1x2[iso1.indexOf(fn)]));const z=ps.reduce((a,b)=>a+b,0);forecasts.get('Isotonic')!.set(r.fixtureId,{...f,p1x2:ps.map(x=>x/Math.max(EPS,z)) as [number,number,number],over25:isoOver(f.over25),btts:isoBtts(f.btts)});}
 const nbMarketCalibration={
  poisson:{oneXtwo:fitMarketThreeWayTemperature(calibration,forecasts.get('Poisson')!),over25:fitMarketBinaryTemperature(calibration,forecasts.get('Poisson')!,'over25'),btts:fitMarketBinaryTemperature(calibration,forecasts.get('Poisson')!,'btts')},
  negativeBinomial:{oneXtwo:fitMarketThreeWayTemperature(calibration,forecasts.get('NegativeBinomial')!),over25:fitMarketBinaryTemperature(calibration,forecasts.get('NegativeBinomial')!,'over25'),btts:fitMarketBinaryTemperature(calibration,forecasts.get('NegativeBinomial')!,'btts')}
 };
 const poissonMapForCalibration=forecasts.get('Poisson')!,nbMapForCalibration=forecasts.get('NegativeBinomial')!;
 const nbCalibrationRows=calibration.map(r=>({r,f:nbMapForCalibration.get(r.fixtureId)!}));
 const nbIso1=[0,1,2].map(k=>isotonicFit(nbCalibrationRows.map(({r,f})=>({p:f.p1x2[k],y:outcome(f,r)===k?1:0}))));
 const nbIsoOver=isotonicFit(nbCalibrationRows.map(({r,f})=>({p:f.over25,y:r.actualHomeGoals+r.actualAwayGoals>=3?1:0})));
 const nbIsoBtts=isotonicFit(nbCalibrationRows.map(({r,f})=>({p:f.btts,y:r.actualHomeGoals>0&&r.actualAwayGoals>0?1:0})));
 const poissonTempOver=nbMarketCalibration.poisson.over25,poissonTempBtts=nbMarketCalibration.poisson.btts,poissonTemp1x2=nbMarketCalibration.poisson.oneXtwo;
 const nbTempOver=nbMarketCalibration.negativeBinomial.over25,nbTempBtts=nbMarketCalibration.negativeBinomial.btts,nbTemp1x2=nbMarketCalibration.negativeBinomial.oneXtwo;
 for(const r of sorted){
  const p=poissonMapForCalibration.get(r.fixtureId)!;
  forecasts.get('TemperatureMarkets')!.set(r.fixtureId,{...p,p1x2:applyThreeWayTemperature(p.p1x2,poissonTemp1x2),over25:applyBinaryTemperature(p.over25,poissonTempOver),btts:applyBinaryTemperature(p.btts,poissonTempBtts)});
  const n=nbMapForCalibration.get(r.fixtureId)!;
  const isoProb=nbIso1.map((fn,k)=>fn(n.p1x2[k])),isoTotal=isoProb.reduce((a,b)=>a+b,0);
  forecasts.get('NBMarketIsotonic')!.set(r.fixtureId,{...n,p1x2:isoProb.map(x=>x/Math.max(EPS,isoTotal)) as [number,number,number],over25:nbIsoOver(n.over25),btts:nbIsoBtts(n.btts)});
  forecasts.get('NBMarketTemperature')!.set(r.fixtureId,{...n,p1x2:applyThreeWayTemperature(n.p1x2,nbTemp1x2),over25:applyBinaryTemperature(n.over25,nbTempOver),btts:applyBinaryTemperature(n.btts,nbTempBtts)});
 }
 const fitPlattHead=(source:Map<string,Forecast>)=>({
  oneXtwo:[0,1,2].map(k=>fitPlattCalibrator(calibration.map(r=>({probability:source.get(r.fixtureId)!.p1x2[k],outcome:(outcome(source.get(r.fixtureId)!,r)===k?1:0) as 0|1})),.05)),
  over25:fitPlattCalibrator(calibration.map(r=>({probability:source.get(r.fixtureId)!.over25,outcome:(r.actualHomeGoals+r.actualAwayGoals>=3?1:0) as 0|1})),.05),
  btts:fitPlattCalibrator(calibration.map(r=>({probability:source.get(r.fixtureId)!.btts,outcome:(r.actualHomeGoals>0&&r.actualAwayGoals>0?1:0) as 0|1})),.05)
 });
 const poissonPlatt=fitPlattHead(forecasts.get('Poisson')!),nbPlatt=fitPlattHead(forecasts.get('NegativeBinomial')!);
 const applyPlattHead=(f:Forecast,model:ReturnType<typeof fitPlattHead>):Forecast=>{
  const p=model.oneXtwo.map((cal,k)=>cal?applyPlattCalibrator(f.p1x2[k],cal):f.p1x2[k]),z=p.reduce((a,b)=>a+b,0);
  return {...f,p1x2:p.map(x=>x/Math.max(EPS,z)) as [number,number,number],over25:model.over25?applyPlattCalibrator(f.over25,model.over25):f.over25,btts:model.btts?applyPlattCalibrator(f.btts,model.btts):f.btts};
 };
 for(const r of sorted){
  forecasts.get('PlattMarkets')!.set(r.fixtureId,applyPlattHead(forecasts.get('Poisson')!.get(r.fixtureId)!,poissonPlatt));
  forecasts.get('NBMarketPlatt')!.set(r.fixtureId,applyPlattHead(forecasts.get('NegativeBinomial')!.get(r.fixtureId)!,nbPlatt));
 }
 const fitBetaHead=(source:Map<string,Forecast>)=>({
  oneXtwo:[0,1,2].map(k=>fitBetaCalibrator(calibration.map(r=>({probability:source.get(r.fixtureId)!.p1x2[k],outcome:(outcome(source.get(r.fixtureId)!,r)===k?1:0) as 0|1})),.05)),
  over25:fitBetaCalibrator(calibration.map(r=>({probability:source.get(r.fixtureId)!.over25,outcome:(r.actualHomeGoals+r.actualAwayGoals>=3?1:0) as 0|1})),.05),
  btts:fitBetaCalibrator(calibration.map(r=>({probability:source.get(r.fixtureId)!.btts,outcome:(r.actualHomeGoals>0&&r.actualAwayGoals>0?1:0) as 0|1})),.05)
 });
 const poissonBeta=fitBetaHead(forecasts.get('Poisson')!),nbBeta=fitBetaHead(forecasts.get('NegativeBinomial')!);
 const applyBetaHead=(f:Forecast,model:ReturnType<typeof fitBetaHead>):Forecast=>{
  const p=model.oneXtwo.map((cal,k)=>cal?applyBetaCalibrator(f.p1x2[k],cal):f.p1x2[k]),z=p.reduce((a,b)=>a+b,0);
  return {...f,p1x2:p.map(x=>x/Math.max(EPS,z)) as [number,number,number],over25:model.over25?applyBetaCalibrator(f.over25,model.over25):f.over25,btts:model.btts?applyBetaCalibrator(f.btts,model.btts):f.btts};
 };
 for(const r of sorted){
  forecasts.get('BetaMarkets')!.set(r.fixtureId,applyBetaHead(forecasts.get('Poisson')!.get(r.fixtureId)!,poissonBeta));
  forecasts.get('NBBetaMarkets')!.set(r.fixtureId,applyBetaHead(forecasts.get('NegativeBinomial')!.get(r.fixtureId)!,nbBeta));
 }
 const tune=part.tuning;
 const experts:('LeagueTemperature'|'LeagueElo'|'TimeDecayShrinkage'|'DixonColesTime'|'BivariatePoisson'|'Elo'|'NegativeBinomial'|'PoissonLognormal'|'ZeroInflatedPoisson'|'GeneralizedPoisson')[]=['LeagueTemperature','LeagueElo','TimeDecayShrinkage','DixonColesTime','BivariatePoisson','Elo','NegativeBinomial','PoissonLognormal','ZeroInflatedPoisson','GeneralizedPoisson'];
 const poissonMap=forecasts.get('Poisson')!;
 const baselineVectors=tune.map(r=>marketLossVector(poissonMap.get(r.fixtureId)!,r));
 const baselineMeans=[0,1,2,3].map(i=>baselineVectors.reduce((sum,v)=>sum+v[i],0)/tune.length);
 const expertLoss=experts.map(name=>{const map=forecasts.get(name)!;const loss=cycle>=2?normalizedFourMarketLoss(tune,map,baselineMeans):tune.reduce((sum,r)=>sum+logLossScore(map.get(r.fixtureId)!,r),0)/tune.length;return {name,loss};}).sort((a,b)=>a.loss-b.loss);
 const best=expertLoss[0].name;
 const wGrid=[0,.1,.2,.3,.4,.5,.6,.7,.8,.9,1];let bestW=.5,bestWL=Infinity;
 for(const w of wGrid){
  const candidateMap=new Map<string,Forecast>();
  for(const r of tune){const a=poissonMap.get(r.fixtureId)!,b=forecasts.get(best)!.get(r.fixtureId)!;candidateMap.set(r.fixtureId,summarize(normalize(a.grid.map((row,h)=>row.map((p,j)=>(1-w)*p+w*b.grid[h][j])))));}
  const loss=cycle>=2?normalizedFourMarketLoss(tune,candidateMap,baselineMeans):tune.reduce((sum,r)=>sum+logLossScore(candidateMap.get(r.fixtureId)!,r),0)/tune.length;
  if(loss<bestWL){bestWL=loss;bestW=w;}
 }
 for(const r of sorted){const a=forecasts.get('Poisson')!.get(r.fixtureId)!,b=forecasts.get(best)!.get(r.fixtureId)!;forecasts.get('Ensemble50')!.set(r.fixtureId,summarize(normalize(a.grid.map((row,h)=>row.map((p,j)=>(.5*p+.5*b.grid[h][j]))))));forecasts.get('EnsembleTuned')!.set(r.fixtureId,summarize(normalize(a.grid.map((row,h)=>row.map((p,j)=>(1-bestW)*p+bestW*b.grid[h][j])))));}
 let marketBlendParams:any=null;
 if(cycle>=10){
  const blendCandidates:ModelName[]=['Poisson','Temperature','TemperatureMarkets','PlattMarkets','NBMarketPlatt','BetaMarkets','NBBetaMarkets','LeagueTemperature','LeagueElo','Isotonic','Ensemble50','EnsembleTuned','TimeDecayShrinkage','DixonColesTime','BivariatePoisson','Elo','NegativeBinomial','NBOver25Tuned','NBBttsTuned','NBMarketIsotonic','NBMarketTemperature','PoissonLognormal','ZeroInflatedPoisson','GeneralizedPoisson'];
  const blendOneMarket=(r:Fixture,name:ModelName,w:number,market:'oneXtwo'|'over25'|'btts'|'exactScore')=>{
   const a=poissonMap.get(r.fixtureId)!,b=forecasts.get(name)!.get(r.fixtureId)!;
   if(market==='oneXtwo'){const p=a.p1x2.map((x,i)=>(1-w)*x+w*b.p1x2[i]),z=p.reduce((x,y)=>x+y,0),actual=outcome(a,r);return -Math.log(clamp(p[actual]/Math.max(EPS,z)));}
   if(market==='over25'||market==='btts'){const p=(1-w)*a[market]+w*b[market],y=market==='over25'?(r.actualHomeGoals+r.actualAwayGoals>=3):(r.actualHomeGoals>0&&r.actualAwayGoals>0);return -(y?Math.log(clamp(p)):Math.log(clamp(1-p)));}
   const grid=normalize(a.grid.map((row,h)=>row.map((p,j)=>(1-w)*p+w*b.grid[h][j])));
   return -Math.log(clamp(grid[r.actualHomeGoals]?.[r.actualAwayGoals]??EPS));
  };
  const marketsToBlend=['oneXtwo','over25','btts','exactScore'] as const;
  marketBlendParams={fitPartition:'Tuning only',fitRows:tune.length,markets:{} as Record<string,{model:ModelName;weight:number;trainingLogLoss:number}>};
  for(const market of marketsToBlend){
   let best={model:'Poisson' as ModelName,weight:0,trainingLogLoss:Infinity};
   for(const name of blendCandidates)for(let step=0;step<=10;step++){
    const weight=step/10,loss=tune.reduce((sum,r)=>sum+blendOneMarket(r,name,weight,market),0)/tune.length;
    if(loss<best.trainingLogLoss)best={model:name,weight,trainingLogLoss:loss};
   }
   marketBlendParams.markets[market]=best;
  }
  for(const r of sorted){
   const f0=poissonMap.get(r.fixtureId)!;
   const get=(name:ModelName)=>forecasts.get(name)!.get(r.fixtureId)!;
   const p1=get(marketBlendParams.markets.oneXtwo.model).p1x2.map((x,i)=>(1-marketBlendParams.markets.oneXtwo.weight)*f0.p1x2[i]+marketBlendParams.markets.oneXtwo.weight*x);
   const p1sum=p1.reduce((a,b)=>a+b,0);
   const overBase=f0.over25,overCandidate=get(marketBlendParams.markets.over25.model).over25,over=(1-marketBlendParams.markets.over25.weight)*overBase+marketBlendParams.markets.over25.weight*overCandidate;
   const bttsBase=f0.btts,bttsCandidate=get(marketBlendParams.markets.btts.model).btts,btts=(1-marketBlendParams.markets.btts.weight)*bttsBase+marketBlendParams.markets.btts.weight*bttsCandidate;
   const exact=marketBlendParams.markets.exactScore,exactCandidate=get(exact.model),grid=normalize(f0.grid.map((row,h)=>row.map((p,j)=>(1-exact.weight)*p+exact.weight*exactCandidate.grid[h][j])));
   forecasts.get('MarketBlendTuned')!.set(r.fixtureId,{...summarize(grid),p1x2:p1.map(x=>x/Math.max(EPS,p1sum)) as [number,number,number],over25:over,btts});
  }
 }
 const validation=part.validation;
 const selected:ModelName[]=cycle>=10?MODEL_NAMES:MODEL_NAMES.filter(n=>n!=='MarketBlendTuned');
 const validationResults:any={};for(const name of selected)validationResults[name]=metrics(validation,validation.map(r=>forecasts.get(name)!.get(r.fixtureId)!));
 const validationComparisons:any={};for(const market of ['oneXtwo','over25','btts','exactScore'] as const){const measures=market==='oneXtwo'?['logLoss','brier','rps','accuracy']:market==='exactScore'?['logLoss','brier','accuracy']:['logLoss','brier','accuracy'];for(const measure of measures){const paired=selected.slice(1).map(name=>bootstrap(validationResults.Poisson.losses[market][measure],validationResults[name].losses[market][measure]));const adj=holmAdjust(paired.map(x=>x.pValue));selected.slice(1).forEach((name,i)=>{validationComparisons[name]??={};validationComparisons[name][market]??={};validationComparisons[name][market][measure]={...paired[i],holmAdjustedP:adj[i]};});}}
 const hold=openHoldout?part.holdout:[];
 const holdForecast=(name:ModelName)=>hold.map(r=>forecasts.get(name)!.get(r.fixtureId)!);
 const results:any={};if(openHoldout)for(const name of selected){const fs=holdForecast(name);results[name]=metrics(hold,fs);}
 const comparisons:any={};if(openHoldout)for(const market of ['oneXtwo','over25','btts','exactScore'] as const){
  const measures=market==='oneXtwo'?['logLoss','brier','rps','accuracy']:market==='exactScore'?['logLoss','brier','accuracy']:['logLoss','brier','accuracy'];
  for(const measure of measures){
   const paired=selected.slice(1).map(name=>bootstrap(results.Poisson.losses[market][measure],results[name].losses[market][measure]));
   const adj=holmAdjust(paired.map(x=>x.pValue));
   selected.slice(1).forEach((name,i)=>{comparisons[name]??={};comparisons[name][market]??={};comparisons[name][market][measure]={...paired[i],holmAdjustedP:adj[i]};});
  }
 }
 const validationByLeague:any={};for(const league of [...new Set(validation.map(r=>r.league))]){const subset=validation.filter(r=>r.league===league);validationByLeague[league]={n:subset.length};for(const name of selected)validationByLeague[league][name]=metrics(subset,subset.map(r=>forecasts.get(name)!.get(r.fixtureId)!));}
 const perLeague:any={};if(openHoldout)for(const league of [...new Set(hold.map(r=>r.league))]){const subset=hold.filter(r=>r.league===league);perLeague[league]={n:subset.length};for(const name of selected)perLeague[league][name]=metrics(subset,subset.map(r=>forecasts.get(name)!.get(r.fixtureId)!));}
 return {protocol:'Exploratory/Prospective Forecast Engine Runner v2 (13-engine core plus cycle-specific challenger models)',cycleNumber:cycle,tunedHyperparameters,ensembleObjective:cycle>=2?'Equal-weight normalized mean LogLoss across 1X2, Over 2.5, BTTS and Exact Score':'Exact Score LogLoss on Tuning',holdoutOpened:openHoldout,eligibleModels:selected,optionalExperimentsSkipped:{odds:'Not registered in the 13-engine core; no verified timestamped odds admitted.',xg:'Not registered in the 13-engine core; no verified rolling pre-kickoff xG features admitted.'},validationRows:validation.length,validationOverall:validationResults,validationPairedComparisonsVsPoisson:validationComparisons,validationPerLeague:validationByLeague,holdoutRows:hold.length,xgAvailableRows:rows.filter(r=>Number.isFinite(r.xgHome)&&Number.isFinite(r.xgAway)&&Boolean(r.xgCapturedAt&&Date.parse(r.xgCapturedAt)<Date.parse(r.kickoffUtc))).length,xgCoveragePct:100*rows.filter(r=>Number.isFinite(r.xgHome)&&Number.isFinite(r.xgAway)&&Boolean(r.xgCapturedAt&&Date.parse(r.xgCapturedAt)<Date.parse(r.kickoffUtc))).length/rows.length,oddsAvailableRows:rows.filter(r=>Boolean(r.oddsCapturedAt&&Date.parse(r.oddsCapturedAt)<Date.parse(r.kickoffUtc)&&((r.fairProbHome&&r.fairProbDraw&&r.fairProbAway)||(r.oddsHome&&r.oddsDraw&&r.oddsAway)))).length,oddsCoveragePct:100*rows.filter(r=>Boolean(r.oddsCapturedAt&&Date.parse(r.oddsCapturedAt)<Date.parse(r.kickoffUtc)&&((r.fairProbHome&&r.fairProbDraw&&r.fairProbAway)||(r.oddsHome&&r.oddsDraw&&r.oddsAway)))).length/rows.length,holdoutStart:hold[0]?.matchDate,holdoutEnd:hold[hold.length-1]?.matchDate,temperature:temp,marketCalibration:{fitPartition:'Tuning only',fitRows:calibration.length,poisson:{oneXtwo:poissonTemp1x2,over25:poissonTempOver,btts:poissonTempBtts},negativeBinomial:{oneXtwo:nbTemp1x2,over25:nbTempOver,btts:nbTempBtts},negativeBinomialMarketShapes:nbMarketShapes,platt:{regularization:0.05,poisson:{oneXtwo:poissonPlatt.oneXtwo.map(x=>x?{slope:x.slope,intercept:x.intercept,sampleSize:x.sampleSize}:null),over25:poissonPlatt.over25?{slope:poissonPlatt.over25.slope,intercept:poissonPlatt.over25.intercept,sampleSize:poissonPlatt.over25.sampleSize}:null,btts:poissonPlatt.btts?{slope:poissonPlatt.btts.slope,intercept:poissonPlatt.btts.intercept,sampleSize:poissonPlatt.btts.sampleSize}:null},negativeBinomial:{oneXtwo:nbPlatt.oneXtwo.map(x=>x?{slope:x.slope,intercept:x.intercept,sampleSize:x.sampleSize}:null),over25:nbPlatt.over25?{slope:nbPlatt.over25.slope,intercept:nbPlatt.over25.intercept,sampleSize:nbPlatt.over25.sampleSize}:null,btts:nbPlatt.btts?{slope:nbPlatt.btts.slope,intercept:nbPlatt.btts.intercept,sampleSize:nbPlatt.btts.sampleSize}:null}}},beta:{regularization:0.05,poisson:{oneXtwo:poissonBeta.oneXtwo.map(x=>x?{a:x.a,b:x.b,c:x.c,sampleSize:x.sampleSize}:null),over25:poissonBeta.over25?{a:poissonBeta.over25.a,b:poissonBeta.over25.b,c:poissonBeta.over25.c,sampleSize:poissonBeta.over25.sampleSize}:null,btts:poissonBeta.btts?{a:poissonBeta.btts.a,b:poissonBeta.btts.b,c:poissonBeta.btts.c,sampleSize:poissonBeta.btts.sampleSize}:null},negativeBinomial:{oneXtwo:nbBeta.oneXtwo.map(x=>x?{a:x.a,b:x.b,c:x.c,sampleSize:x.sampleSize}:null),over25:nbBeta.over25?{a:nbBeta.over25.a,b:nbBeta.over25.b,c:nbBeta.over25.c,sampleSize:nbBeta.over25.sampleSize}:null,btts:nbBeta.btts?{a:nbBeta.btts.a,b:nbBeta.btts.b,c:nbBeta.btts.c,sampleSize:nbBeta.btts.sampleSize}:null}},ensembleExpertSelectedOnTuning:best,ensembleTunedWeightSelectedOnTuning:bestW,marketBlend:marketBlendParams,overall:results,pairedComparisonsVsPoisson:comparisons,perLeague};
}
async function run(){
 const args=process.argv.slice(2);const input=args[args.indexOf('--input')+1];const output=args.includes('--output')?args[args.indexOf('--output')+1]:'artifacts/forecast-audit-v1-report.json';const openHoldout=args.includes('--open-holdout');const exploratory933=args.includes('--exploratory-933');const cycleIndex=args.indexOf('--cycle');const cycle=cycleIndex>=0?Number(args[cycleIndex+1]):1;if(!Number.isInteger(cycle)||cycle<1||cycle>10)throw Error('Cycle must be an integer from 1 to 10');
 if(!input)throw Error('Usage: tsx scripts/forecastAuditRunner.ts --input <prospective-fixtures.json> [--output <report.json>] [--open-holdout]');
 const raw=await readFile(input,'utf8'),rows=JSON.parse(raw) as Fixture[];
 if(!Array.isArray(rows)||(exploratory933?rows.length!==933:rows.length<100))throw Error(exploratory933?'Exploratory mode requires exactly 933 frozen fixtures':'Need at least 100 prospective fixture rows');
 if(exploratory933&&openHoldout)throw Error('Exploratory 933 mode can never open a hold-out.');
 let exploratoryManifest:any=null;
 if(exploratory933){try{exploratoryManifest=JSON.parse(await readFile('artifacts/forecast-audit-v2-holdout-manifest.json','utf8'));}catch{throw Error('Missing committed v2 holdout cohort manifest; exploratory run blocked.');}
  assertExploratory933Isolation(rows as any,exploratoryManifest);
 }
 const ids=new Set<string>();
 for(const r of rows){if(!r.fixtureId||ids.has(r.fixtureId))throw Error('Missing/duplicate fixtureId');ids.add(r.fixtureId);
  if(exploratory933){
   if(r.sourceCohort!=='exploratory-933'||r.walkForwardAsOf!==true)throw Error('Exploratory row is not a verified walk-forward replay: '+r.fixtureId);
  }else{
   if(r.sourceCohort!=='prospective-v1'||!r.preKickoffSnapshotHash)throw Error('Only hashed prospective-v1 snapshots are eligible; legacy tournament data is forbidden');
   if(r.teamsReversedAfterLogging===true)throw Error('Team order was reversed after odds logging; fixture rejected: '+r.fixtureId);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(r.matchDate)||!Number.isFinite(Date.parse(r.kickoffUtc))||!Number.isFinite(Date.parse(r.predictionCapturedAt))||Date.parse(r.predictionCapturedAt)<Date.parse(PREREGISTERED_AT_UTC)||Date.parse(r.predictionCapturedAt)>=Date.parse(r.kickoffUtc)||r.matchDate<=r.predictionCapturedAt.slice(0,10))throw Error('Prediction must be captured after preregistration and before the target UTC day: '+r.fixtureId);
  }
  if(!Number.isFinite(r.lambdaHome)||r.lambdaHome<=0||!Number.isFinite(r.lambdaAway)||r.lambdaAway<=0)throw Error('Invalid Poisson lambdas: '+r.fixtureId);
  if(!Number.isInteger(r.actualHomeGoals)||r.actualHomeGoals<0||!Number.isInteger(r.actualAwayGoals)||r.actualAwayGoals<0)throw Error('Unsettled/invalid score: '+r.fixtureId);
  if(r.oddsCapturedAt&&(!Number.isFinite(Date.parse(r.oddsCapturedAt))||Date.parse(r.oddsCapturedAt)>=Date.parse(r.kickoffUtc)))throw Error('Invalid or post-kickoff odds timestamp: '+r.fixtureId);
  const fair=[r.fairProbHome,r.fairProbDraw,r.fairProbAway];
  if(fair.some(x=>x!==undefined)&&(!fair.every(x=>Number.isFinite(x)&&Number(x)>=0&&Number(x)<=1)||Math.abs(fair.reduce<number>((s,x)=>s+Number(x),0)-1)>1e-4))throw Error('Invalid de-vigged fair probabilities: '+r.fixtureId);
  const prices=[r.oddsHome,r.oddsDraw,r.oddsAway];
  if(prices.some(x=>x!==undefined)&&!prices.every(x=>Number.isFinite(x)&&Number(x)>1))throw Error('Invalid decimal odds: '+r.fixtureId);
  if((fair.some(x=>x!==undefined)||prices.some(x=>x!==undefined))&&!r.oddsCapturedAt)throw Error('Odds require a verified pre-kickoff capture timestamp: '+r.fixtureId);
 }
 const dates=[...new Set(rows.map(r=>r.matchDate.slice(0,10)))].sort();if(dates.length<10)throw Error('Need at least 10 distinct UTC match dates');
 const split=chronologicalPartitions(rows.map(r=>({date:r.matchDate,value:r})),exploratory933 ? 0.7 : 0.6,.2);
 const part=exploratory933
  ?{tuning:split.tuning,calibration:split.tuning,validation:[...split.calibration,...split.holdout],holdout:[]}
  :{tuning:split.tuning,calibration:split.tuning,validation:split.calibration,holdout:split.holdout};
 const inputHash=sha(raw),base={inputHash,rows:rows.length,split:{tuning:part.tuning.length,validation:part.validation.length,holdout:part.holdout.length,cutoffs:exploratory933?{tuningEnd:split.cutoffs.tuningEnd,validationStart:part.validation[0]?.matchDate.slice(0,10),validationEnd:part.validation[part.validation.length-1]?.matchDate.slice(0,10)}:split.cutoffs}};
 await mkdir('artifacts',{recursive:true});
 if(!openHoldout){
  const validationStart=part.validation[0]?.matchDate;if(!validationStart)throw Error('Validation partition is empty');
  const developmentRows=exploratory933?rows:rows.filter(r=>r.matchDate.slice(0,10)<=part.validation[part.validation.length-1].matchDate.slice(0,10));
  const developmentPart={tuning:part.tuning,calibration:part.calibration,validation:part.validation,holdout:[]};
  const development=mainReport(developmentRows,developmentPart,false,cycle);
  const status=exploratory933?(cycle===1?'EXPLORATORY_933_DEVELOPMENT_ONLY':`EXPLORATORY_933_CYCLE_${String(cycle).padStart(2,'0')}_DEVELOPMENT_ONLY`):'DEVELOPMENT_SCORED_HOLDOUT_SEALED';
  await writeFile(output,JSON.stringify({status,cycleNumber:cycle,...base,registeredModels:MODEL_NAMES,exploratoryIsolation:exploratory933?{manifestStatus:exploratoryManifest.status,holdoutStart:exploratoryManifest.holdout.startDateInclusive}:undefined,development},null,2));
  console.log(status,JSON.stringify({cycle,inputHash,rows:developmentRows.length,validationRows:part.validation.length,holdoutOpened:false}));return;
 }
 const claimPath='artifacts/forecast-audit-v1-holdout-claim.json';
 let claim:any;
 try{claim=JSON.parse(await readFile(claimPath,'utf8'));}catch{throw Error('Missing committed holdout claim file; holdout remains sealed.');}
 const branch=process.env.GITHUB_REF_NAME??execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim();
 const dirtyClaim=execFileSync('git',['status','--porcelain','--',claimPath],{encoding:'utf8'}).trim();
 if(dirtyClaim)throw Error('Holdout claim must be committed before the one-time run.');
 if(claim.status!=='CLAIMED'||claim.inputHash!==inputHash||claim.branch!=='audit/exact-score-dixon-coles-20261207'||!claim.claimedAt||Date.parse(claim.claimedAt)<Date.parse(PREREGISTERED_AT_UTC))throw Error('Committed holdout claim does not match this frozen input / branch.');
 const lockPath='artifacts/forecast-audit-v1-holdout-consumed.json';let lock;
 try{lock=await open(lockPath,'wx');await lock.writeFile(JSON.stringify({claimedAt:claim.claimedAt,consumedAt:new Date().toISOString(),inputHash,commit:process.env.GITHUB_SHA??execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),rows:rows.length}));await lock.close();}
 catch{throw Error('HOLDOUT ALREADY CLAIMED: one-time evaluation blocked');}
 try{
  const report=mainReport(rows,part,true,cycle);const final={status:'HOLDOUT_SCORED_ONCE',...base,inputHash,report};
  await writeFile(output,JSON.stringify(final,null,2));
  claim.status='CONSUMED';claim.consumedAt=new Date().toISOString();claim.reportHash=sha(JSON.stringify(final));claim.holdoutRows=part.holdout.length;
  await writeFile(claimPath,JSON.stringify(claim,null,2));
  console.log('HOLDOUT_SCORED_ONCE',output,JSON.stringify({inputHash,holdoutRows:part.holdout.length}));
 }catch(e){
  claim.status='FAILED_CONSUMED';claim.failedAt=new Date().toISOString();claim.failure=e instanceof Error?e.message:String(e);
  await writeFile(claimPath,JSON.stringify(claim,null,2));throw e;
 }
}
run().catch(e=>{console.error('[FORECAST_AUDIT_ABORTED]',e instanceof Error?e.stack:e);process.exitCode=1;});
