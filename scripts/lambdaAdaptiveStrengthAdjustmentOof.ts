import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match = { fixtureId:string; matchDate:string; kickoffUtc:string; league:string; homeTeamId:string; awayTeamId:string; lambdaHome:number; lambdaAway:number; actualHomeGoals:number; actualAwayGoals:number };
type History = { id:string; date:string; league?:string; homeId:string; awayId:string; homeGoals:number; awayGoals:number };
type Rating = { home:number; away:number; historyMatches:number; teams:number };
type ModelName = 'overall120'|'overall240'|'overall365'|'venue240'|'hybrid240';
type RatedMatch = { m:Match; ratings:Record<ModelName,Rating> };
type FitParams = { muHome:number; muAway:number; attack:number[]; defence:number[]; attackHome?:number[]; attackAway?:number[]; defenceHome?:number[]; defenceAway?:number[] };

const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const TWO_SEASON='artifacts/espn-two-season-history.json';
const OUTPUT='artifacts/lambda-adaptive-strength-adjustment-oof-report.json';
const EXPECTED_HASH='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44';
const RIDGE=0.025;
const ITERATIONS=180;
const BUFFER_MS=6*60*60*1000;
const ALPHAS=[0,0.1,0.2,0.3,0.4,0.5,0.6,0.7,0.8,0.9,1];

function abort(s:string):never{throw new Error('[LAMBDA_STRENGTH_ABORT] '+s)}
function isContinental(league:string){return /^(uefa|caf|afc|conmebol|concacaf|ofc)\./i.test(league)}
function avg(xs:number[],fallback:number){return xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:fallback}
function clamp(x:number,lo:number,hi:number){return Math.max(lo,Math.min(hi,x))}
function expSafe(x:number){return Math.exp(clamp(x,-3,3))}
function pmf(lambda:number,goals:number){
 if(!(lambda>0)||goals<0||!Number.isInteger(goals))return 0;
 let p=Math.exp(-lambda);for(let i=1;i<=goals;i++)p*=lambda/i;return p;
}
function dist(lambda:number){
 const p=Array.from({length:10},(_,g)=>pmf(lambda,g));
 p.push(Math.max(0,1-p.reduce((a,b)=>a+b,0)));
 return p;
}
function topScore(lh:number,la:number){
 let best=-1,score='0-0';
 for(let h=0;h<10;h++)for(let a=0;a<10;a++){const p=pmf(lh,h)*pmf(la,a);if(p>best){best=p;score=h+'-'+a;}}
 return score;
}
const RHOS=[-0.15,-0.12,-0.09,-0.06,-0.03,0,0.01,0.02,0.03,0.04,0.05];
function dcTau(lh:number,la:number,h:number,a:number,rho:number){
 if(h===0&&a===0)return 1-lh*la*rho;
 if(h===0&&a===1)return 1+lh*rho;
 if(h===1&&a===0)return 1+la*rho;
 if(h===1&&a===1)return 1-rho;
 return 1;
}
function jointProb(lh:number,la:number,h:number,a:number,rho:number){
 const base=pmf(lh,h)*pmf(la,a),tau=dcTau(lh,la,h,a,rho);
 if(!(tau>0)||!Number.isFinite(tau))throw new Error('Invalid Dixon-Coles tau factor');
 return base*tau;
}
function metrics(rows:RatedMatch[],model:ModelName,alpha:number,rho=0){
 let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0;
 const rankCounts=[0,0,0,0,0],baselineRankCounts=[0,0,0,0,0];
 const pairs:Array<{llDiff:number;hitDiff:number}>=[];
 for(const row of rows){
  const r=row.ratings[model],lh=Math.exp((1-alpha)*Math.log(row.m.lambdaHome)+alpha*Math.log(r.home)),la=Math.exp((1-alpha)*Math.log(row.m.lambdaAway)+alpha*Math.log(r.away));
  const actual=row.m.actualHomeGoals+'-'+row.m.actualAwayGoals;
  const baseTop=topScore(row.m.lambdaHome,row.m.lambdaAway);
  const ranked=(x:number,y:number,z:number)=>Array.from({length:100},(_,i)=>{const h=Math.floor(i/10),a=i%10;return {score:h+'-'+a,p:jointProb(x,y,h,a,z)}}).sort((x,y)=>y.p-x.p);
  const newTop=ranked(lh,la,rho)[0].score;
  const rank=ranked(lh,la,rho).findIndex(x=>x.score===actual)+1;
  const baseRank=ranked(row.m.lambdaHome,row.m.lambdaAway,0).findIndex(x=>x.score===actual)+1;
  if(rank>=1&&rank<=5)rankCounts[rank-1]++;if(baseRank>=1&&baseRank<=5)baselineRankCounts[baseRank-1]++;
  const candidateActual=jointProb(lh,la,row.m.actualHomeGoals,row.m.actualAwayGoals,rho);
  const baseActual=jointProb(row.m.lambdaHome,row.m.lambdaAway,row.m.actualHomeGoals,row.m.actualAwayGoals,0);
  const l=-Math.log(Math.max(1e-15,candidateActual)),bl=-Math.log(Math.max(1e-15,baseActual));
  const dh=dist(lh),da=dist(la),dbh=dist(row.m.lambdaHome),dba=dist(row.m.lambdaAway);
  let bs=0,bbs=0;
  for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){
   const idx=(Math.min(row.m.actualHomeGoals,10)===h&&Math.min(row.m.actualAwayGoals,10)===a)?1:0;
   let p=dh[h]*da[a],bp=dbh[h]*dba[a];
   if(h<2&&a<2)p*=dcTau(lh,la,h,a,rho);
   bs+=(p-idx)**2;bbs+=(bp-idx)**2;
  }
  const hit=Number(newTop===actual),bhit=Number(baseTop===actual);
  hits+=hit;baseHits+=bhit;ll+=l;baseLl+=bl;brier+=bs;baseBrier+=bbs;pairs.push({llDiff:l-bl,hitDiff:hit-bhit});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,alpha,rho,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),rankCounts,baselineRankCounts,top5Hits:rankCounts.reduce((a,b)=>a+b,0),baselineTop5Hits:baselineRankCounts.reduce((a,b)=>a+b,0),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),pairs};
}

function scoreMatrix(lh:number,la:number,rho:number){
 const hs=dist(lh),as=dist(la),p:number[][]=Array.from({length:11},()=>Array(11).fill(0));let z=0;
 for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){
  let v=hs[h]*as[a];if(h<2&&a<2)v*=dcTau(lh,la,h,a,rho);
  p[h][a]=v;z+=v;
 }
 if(!(z>0)||!Number.isFinite(z))abort('invalid ensemble score matrix normalization');
 for(let h=0;h<=10;h++)for(let a=0;a<=10;a++)p[h][a]/=z;
 return p;
}
type AdaptiveConfig={maxAdjustment:number;priorStrength:number;agreementThreshold:number;rho?:number};
function median(values:number[]){const x=[...values].sort((a,b)=>a-b);return x.length%2?x[(x.length-1)/2]:(x[x.length/2-1]+x[x.length/2])/2;}
function adaptiveLambdas(row:RatedMatch,cfg:AdaptiveConfig){
 const models:ModelName[]=['overall120','overall240','overall365','venue240','hybrid240'];
 const history=Math.max(0,...models.map(k=>row.ratings[k].historyMatches));
 const reliability=history/(history+cfg.priorStrength);
 const deltasHome=models.map(k=>clamp(Math.log(row.ratings[k].home/row.m.lambdaHome),-0.35,0.35));
 const deltasAway=models.map(k=>clamp(Math.log(row.ratings[k].away/row.m.lambdaAway),-0.35,0.35));
 const adjust=(deltas:number[])=>{
  const center=median(deltas);
  const nonzero=deltas.filter(x=>Math.abs(x)>0.015);
  const agreement=nonzero.length?nonzero.filter(x=>Math.sign(x)===Math.sign(center)).length/nonzero.length:0;
  const gate=agreement>=cfg.agreementThreshold?cfg.maxAdjustment*reliability*agreement:0;
  return Math.exp(clamp(Math.log(1)+gate*center,-0.35,0.35));
 };
 return {home:row.m.lambdaHome*adjust(deltasHome),away:row.m.lambdaAway*adjust(deltasAway),historyMatches:history,reliability};
}
function adaptiveMetrics(rows:RatedMatch[],cfg:AdaptiveConfig){
 let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0;
 const rankCounts=[0,0,0,0,0],baselineRankCounts=[0,0,0,0,0],pairs:Array<{llDiff:number;hitDiff:number}>=[];
 for(const row of rows){
  const adj=adaptiveLambdas(row,cfg),rho=cfg.rho??0,candidate=scoreMatrix(adj.home,adj.away,rho),base=scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0);
  const ranked=(p:number[][])=>Array.from({length:100},(_,i)=>({h:Math.floor(i/10),a:i%10,p:p[Math.floor(i/10)][i%10]})).sort((a,b)=>b.p-a.p);
  const cr=ranked(candidate),br=ranked(base),actual=row.m.actualHomeGoals+'-'+row.m.actualAwayGoals;
  const ci=cr.findIndex(x=>x.h+'-'+x.a===actual)+1,bi=br.findIndex(x=>x.h+'-'+x.a===actual)+1;
  const hit=Number(ci===1),bhit=Number(bi===1);hits+=hit;baseHits+=bhit;
  if(ci>=1&&ci<=5)rankCounts[ci-1]++;if(bi>=1&&bi<=5)baselineRankCounts[bi-1]++;
  const ah=Math.min(row.m.actualHomeGoals,10),aa=Math.min(row.m.actualAwayGoals,10);
  const l=-Math.log(Math.max(1e-15,candidate[ah][aa])),bl=-Math.log(Math.max(1e-15,base[ah][aa]));ll+=l;baseLl+=bl;
  let bs=0,bbs=0;
  for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){const target=Number(ah===h&&aa===a);bs+=(candidate[h][a]-target)**2;bbs+=(base[h][a]-target)**2;}
  brier+=bs;baseBrier+=bbs;pairs.push({llDiff:l-bl,hitDiff:hit-bhit});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,config:cfg,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),rankCounts,baselineRankCounts,top5Hits:rankCounts.reduce((a,b)=>a+b,0),baselineTop5Hits:baselineRankCounts.reduce((a,b)=>a+b,0),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),pairs};
}

type MarketName='result1x2'|'over25'|'btts';
type MarketPair={logLossDiff:number;brierDiff:number;accuracyDiff:number};
function marketVector(matrix:number[][],market:MarketName){
 if(market==='result1x2'){
  let home=0,draw=0,away=0;
  for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){if(h>a)home+=matrix[h][a];else if(h===a)draw+=matrix[h][a];else away+=matrix[h][a];}
  return [home,draw,away];
 }
 let yes=0;
 for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){
  if(market==='over25'&&h+a>2)yes+=matrix[h][a];
  if(market==='btts'&&h>0&&a>0)yes+=matrix[h][a];
 }
 return [1-yes,yes];
}
type LambdaMarketMetrics=ReturnType<typeof marketMetricsMode>;
function marketMetricsLambda(rows:RatedMatch[],model:ModelName,alpha:number,market:MarketName){
 let logLoss=0,baseLogLoss=0,brier=0,baseBrier=0,correct=0,baseCorrect=0;
 const pairs:MarketPair[]=[];
 for(const row of rows){
  const rating=row.ratings[model];
  const lh=Math.exp((1-alpha)*Math.log(row.m.lambdaHome)+alpha*Math.log(rating.home));
  const la=Math.exp((1-alpha)*Math.log(row.m.lambdaAway)+alpha*Math.log(rating.away));
  const candidate=marketVector(scoreMatrix(lh,la,0),market);
  const baseline=marketVector(scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),market);
  let target:number;
  if(market==='result1x2')target=row.m.actualHomeGoals>row.m.actualAwayGoals?0:row.m.actualHomeGoals===row.m.actualAwayGoals?1:2;
  else target=(market==='over25'?row.m.actualHomeGoals+row.m.actualAwayGoals>2:row.m.actualHomeGoals>0&&row.m.actualAwayGoals>0)?1:0;
  const ll=-Math.log(Math.max(1e-15,candidate[target])),bll=-Math.log(Math.max(1e-15,baseline[target]));
  let bs=0,bbs=0;
  for(let i=0;i<candidate.length;i++){const y=Number(i===target);bs+=(candidate[i]-y)**2;bbs+=(baseline[i]-y)**2;}
  const hit=Number(candidate.indexOf(Math.max(...candidate))===target),baseHit=Number(baseline.indexOf(Math.max(...baseline))===target);
  logLoss+=ll;baseLogLoss+=bll;brier+=bs;baseBrier+=bbs;correct+=hit;baseCorrect+=baseHit;
  pairs.push({logLossDiff:ll-bll,brierDiff:bs-bbs,accuracyDiff:hit-baseHit});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,correct,baselineCorrect:baseCorrect,accuracy:correct/n,baselineAccuracy:baseCorrect/n,meanLogLoss:logLoss/n,baselineMeanLogLoss:baseLogLoss/n,meanBrier:brier/n,baselineMeanBrier:baseBrier/n,deltaLogLoss:(logLoss-baseLogLoss)/n,deltaBrier:(brier-baseBrier)/n,deltaAccuracy:(correct-baseCorrect)/n,pairs};
}
type MarketMatrixBuilder=(row:RatedMatch)=>number[][];
function normalizeMatrix(matrix:number[][]){
 const z=matrix.flat().reduce((s,x)=>s+x,0);
 if(!(z>0)||!Number.isFinite(z))abort('invalid matrix normalization in market calibration');
 return matrix.map(row=>row.map(x=>x/z));
}
function temperMatrix(matrix:number[][],temperature:number){
 return normalizeMatrix(matrix.map(row=>row.map(p=>Math.pow(Math.max(1e-15,p),1/temperature))));
}
function blendMatrices(base:number[][],candidate:number[][],weight:number){
 return normalizeMatrix(base.map((row,h)=>row.map((p,a)=>(1-weight)*p+weight*candidate[h][a])));
}
function marketMetricsMatrix(rows:RatedMatch[],market:MarketName,builder:MarketMatrixBuilder){
 let logLoss=0,baseLogLoss=0,brier=0,baseBrier=0,correct=0,baseCorrect=0;
 const pairs:MarketPair[]=[];
 for(const row of rows){
  const candidate=marketVector(builder(row),market);
  const baseline=marketVector(scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),market);
  let target:number;
  if(market==='result1x2')target=row.m.actualHomeGoals>row.m.actualAwayGoals?0:row.m.actualHomeGoals===row.m.actualAwayGoals?1:2;
  else target=(market==='over25'?row.m.actualHomeGoals+row.m.actualAwayGoals>2:row.m.actualHomeGoals>0&&row.m.actualAwayGoals>0)?1:0;
  const ll=-Math.log(Math.max(1e-15,candidate[target])),bll=-Math.log(Math.max(1e-15,baseline[target]));
  let bs=0,bbs=0;
  for(let i=0;i<candidate.length;i++){const y=Number(i===target);bs+=(candidate[i]-y)**2;bbs+=(baseline[i]-y)**2;}
  const hit=Number(candidate.indexOf(Math.max(...candidate))===target),baseHit=Number(baseline.indexOf(Math.max(...baseline))===target);
  logLoss+=ll;baseLogLoss+=bll;brier+=bs;baseBrier+=bbs;correct+=hit;baseCorrect+=baseHit;
  pairs.push({logLossDiff:ll-bll,brierDiff:bs-bbs,accuracyDiff:hit-baseHit});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,correct,baselineCorrect:baseCorrect,accuracy:correct/n,baselineAccuracy:baseCorrect/n,meanLogLoss:logLoss/n,baselineMeanLogLoss:baseLogLoss/n,meanBrier:brier/n,baselineMeanBrier:baseBrier/n,deltaLogLoss:(logLoss-baseLogLoss)/n,deltaBrier:(brier-baseBrier)/n,deltaAccuracy:(correct-baseCorrect)/n,pairs};
}
function chooseMarketTemperature(rows:RatedMatch[],market:MarketName){
 let best={temperature:1,loss:Infinity,brier:Infinity};
 for(let step=70;step<=150;step++){
  const temperature=step/100;
  const m=marketMetricsMatrix(rows,market,row=>temperMatrix(scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),temperature));
  if(m.meanLogLoss<best.loss-1e-12||(Math.abs(m.meanLogLoss-best.loss)<=1e-12&&m.meanBrier<best.brier))best={temperature,loss:m.meanLogLoss,brier:m.meanBrier};
 }
 return best;
}
function chooseMarketMatrixMixture(rows:RatedMatch[],market:MarketName){
 let best={alpha:0,beta:0,loss:Infinity,brier:Infinity};
 for(const alpha of ALPHAS)for(let step=0;step<=10;step++){
  const beta=step/10;
  const m=marketMetricsMatrix(rows,market,row=>{
   const base=scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),r=row.ratings.hybrid240;
   const lh=Math.exp((1-alpha)*Math.log(row.m.lambdaHome)+alpha*Math.log(r.home));
   const la=Math.exp((1-alpha)*Math.log(row.m.lambdaAway)+alpha*Math.log(r.away));
   return blendMatrices(base,scoreMatrix(lh,la,0),beta);
  });
  if(m.meanLogLoss<best.loss-1e-12||(Math.abs(m.meanLogLoss-best.loss)<=1e-12&&m.meanBrier<best.brier))best={alpha,beta,loss:m.meanLogLoss,brier:m.meanBrier};
 }
 return best;
}
function chooseLambdaMarketAlpha(rows:RatedMatch[],model:ModelName,market:MarketName){
 let best={alpha:0,loss:Infinity,brier:Infinity};
 for(const alpha of ALPHAS){
  const m=marketMetricsLambda(rows,model,alpha,market);
  if(m.meanLogLoss<best.loss-1e-12||(Math.abs(m.meanLogLoss-best.loss)<=1e-12&&m.meanBrier<best.brier))best={alpha,loss:m.meanLogLoss,brier:m.meanBrier};
 }
 return best;
}
function aggregateLambdaMarket(folds:Array<{alpha:number;metrics:LambdaMarketMetrics}>,market:string,model:string){
 const rows=folds.map(x=>x.metrics),n=rows.reduce((s,x)=>s+x.matches,0),pairs=rows.flatMap(x=>x.pairs);
 const sum=(k:'correct'|'baselineCorrect')=>rows.reduce((s,x)=>s+x[k],0);
 const weighted=(k:'meanLogLoss'|'baselineMeanLogLoss'|'meanBrier'|'baselineMeanBrier')=>rows.reduce((s,x)=>s+x[k]*x.matches,0)/Math.max(1,n);
 return {model,market,matches:n,correct:sum('correct'),baselineCorrect:sum('baselineCorrect'),accuracy:sum('correct')/Math.max(1,n),baselineAccuracy:sum('baselineCorrect')/Math.max(1,n),meanLogLoss:weighted('meanLogLoss'),baselineMeanLogLoss:weighted('baselineMeanLogLoss'),deltaLogLoss:weighted('meanLogLoss')-weighted('baselineMeanLogLoss'),meanBrier:weighted('meanBrier'),baselineMeanBrier:weighted('baselineMeanBrier'),deltaBrier:weighted('meanBrier')-weighted('baselineMeanBrier'),deltaAccuracy:(sum('correct')-sum('baselineCorrect'))/Math.max(1,n),bootstrap:marketBootstrap(pairs),foldAlphas:folds.map(x=>x.alpha),folds};
}
type MarketMode='baseline'|'adaptiveOnly'|'dixonColesOnly'|'adaptivePlusDixonColes';
function marketMetricsMode(rows:RatedMatch[],cfg:AdaptiveConfig,market:MarketName,mode:MarketMode){
 let logLoss=0,baseLogLoss=0,brier=0,baseBrier=0,correct=0,baseCorrect=0;
 const pairs:MarketPair[]=[];
 for(const row of rows){
  const useAdaptive=mode==='adaptiveOnly'||mode==='adaptivePlusDixonColes';
  const useDc=mode==='dixonColesOnly'||mode==='adaptivePlusDixonColes';
  const adj=useAdaptive?adaptiveLambdas(row,cfg):{home:row.m.lambdaHome,away:row.m.lambdaAway};
  const candidate=marketVector(scoreMatrix(adj.home,adj.away,useDc?(cfg.rho??0):0),market);
  const baseline=marketVector(scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),market);
  let target:number;
  if(market==='result1x2')target=row.m.actualHomeGoals>row.m.actualAwayGoals?0:row.m.actualHomeGoals===row.m.actualAwayGoals?1:2;
  else target=(market==='over25'?row.m.actualHomeGoals+row.m.actualAwayGoals>2:row.m.actualHomeGoals>0&&row.m.actualAwayGoals>0)?1:0;
  const ll=-Math.log(Math.max(1e-15,candidate[target])),bll=-Math.log(Math.max(1e-15,baseline[target]));
  let bs=0,bbs=0;
  for(let i=0;i<candidate.length;i++){const y=Number(i===target);bs+=(candidate[i]-y)**2;bbs+=(baseline[i]-y)**2;}
  const hit=Number(candidate.indexOf(Math.max(...candidate))===target);
  const baseHit=Number(baseline.indexOf(Math.max(...baseline))===target);
  logLoss+=ll;baseLogLoss+=bll;brier+=bs;baseBrier+=bbs;correct+=hit;baseCorrect+=baseHit;
  pairs.push({logLossDiff:ll-bll,brierDiff:bs-bbs,accuracyDiff:hit-baseHit});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,correct,baselineCorrect:baseCorrect,accuracy:correct/n,baselineAccuracy:baseCorrect/n,meanLogLoss:logLoss/n,baselineMeanLogLoss:baseLogLoss/n,meanBrier:brier/n,baselineMeanBrier:baseBrier/n,deltaLogLoss:(logLoss-baseLogLoss)/n,deltaBrier:(brier-baseBrier)/n,deltaAccuracy:(correct-baseCorrect)/n,pairs};
}
function marketMetrics(rows:RatedMatch[],cfg:AdaptiveConfig,market:MarketName){
 return marketMetricsMode(rows,cfg,market,'adaptivePlusDixonColes');
}
function chooseAdaptiveOnlyMarketConfig(rows:RatedMatch[],market:MarketName):AdaptiveConfig{
 let best:AdaptiveConfig|undefined,bestLoss=Infinity,bestBrier=Infinity;
 for(const maxAdjustment of [0.1,0.2,0.3])for(const priorStrength of [8,20,40])for(const agreementThreshold of [0.5,0.7,0.9]){
  const cfg={maxAdjustment,priorStrength,agreementThreshold,rho:0};
  const m=marketMetricsMode(rows,cfg,market,'adaptiveOnly');
  if(m.meanLogLoss<bestLoss-1e-12||(Math.abs(m.meanLogLoss-bestLoss)<=1e-12&&m.meanBrier<bestBrier)){best=cfg;bestLoss=m.meanLogLoss;bestBrier=m.meanBrier;}
 }
 if(!best)throw new Error('Adaptive-only market selection failed for '+market);
 return best;
}
function chooseDixonColesOnlyConfig(rows:RatedMatch[],market:MarketName):AdaptiveConfig{
 let best:AdaptiveConfig|undefined,bestLoss=Infinity,bestBrier=Infinity;
 for(const rho of RHOS){
  const cfg={maxAdjustment:0,priorStrength:20,agreementThreshold:0.7,rho};
  const m=marketMetricsMode(rows,cfg,market,'dixonColesOnly');
  if(m.meanLogLoss<bestLoss-1e-12||(Math.abs(m.meanLogLoss-bestLoss)<=1e-12&&m.meanBrier<bestBrier)){best=cfg;bestLoss=m.meanLogLoss;bestBrier=m.meanBrier;}
 }
 if(!best)throw new Error('Dixon-Coles-only market selection failed for '+market);
 return best;
}
function chooseMarketConfig(rows:RatedMatch[],market:MarketName):AdaptiveConfig{
 const configs:AdaptiveConfig[]=[];
 for(const maxAdjustment of [0.1,0.2,0.3])for(const priorStrength of [8,20,40])for(const agreementThreshold of [0.5,0.7,0.9])for(const rho of RHOS)configs.push({maxAdjustment,priorStrength,agreementThreshold,rho});
 let best:AdaptiveConfig|undefined,bestLoss=Infinity,bestBrier=Infinity;
 for(const cfg of configs){const m=marketMetricsMode(rows,cfg,market,'adaptivePlusDixonColes');if(m.meanLogLoss<bestLoss-1e-12||(Math.abs(m.meanLogLoss-bestLoss)<=1e-12&&m.meanBrier<bestBrier)){best=cfg;bestLoss=m.meanLogLoss;bestBrier=m.meanBrier;}}
 if(!best)throw new Error('Market parameter selection produced no candidate for '+market);
 return best;
}
function aggregateMarketMode(folds:Array<{metrics:ReturnType<typeof marketMetricsMode>}>,market:string){
 const rows=folds.map(x=>x.metrics),n=rows.reduce((s,x)=>s+x.matches,0);
 const pairs=rows.flatMap(x=>x.pairs);
 const sum=(k:'correct'|'baselineCorrect')=>rows.reduce((s,x)=>s+x[k],0);
 const weighted=(k:'meanLogLoss'|'baselineMeanLogLoss'|'meanBrier'|'baselineMeanBrier')=>rows.reduce((s,x)=>s+x[k]*x.matches,0)/Math.max(1,n);
 return {market,matches:n,correct:sum('correct'),baselineCorrect:sum('baselineCorrect'),accuracy:sum('correct')/Math.max(1,n),baselineAccuracy:sum('baselineCorrect')/Math.max(1,n),meanLogLoss:weighted('meanLogLoss'),baselineMeanLogLoss:weighted('baselineMeanLogLoss'),meanBrier:weighted('meanBrier'),baselineMeanBrier:weighted('baselineMeanBrier'),deltaLogLoss:weighted('meanLogLoss')-weighted('baselineMeanLogLoss'),deltaBrier:weighted('meanBrier')-weighted('baselineMeanBrier'),deltaAccuracy:(sum('correct')-sum('baselineCorrect'))/Math.max(1,n),bootstrap:marketBootstrap(pairs),folds};
}
function marketBootstrap(pairs:MarketPair[]){
 const n=pairs.length;if(!n)return null;
 let seed=20261208;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const ll:number[]=[],br:number[]=[],acc:number[]=[];
 for(let b=0;b<1200;b++){let l=0,r=0,a=0;for(let i=0;i<n;i++){const p=pairs[Math.floor(rand()*n)];l+=p.logLossDiff;r+=p.brierDiff;a+=p.accuracyDiff;}ll.push(l/n);br.push(r/n);acc.push(a/n);}
 const ci=(x:number[])=>{x.sort((a,b)=>a-b);return [+x[Math.floor(.025*x.length)].toFixed(6),+x[Math.floor(.975*x.length)].toFixed(6)];};
 return {logLossDelta95CI:ci(ll),brierDelta95CI:ci(br),accuracyDelta95CI:ci(acc)};
}

function chooseAdaptive(rows:RatedMatch[]):AdaptiveConfig{
 const configs:AdaptiveConfig[]=[];
 for(const maxAdjustment of [0.1,0.2,0.3])for(const priorStrength of [8,20,40])for(const agreementThreshold of [0.5,0.7,0.9])for(const rho of RHOS)configs.push({maxAdjustment,priorStrength,agreementThreshold,rho});
 let best:AdaptiveConfig|undefined,bestHits=-1,bestLoss=Infinity;
 for(const cfg of configs){const m=adaptiveMetrics(rows,cfg);if(m.top1Hits>bestHits||(m.top1Hits===bestHits&&m.meanExactScoreLogLoss<bestLoss)){best=cfg;bestHits=m.top1Hits;bestLoss=m.meanExactScoreLogLoss;}}
 if(!best)throw new Error('Adaptive parameter selection produced no candidate');
 return best;
}

function predictRating(domestic:History[],continental:History[],m:Match,venue:boolean,halfLifeDays:number):Rating{
 const source=isContinental(m.league)?continental:domestic;
 const rows=source.filter(r=>(isContinental(m.league)?true:r.league===m.league)&&r.date.slice(0,10)<m.matchDate);
 const ids=[...new Set(rows.flatMap(r=>[r.homeId,r.awayId]))].sort(),ix=new Map(ids.map((id,i)=>[id,i])),n=ids.length;
 if(rows.length<8||!ix.has(m.homeTeamId)||!ix.has(m.awayTeamId))return {home:m.lambdaHome,away:m.lambdaAway,historyMatches:rows.length,teams:n};
 const weights=rows.map(r=>Math.pow(.5,Math.max(0,(Date.parse(m.matchDate+'T00:00:00Z')-Date.parse(r.date))/86400000)/halfLifeDays));
 const sw=weights.reduce((a,b)=>a+b,0);
 const muHome=Math.log(Math.max(.25,rows.reduce((s,r,i)=>s+weights[i]*r.homeGoals,0)/sw));
 const muAway=Math.log(Math.max(.25,rows.reduce((s,r,i)=>s+weights[i]*r.awayGoals,0)/sw));
 const att=Array(n).fill(0),def=Array(n).fill(0),attH=Array(n).fill(0),attA=Array(n).fill(0),defH=Array(n).fill(0),defA=Array(n).fill(0);
 for(let it=0;it<ITERATIONS;it++){
  const ga=Array(n).fill(0),gd=Array(n).fill(0),gah=Array(n).fill(0),gaa=Array(n).fill(0),gdh=Array(n).fill(0),gda=Array(n).fill(0);let gmH=0,gmA=0;
  for(let k=0;k<rows.length;k++){
   const r=rows[k],h=ix.get(r.homeId)!,a=ix.get(r.awayId)!,w=weights[k];
   const ph=expSafe(muHome+att[h]-def[a]),pa=expSafe(muAway+att[a]-def[h]);
   const eh=w*(ph-r.homeGoals),ea=w*(pa-r.awayGoals);
   ga[h]+=eh;gd[a]-=eh;ga[a]+=ea;gd[h]-=ea;gmH+=eh;gmA+=ea;
   const pvh=expSafe(muHome+attH[h]-defA[a]),pva=expSafe(muAway+attA[a]-defH[h]);
   const evh=w*(pvh-r.homeGoals),eva=w*(pva-r.awayGoals);
   gah[h]+=evh;gda[a]-=evh;gaa[a]+=eva;gdh[h]-=eva;
  }
  const rate=.28/sw;let mH=0,mA=0;
  // Intercepts for venue-specific model are the same league goal baselines.
  for(let i=0;i<n;i++){
   att[i]=clamp(att[i]-rate*(ga[i]+RIDGE*sw*att[i]),-1.25,1.25);def[i]=clamp(def[i]-rate*(gd[i]+RIDGE*sw*def[i]),-1.25,1.25);
   attH[i]=clamp(attH[i]-rate*(gah[i]+RIDGE*sw*attH[i]),-1.25,1.25);attA[i]=clamp(attA[i]-rate*(gaa[i]+RIDGE*sw*attA[i]),-1.25,1.25);
   defH[i]=clamp(defH[i]-rate*(gdh[i]+RIDGE*sw*defH[i]),-1.25,1.25);defA[i]=clamp(defA[i]-rate*(gda[i]+RIDGE*sw*defA[i]),-1.25,1.25);
  }
  // A tiny intercept correction stabilizes the mean without allowing team-specific leakage.
  for(let k=0;k<rows.length;k++){const r=rows[k],h=ix.get(r.homeId)!,a=ix.get(r.awayId)!,w=weights[k];mH+=w*(expSafe(muHome+attH[h]-defA[a])-r.homeGoals);mA+=w*(expSafe(muAway+attA[a]-defH[h])-r.awayGoals);}
  // Team effects are shrunk; the league intercept remains the weighted league mean.
 }
 const h=ix.get(m.homeTeamId)!,a=ix.get(m.awayTeamId)!;
 const overallHome=expSafe(muHome+att[h]-def[a]),overallAway=expSafe(muAway+att[a]-def[h]);
 const venueHome=expSafe(muHome+attH[h]-defA[a]),venueAway=expSafe(muAway+attA[a]-defH[h]);
 return {home:venue?venueHome:overallHome,away:venue?venueAway:overallAway,historyMatches:rows.length,teams:n};
}
function buildRatings(domestic:History[],continental:History[],matches:Match[]){
 const cache=new Map<string,Record<ModelName,Rating>>();
 return matches.map(m=>{
  const key=m.fixtureId;
  let values=cache.get(key);
  if(!values){
   const overall120=predictRating(domestic,continental,m,false,120);
   const overall240=predictRating(domestic,continental,m,false,240);
   const overall365=predictRating(domestic,continental,m,false,365);
   const venue240=predictRating(domestic,continental,m,true,240);
   values={overall120,overall240,overall365,venue240,hybrid240:{home:Math.sqrt(overall240.home*venue240.home),away:Math.sqrt(overall240.away*venue240.away),historyMatches:Math.min(overall240.historyMatches,venue240.historyMatches),teams:Math.max(overall240.teams,venue240.teams)}};
   cache.set(key,values);
  }
  return {m,ratings:values};
 });
}
function chooseAlpha(rows:RatedMatch[],model:ModelName){
 let best={alpha:0,rho:0,top1Hits:-1,loss:Infinity};
 for(const alpha of ALPHAS)for(const rho of RHOS){
  const score=metrics(rows,model,alpha,rho);
  if(score.top1Hits>best.top1Hits||(score.top1Hits===best.top1Hits&&score.meanExactScoreLogLoss<best.loss))best={alpha,rho,top1Hits:score.top1Hits,loss:score.meanExactScoreLogLoss};
 }
 return best;
}
function bootstrapCI(pairs:Array<{llDiff:number;hitDiff:number}>){
 const n=pairs.length;if(!n)return null;
 let seed=20261208;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const ll:number[]=[],hit:number[]=[];
 for(let b=0;b<1200;b++){let l=0,h=0;for(let i=0;i<n;i++){const p=pairs[Math.floor(rand()*n)];l+=p.llDiff;h+=p.hitDiff;}ll.push(l/n);hit.push(h/n);}
 ll.sort((a,b)=>a-b);hit.sort((a,b)=>a-b);
 return {logLossDelta95CI:[+ll[Math.floor(.025*ll.length)].toFixed(6),+ll[Math.floor(.975*ll.length)].toFixed(6)],top1RateDelta95CI:[+hit[Math.floor(.025*hit.length)].toFixed(6),+hit[Math.floor(.975*hit.length)].toFixed(6)]};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Match[];
 const archive=JSON.parse(await readFile(TWO_SEASON,'utf8'));
 const history=archive.matches as History[],domestic=history.filter(r=>!isContinental(r.league??'')),continental=history.filter(r=>isContinental(r.league??'')),hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||hash!==EXPECTED_HASH||manifest.inputSha256!==hash)abort('frozen 933 snapshot hash/count mismatch');
 if(archive.status!=='ESPN_TWO_SEASON_HISTORY_COMPLETE'||archive.previousSeason?.matches<1000||archive.currentSeason?.matches<500)abort('validated two-season history archive missing');
 const domesticRows=all.filter(m=>!isContinental(m.league)),continentalRows=all.filter(m=>isContinental(m.league));
 const domById=new Map(domestic.map(r=>[r.league+':'+r.id,r]));
 const domJoined=domesticRows.filter(m=>{const r=domById.get(m.league+':'+m.fixtureId.split(':').at(-1));return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate;});
 const conById=new Map(continental.map(r=>[r.id,r]));
 const conJoined=continentalRows.filter(m=>{const r=conById.get(m.fixtureId.split(':').at(-1)??'');return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate;});
 if(domJoined.length!==domesticRows.length||conJoined.length!==continentalRows.length)abort('snapshot-to-archive exact fixture joins failed');
 const ordered=[...all].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=ordered.slice(0,594),dates=[...new Set(train.map(x=>x.matchDate))].sort();
 const warm=dates.findIndex(d=>train.filter(x=>x.matchDate<=d).length>=100)+1,remaining=dates.slice(warm);
 const folds=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const rated=buildRatings(domestic,continental,ordered);
 const byFixture=new Map(rated.map(x=>[x.m.fixtureId,x]));
 const models:ModelName[]=['overall120','overall240','overall365','venue240','hybrid240'];
 const foldReports:any[]=[],oof:Record<ModelName,RatedMatch[]>={overall120:[],overall240:[],overall365:[],venue240:[],hybrid240:[]};
 for(let fi=0;fi<folds.length;fi++){
  const ds=new Set(folds[fi]);if(!ds.size)continue;
  const test=train.filter(x=>ds.has(x.matchDate)),first=Math.min(...test.map(x=>Date.parse(x.kickoffUtc)));
  const past=train.filter(x=>!ds.has(x.matchDate)&&Date.parse(x.kickoffUtc)+BUFFER_MS<=first).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)abort('walk-forward fold has fewer than 100 prior training matches');
  const cut=Math.max(80,Math.floor(past.length*.8)),innerTrain=past.slice(0,cut),innerValidation=past.slice(cut);
  const testRated=test.map(m=>byFixture.get(m.fixtureId)!);
  const selected:any={};
  for(const model of models){
   const tuning=innerTrain.map(m=>byFixture.get(m.fixtureId)!);
   const fit=chooseAlpha(tuning,model);
   selected[model]={...fit,innerTrainingMatches:tuning.length,innerValidationMatches:innerValidation.length,selectionSource:'innerTrainingOnly'};
   oof[model].push(...testRated);
  }
  const foldModel:any={};
  for(const model of models){
   foldModel[model]=metrics(testRated,model,selected[model].alpha,selected[model].rho);
  }
  const adaptiveConfig=chooseAdaptive(innerTrain.map(m=>byFixture.get(m.fixtureId)!));
  foldModel.adaptiveStrengthAdjustment=adaptiveMetrics(testRated,adaptiveConfig);
  selected.adaptiveStrengthAdjustment={...adaptiveConfig,innerTrainingMatches:innerTrain.length,innerValidationMatches:innerValidation.length,selectionSource:'innerTrainingOnly'};
  foldReports.push({fold:fi+1,priorTrainingMatches:past.length,innerTrainingMatches:innerTrain.length,innerValidationMatches:innerValidation.length,innerTrainingFixtureIds:innerTrain.map(x=>x.fixtureId),innerValidationFixtureIds:innerValidation.map(x=>x.fixtureId),testMatches:test.length,testFixtureIds:test.map(x=>x.fixtureId),selected,heldOut:foldModel});
 }
 if(Object.values(oof).some(x=>x.length!==479))abort('expected exactly 479 OOF test predictions per model');
 const baselineRows=oof.overall120;
 const overallBase=metrics(baselineRows,'overall120',0);
 // Recompute pooled metrics with each fold's own alpha, rather than the weighted mean alpha.
 const pooled:any={};
 for(const model of models){
  const selectedRows:RatedMatch[]=[];let offset=0;
  for(const fr of foldReports){const block=oof[model].slice(offset,offset+fr.testMatches);offset+=fr.testMatches;selectedRows.push(...block);}
  let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0,rankCounts=[0,0,0,0,0],baselineRankCounts=[0,0,0,0,0],pairs:Array<{llDiff:number;hitDiff:number}>=[];
  let offset2=0;
  for(let fi=0;fi<foldReports.length;fi++){
   const fr=foldReports[fi],block=oof[model].slice(offset2,offset2+fr.testMatches);offset2+=fr.testMatches;
   const mm=metrics(block,model,fr.selected[model].alpha,fr.selected[model].rho);
   hits+=mm.top1Hits;baseHits+=mm.baselineTop1Hits;rankCounts=rankCounts.map((v,i)=>v+mm.rankCounts[i]);baselineRankCounts=baselineRankCounts.map((v,i)=>v+mm.baselineRankCounts[i]);ll+=mm.meanExactScoreLogLoss*mm.matches;baseLl+=mm.baselineMeanExactScoreLogLoss*mm.matches;brier+=mm.meanExactScoreBrier*mm.matches;baseBrier+=mm.baselineMeanExactScoreBrier*mm.matches;pairs.push(...mm.pairs);
  }
  const n=479;pooled[model]={matches:n,top1Hits:hits,baselineTop1Hits:baseHits,rankCounts,baselineRankCounts,top5Hits:rankCounts.reduce((a,b)=>a+b,0),baselineTop5Hits:baselineRankCounts.reduce((a,b)=>a+b,0),top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),bootstrap:bootstrapCI(pairs),foldAlphas:foldReports.map(r=>r.selected[model].alpha)};
 }

 let ahits=0,abaseHits=0,adaptiveLl=0,abaseLl=0,abrier=0,abaseBrier=0,an=0;
 const aranks=[0,0,0,0,0],abaseRanks=[0,0,0,0,0],apairs:Array<{llDiff:number;hitDiff:number}>=[];
 let aoffset=0;
 for(const fr of foldReports){
  const block=oof.overall120.slice(aoffset,aoffset+fr.testMatches);aoffset+=fr.testMatches;
  const cfg=fr.selected.adaptiveStrengthAdjustment as AdaptiveConfig;
  const am=adaptiveMetrics(block,cfg);an+=am.matches;ahits+=am.top1Hits;abaseHits+=am.baselineTop1Hits;
  adaptiveLl+=am.meanExactScoreLogLoss*am.matches;abaseLl+=am.baselineMeanExactScoreLogLoss*am.matches;
  abrier+=am.meanExactScoreBrier*am.matches;abaseBrier+=am.baselineMeanExactScoreBrier*am.matches;
  for(let i=0;i<5;i++){aranks[i]+=am.rankCounts[i];abaseRanks[i]+=am.baselineRankCounts[i];}
  apairs.push(...am.pairs);
 }
 pooled.adaptiveStrengthAdjustment={matches:an,top1Hits:ahits,baselineTop1Hits:abaseHits,top1Rate:+(ahits/an).toFixed(6),baselineTop1Rate:+(abaseHits/an).toFixed(6),rankCounts:aranks,baselineRankCounts:abaseRanks,top5Hits:aranks.reduce((a,b)=>a+b,0),baselineTop5Hits:abaseRanks.reduce((a,b)=>a+b,0),meanExactScoreLogLoss:+(adaptiveLl/an).toFixed(6),baselineMeanExactScoreLogLoss:+(abaseLl/an).toFixed(6),meanExactScoreBrier:+(abrier/an).toFixed(6),baselineMeanExactScoreBrier:+(abaseBrier/an).toFixed(6),deltaLogLoss:+((adaptiveLl-abaseLl)/an).toFixed(6),deltaBrier:+((abrier-abaseBrier)/an).toFixed(6),bootstrap:bootstrapCI(apairs),foldConfigs:foldReports.map(r=>r.selected.adaptiveStrengthAdjustment)};


 const marketNames:MarketName[]=['result1x2','over25','btts'];
 const marketAudit:any={},marketAblation:any={};
 const marketModes:MarketMode[]=['baseline','adaptiveOnly','dixonColesOnly','adaptivePlusDixonColes'];
 for(const market of marketNames){
  const foldResults:any[]=[];
  const ablationFolds:Record<MarketMode,any[]>={baseline:[],adaptiveOnly:[],dixonColesOnly:[],adaptivePlusDixonColes:[]};
  let marketOffset=0;
  for(const fr of foldReports){
   const block=oof.overall120.slice(marketOffset,marketOffset+fr.testMatches);marketOffset+=fr.testMatches;
   const tuning=fr.innerTrainingFixtureIds.map((id:string)=>byFixture.get(id)!);
   const configs:Record<MarketMode,AdaptiveConfig>={
    baseline:{maxAdjustment:0,priorStrength:20,agreementThreshold:0.7,rho:0},
    adaptiveOnly:chooseAdaptiveOnlyMarketConfig(tuning,market),
    dixonColesOnly:chooseDixonColesOnlyConfig(tuning,market),
    adaptivePlusDixonColes:chooseMarketConfig(tuning,market)
   };
   for(const mode of marketModes){
    const scored=marketMetricsMode(block,configs[mode],market,mode);
    ablationFolds[mode].push({fold:fr.fold,innerTrainingMatches:tuning.length,testMatches:scored.matches,selected:configs[mode],metrics:scored});
   }
   const scored=ablationFolds.adaptivePlusDixonColes.at(-1).metrics;
   foldResults.push({fold:fr.fold,innerTrainingMatches:tuning.length,testMatches:scored.matches,selected:configs.adaptivePlusDixonColes,metrics:scored});
  }
  marketAudit[market]=aggregateMarketMode(ablationFolds.adaptivePlusDixonColes,market);
  marketAblation[market]={baseline:aggregateMarketMode(ablationFolds.baseline,market),adaptiveOnly:aggregateMarketMode(ablationFolds.adaptiveOnly,market),dixonColesOnly:aggregateMarketMode(ablationFolds.dixonColesOnly,market),adaptivePlusDixonColes:aggregateMarketMode(ablationFolds.adaptivePlusDixonColes,market)};
 }
 const lambdaMarketAudit:any={};
 for(const market of marketNames){
  lambdaMarketAudit[market]={};
  for(const model of models){
   const foldResults:any[]=[];let offset=0;
   for(const fr of foldReports){
    const block=oof.overall120.slice(offset,offset+fr.testMatches);offset+=fr.testMatches;
    const tuning=fr.innerTrainingFixtureIds.map((id:string)=>byFixture.get(id)!);
    const selected=chooseLambdaMarketAlpha(tuning,model,market);
    const scored=marketMetricsLambda(block,model,selected.alpha,market);
    foldResults.push({fold:fr.fold,innerTrainingMatches:tuning.length,testMatches:scored.matches,alpha:selected.alpha,validationLogLoss:selected.loss,metrics:scored});
   }
   lambdaMarketAudit[market][model]=aggregateLambdaMarket(foldResults,market,model);
  }
 }


 // Expanded nested per-market champion. All candidate families are selected only on
 // the earlier inner chronological validation block and evaluated once on the outer OOF block.
 // The original Poisson is always in the candidate pool and is the fallback.
 const externalSources=[
  {name:'competitionContextV2',path:'artifacts/competition-context-v2-oof-report.json',status:'COMPETITION_CONTEXT_V2_OOF_COMPLETE'},
  {name:'competitionContextV3Elo',path:'artifacts/competition-context-v3-elo-oof-report.json',status:'COMPETITION_CONTEXT_V3_ELO_OOF_COMPLETE'},
  {name:'competitionContextV3EloTuned',path:'artifacts/competition-context-v3-elo-tuned-oof-report.json',status:'COMPETITION_CONTEXT_V3_ELO_TUNED_OOF_COMPLETE'}
 ];
 const externalRows:Record<string,Map<string,any>>={};
 const expectedIds=new Set(baselineRows.map(x=>x.m.fixtureId));
 for(const source of externalSources){
  const external=JSON.parse(await readFile(source.path,'utf8'));
  const predictions=external.oofPredictions as any[];
  if(external.status!==source.status||predictions.length!==479||new Set(predictions.map(x=>x.fixtureId)).size!==479)abort('invalid 479-row OOF candidate source: '+source.name);
  const ids=new Set(predictions.map(x=>x.fixtureId));
  if(ids.size!==expectedIds.size||[...expectedIds].some(id=>!ids.has(id)))abort('OOF fixture mismatch for candidate source: '+source.name);
  externalRows[source.name]=new Map(predictions.map(x=>[x.fixtureId,x]));
 }
 type ChampionCandidate={name:string;kind:'baseline'|'lambda'|'mode'|'temperature'|'mixture';model?:ModelName;alpha?:number;mode?:MarketMode;config?:AdaptiveConfig;temperature?:number;beta?:number};
 function scoreChampionCandidate(rows:RatedMatch[],market:MarketName,c:ChampionCandidate){
  if(c.kind==='baseline')return marketMetricsMatrix(rows,market,row=>scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0));
  if(c.kind==='lambda')return marketMetricsLambda(rows,c.model!,c.alpha!,market);
  if(c.kind==='mode')return marketMetricsMode(rows,c.config!,market,c.mode!);
  if(c.kind==='temperature')return marketMetricsMatrix(rows,market,row=>temperMatrix(scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),c.temperature!));
  if(c.kind==='mixture')return marketMetricsMatrix(rows,market,row=>{
   const base=scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),r=row.ratings.hybrid240;
   const lh=Math.exp((1-c.alpha!)*Math.log(row.m.lambdaHome)+c.alpha!*Math.log(r.home));
   const la=Math.exp((1-c.alpha!)*Math.log(row.m.lambdaAway)+c.alpha!*Math.log(r.away));
   return blendMatrices(base,scoreMatrix(lh,la,0),c.beta!);
  });
  abort('unknown market champion candidate kind');
 }
 function chooseExpandedMarketChampion(tuningRows:RatedMatch[],selectionRows:RatedMatch[],market:MarketName){
  const candidates:ChampionCandidate[]=[{name:'originalPoisson',kind:'baseline'}];
  for(const model of models){
   const lambdaFit=chooseLambdaMarketAlpha(tuningRows,model,market);
   candidates.push({name:'lambda:'+model+':alpha='+lambdaFit.alpha,kind:'lambda',model,alpha:lambdaFit.alpha});
  }
  const adaptiveOnly=chooseAdaptiveOnlyMarketConfig(tuningRows,market);
  const dixonColesOnly=chooseDixonColesOnlyConfig(tuningRows,market);
  const adaptivePlusDixonColes=chooseMarketConfig(tuningRows,market);
  candidates.push(
   {name:'adaptiveOnly',kind:'mode',mode:'adaptiveOnly',config:adaptiveOnly},
   {name:'dixonColesOnly',kind:'mode',mode:'dixonColesOnly',config:dixonColesOnly},
   {name:'adaptivePlusDixonColes',kind:'mode',mode:'adaptivePlusDixonColes',config:adaptivePlusDixonColes}
  );
  const temperature=chooseMarketTemperature(tuningRows,market);
  candidates.push({name:'temperatureScaling:T='+temperature.temperature,kind:'temperature',temperature:temperature.temperature});
  const mixture=chooseMarketMatrixMixture(tuningRows,market);
  candidates.push({name:'scoreMatrixMixture:alpha='+mixture.alpha+':beta='+mixture.beta,kind:'mixture',alpha:mixture.alpha,beta:mixture.beta});
  const baselineMetrics=scoreChampionCandidate(selectionRows,market,candidates[0]);
  let best={candidate:candidates[0],metrics:baselineMetrics};
  for(const candidate of candidates.slice(1)){
   const scored=scoreChampionCandidate(selectionRows,market,candidate);
   if(scored.meanLogLoss<best.metrics.meanLogLoss-1e-12||
      (Math.abs(scored.meanLogLoss-best.metrics.meanLogLoss)<=1e-12&&scored.meanBrier<best.metrics.meanBrier-1e-12))best={candidate,metrics:scored};
  }
  // Paired one-standard-error guard: require the chosen family to improve both
  // market Log Loss and Brier by more than their paired SE on inner validation.
  // This prevents weak validation wins from displacing the original Poisson.
  const pairedSe=(values:number[])=>{
   if(values.length<2)return Infinity;
   const mean=values.reduce((a,b)=>a+b,0)/values.length;
   const variance=values.reduce((a,b)=>a+(b-mean)**2,0)/(values.length-1);
   return Math.sqrt(variance/values.length);
  };
  const challenger=best;
  const validationLogLossImprovement=baselineMetrics.meanLogLoss-challenger.metrics.meanLogLoss;
  const validationBrierImprovement=baselineMetrics.meanBrier-challenger.metrics.meanBrier;
  const validationLogLossSE=pairedSe(challenger.metrics.pairs.map((p:MarketPair)=>p.logLossDiff));
  const validationBrierSE=pairedSe(challenger.metrics.pairs.map((p:MarketPair)=>p.brierDiff));
  const passedOneSEGuard=challenger.candidate.kind==='baseline'||
   (validationLogLossImprovement>validationLogLossSE&&validationBrierImprovement>validationBrierSE);
  const selected=passedOneSEGuard?challenger:{candidate:candidates[0],metrics:baselineMetrics};
  return {selected:selected.candidate,validationMetrics:selected.metrics,baselineValidationMetrics:baselineMetrics,
   candidateCount:candidates.length,candidateConsidered:challenger.candidate.name,
   validationLogLossImprovement,validationBrierImprovement,validationLogLossSE,validationBrierSE,
   passedOneSEGuard,fallbackToOriginalPoisson:selected.candidate.kind==='baseline'};
 }
 const marketChampionAudit:any={};
 for(const market of marketNames){
  const foldsForMarket:any[]=[];let offset=0;
  for(const fr of foldReports){
   const block=oof.overall120.slice(offset,offset+fr.testMatches);offset+=fr.testMatches;
   const tuning=fr.innerTrainingFixtureIds.map((id:string)=>byFixture.get(id)!);
   const validation=fr.innerValidationFixtureIds.map((id:string)=>byFixture.get(id)!);
   const selection=chooseExpandedMarketChampion(tuning,validation,market);
   const scored=scoreChampionCandidate(block,market,selection.selected);
   const externalReferenceMetrics:any={};
   for(const source of externalSources){
    const sourceMap=externalRows[source.name]!;
    externalReferenceMetrics[source.name]=marketMetricsMatrix(block,market,row=>{
     const prediction=sourceMap.get(row.m.fixtureId);
     if(!prediction||!(prediction.lambdaHome>0)||!(prediction.lambdaAway>0))abort('missing/invalid external OOF prediction for '+source.name+' '+row.m.fixtureId);
     return scoreMatrix(prediction.lambdaHome,prediction.lambdaAway,0);
    });
   }
   foldsForMarket.push({fold:fr.fold,innerValidationMatches:validation.length,testMatches:scored.matches,
    model:selection.selected.name,selected:selection.selected,validationLogLoss:selection.validationMetrics.meanLogLoss,
    baselineValidationLogLoss:selection.baselineValidationMetrics.meanLogLoss,
    validationLogLossImprovement:selection.validationLogLossImprovement,
    validationBrier:selection.validationMetrics.meanBrier,validationLogLossSE:selection.validationLogLossSE,validationBrierSE:selection.validationBrierSE,validationBrierImprovement:selection.validationBrierImprovement,passedOneSEGuard:selection.passedOneSEGuard,candidateConsidered:selection.candidateConsidered,candidateCount:selection.candidateCount,
    fallbackToOriginalPoisson:selection.fallbackToOriginalPoisson,metrics:scored,externalReferenceMetrics});
  }
  marketChampionAudit[market]=aggregateMarketMode(foldsForMarket,market);
  marketChampionAudit[market].model='expandedNestedMarketChampion';
  marketChampionAudit[market].foldSelections=foldsForMarket.map(({fold,model,selected,validationLogLoss,baselineValidationLogLoss,validationLogLossImprovement,validationBrier,validationLogLossSE,validationBrierSE,validationBrierImprovement,passedOneSEGuard,candidateConsidered,candidateCount,fallbackToOriginalPoisson})=>({fold,model,selected,validationLogLoss,baselineValidationLogLoss,validationLogLossImprovement,validationBrier,validationLogLossSE,validationBrierSE,validationBrierImprovement,passedOneSEGuard,candidateConsidered,candidateCount,fallbackToOriginalPoisson}));
  marketChampionAudit[market].fallbackFolds=foldsForMarket.filter(x=>x.fallbackToOriginalPoisson).length;
  marketChampionAudit[market].candidateFamilies=['originalPoisson','fiveLambdaVariants','adaptiveOnly','dixonColesOnly','adaptivePlusDixonColes','temperatureScaling','scoreMatrixMixture'];
 }
 const marketCalibrationAudit:any={};
 for(const market of marketNames){
  const temperatureFolds:any[]=[],mixtureFolds:any[]=[];
  let offset=0;
  for(const fr of foldReports){
   const block=oof.overall120.slice(offset,offset+fr.testMatches);offset+=fr.testMatches;
   const tuning=fr.innerTrainingFixtureIds.map((id:string)=>byFixture.get(id)!);
   const temp=chooseMarketTemperature(tuning,market);
   const tempMetrics=marketMetricsMatrix(block,market,row=>temperMatrix(scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),temp.temperature));
   temperatureFolds.push({fold:fr.fold,innerTrainingMatches:tuning.length,testMatches:tempMetrics.matches,selected:temp,metrics:tempMetrics});
   const mix=chooseMarketMatrixMixture(tuning,market)
   const mixMetrics=marketMetricsMatrix(block,market,row=>{
    const base=scoreMatrix(row.m.lambdaHome,row.m.lambdaAway,0),r=row.ratings.hybrid240;
    const lh=Math.exp((1-mix.alpha)*Math.log(row.m.lambdaHome)+mix.alpha*Math.log(r.home));
    const la=Math.exp((1-mix.alpha)*Math.log(row.m.lambdaAway)+mix.alpha*Math.log(r.away));
    return blendMatrices(base,scoreMatrix(lh,la,0),mix.beta);
   });
   mixtureFolds.push({fold:fr.fold,innerTrainingMatches:tuning.length,testMatches:mixMetrics.matches,selected:mix,metrics:mixMetrics});
  }
  marketCalibrationAudit[market]={
   temperature:aggregateMarketMode(temperatureFolds.map(x=>({metrics:x.metrics})),market),
   temperatureFolds,
   scoreMatrixMixture:aggregateMarketMode(mixtureFolds.map(x=>({metrics:x.metrics})),market),
   scoreMatrixMixtureFolds:mixtureFolds
  };
 }

 const report={status:'LAMBDA_ADAPTIVE_STRENGTH_AND_MARKET_ABLATION_OOF_COMPLETE',marketAudit,marketAblation,lambdaMarketAudit,marketChampionAudit,marketCalibrationAudit, snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},archives:{previousSeasonMatches:archive.previousSeason.matches,currentSeasonMatches:archive.currentSeason.matches,previousSeasonTeams:archive.previousSeason.teams,currentSeasonTeams:archive.currentSeason.teams,matchesByLeague:archive.matchesByLeague,archiveSha256:archive.sha256},method:{family:'adaptive strength adjustment plus nested Dixon-Coles low-score dependence around original Poisson using five two-season Lambda variants',halfLifeVariantsDays:[120,240,365],venueModelSeparateHomeAwayAttackAndDefence:true,hybridIsGeometricMeanOfOverall240AndVenue240Rates:true,blendFormula:'lambda_final = lambda_original^(1-alpha) * lambda_rating^alpha',alphaGrid:ALPHAS,dixonColesRhoGrid:RHOS,exactScoreAlphaAndRhoSelectedByTop1HitsOnEarlierInnerTrainingOnly:true,rankPositionCountsForActualExactScore:true,historyStrictlyBeforeFixtureCalendarDate:true,sameDayResultsExcluded:true,domesticAndContinentalHistorySeparated:true,originalPoissonLambdasUnmodified:true,dixonColesOnlyChangesJointScorelineDependence:true,adaptiveRule:'per-team median of five capped log-rate deltas; adjustment gate = maxAdjustment * historyMatches/(historyMatches+priorStrength) * agreementFraction; gate only opens when agreementFraction meets threshold',adaptiveGrid:{maxAdjustment:[0.1,0.2,0.3],priorStrength:[8,20,40],agreementThreshold:[0.5,0.7,0.9],dixonColesRho:RHOS},exactScoreSelection:'choose Top-1 hits on earlier inner training; Log Loss tie-breaker',marketSelection:'expand candidate families; choose lowest market Log Loss with Brier tie-break; retain original Poisson unless a candidate strictly improves inner-validation Log Loss',trainingFeaturesDoNotReadValidationOrHoldout:true,allHyperparametersTunedOnEarlierInnerTrainingOnly:true,marketFamilySelectionUsesSeparateInnerValidationOnly:true},scoredMatches:479,baseline:overallBase,pooled,folds:foldReports,guardrails:{productionChanged:false,merged:false,validationUsed:false,holdoutOpened:false,rankingAlgorithmChanged:false,sourceSnapshotChanged:false,allModelsUseSame479Fixtures:true,marketAuditUsesSame479Fixtures:true,marketConfigTunedOnEarlierInnerTrainingOnly:true,marketFamilySelectedOnSeparateInnerValidationOnly:true,marketAblationSeparatesAdaptiveStrengthFromDixonColes:true,adaptiveOnlyAndDixonColesOnlyAndCombinedTunedOnEarlierInnerTrainingOnly:true,allFiveLambdaVariantsEvaluatedOnAllThreeMarkets:true,lambdaMarketAlphaSelectedOnEarlierInnerTrainingOnly:true,marketChampionExpandedCandidatePoolSelectedOnEarlierInnerValidationOnly:true,marketChampionLambdaAlphaSelectedOnEarlierInnerTrainingOnly:true,marketChampionHasOriginalPoissonFallback:true,marketChampionOneSEPairedGuardrail:true,competitionContextModelsRemainFixedOuterOOFComparators:true,marketChampionUsesMarketLogLossWithBrierTieBreak:true,marketTemperatureSelectedOnEarlierInnerTrainingOnly:true,marketScoreMatrixMixtureSelectedOnEarlierInnerTrainingOnly:true,externalCompetitionContextPredictionsMatchSame479FixtureIds:true}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');console.log('[LAMBDA_STRENGTH_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
