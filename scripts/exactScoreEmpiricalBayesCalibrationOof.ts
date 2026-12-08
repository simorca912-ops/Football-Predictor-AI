import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number};
type Pair={llDiff:number;hitDiff:number;top5Diff:number;mrrDiff:number;brierDiff:number};
type Params={eta:number;priorStrength:number;offsets:number[][]};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json',MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json',OUTPUT='artifacts/exact-score-empirical-bayes-oof-report.json';
const EXPECTED_HASH='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44',BUFFER_MS=6*60*60*1000;
const PRIOR_GRID=[5,10,20,40,80,160],ETA_GRID=[0,0.1,0.2,0.35,0.5,0.75,1];
function abort(s:string):never{throw new Error('[EXACT_SCORE_EMPIRICAL_BAYES_ABORT] '+s)}
function pmf(l:number,g:number){if(!(l>0)||g<0||!Number.isInteger(g))return 0;let p=Math.exp(-l);for(let i=1;i<=g;i++)p*=l/i;return p;}
function bucket(g:number){return Math.min(g,6)}
function bucketDist(l:number){const p=Array.from({length:6},(_,g)=>pmf(l,g));p.push(Math.max(0,1-p.reduce((a,b)=>a+b,0)));return p;}
function fitOffsets(rows:Match[],prior:number){
 if(!rows.length)abort('empty inner-training block');
 const obs=Array.from({length:7},()=>Array(7).fill(0)),exp=Array.from({length:7},()=>Array(7).fill(0));
 for(const r of rows){if(!(r.lambdaHome>0&&r.lambdaAway>0))abort('invalid lambda');const h=bucketDist(r.lambdaHome),a=bucketDist(r.lambdaAway);for(let i=0;i<7;i++)for(let j=0;j<7;j++)exp[i][j]+=h[i]*a[j];obs[bucket(r.actualHomeGoals)][bucket(r.actualAwayGoals)]++;}
 const total=exp.flat().reduce((a,b)=>a+b,0);
 return Array.from({length:7},(_,i)=>Array.from({length:7},(_,j)=>{const share=exp[i][j]/Math.max(1,total),ratio=(obs[i][j]+prior*share)/(exp[i][j]+prior*share);return Math.max(-1.5,Math.min(1.5,Math.log(Math.max(1e-9,ratio))));}));
}
function zNorm(lh:number,la:number,off:number[][],eta:number){const h=bucketDist(lh),a=bucketDist(la);let z=0;for(let i=0;i<7;i++)for(let j=0;j<7;j++)z+=h[i]*a[j]*Math.exp(eta*off[i][j]);return Math.max(1e-15,z);}
function exactP(lh:number,la:number,h:number,a:number,off:number[][],eta:number,z:number){return pmf(lh,h)*pmf(la,a)*Math.exp(eta*off[bucket(h)][bucket(a)])/z;}
function scoreRank(lh:number,la:number,off:number[][],eta:number,z:number){const xs:Array<{score:string;p:number}>=[];for(let h=0;h<10;h++)for(let a=0;a<10;a++)xs.push({score:h+'-'+a,p:exactP(lh,la,h,a,off,eta,z)});xs.sort((a,b)=>b.p-a.p);return xs;}
function metrics(rows:Match[],params:Params){
 let t1=0,b1=0,t5=0,b5=0,ll=0,bll=0,br=0,bbr=0,mrr=0,bmrr=0;const ranks=[0,0,0,0,0],baseRanks=[0,0,0,0,0],pairs:Pair[]=[];
 const zero=Array.from({length:7},()=>Array(7).fill(0));
 for(const r of rows){
  const lh=r.lambdaHome,la=r.lambdaAway,z=zNorm(lh,la,params.offsets,params.eta),actual=r.actualHomeGoals+'-'+r.actualAwayGoals;
  const ranked=scoreRank(lh,la,params.offsets,params.eta,z),baseRanked=scoreRank(lh,la,zero,0,1);
  const rank=ranked.findIndex(x=>x.score===actual)+1,baseRank=baseRanked.findIndex(x=>x.score===actual)+1;
  const hit=Number(rank===1),baseHit=Number(baseRank===1),hit5=Number(rank>=1&&rank<=5),baseHit5=Number(baseRank>=1&&baseRank<=5),rr=rank>0?1/rank:0,brr=baseRank>0?1/baseRank:0;
  if(rank>=1&&rank<=5)ranks[rank-1]++;if(baseRank>=1&&baseRank<=5)baseRanks[baseRank-1]++;
  const p=exactP(lh,la,r.actualHomeGoals,r.actualAwayGoals,params.offsets,params.eta,z),bp=pmf(lh,r.actualHomeGoals)*pmf(la,r.actualAwayGoals);
  const l=-Math.log(Math.max(1e-15,p)),bl=-Math.log(Math.max(1e-15,bp)),ph=bucketDist(lh),pa=bucketDist(la);let scoreBrier=0,baseBrier=0;
  for(let i=0;i<7;i++)for(let j=0;j<7;j++){const y=Number(i===bucket(r.actualHomeGoals)&&j===bucket(r.actualAwayGoals)),ap=ph[i]*pa[j]*Math.exp(params.eta*params.offsets[i][j])/z,bpBucket=ph[i]*pa[j];scoreBrier+=(ap-y)**2;baseBrier+=(bpBucket-y)**2;}
  t1+=hit;b1+=baseHit;t5+=hit5;b5+=baseHit5;ll+=l;bll+=bl;br+=scoreBrier;bbr+=baseBrier;mrr+=rr;bmrr+=brr;
  pairs.push({llDiff:l-bl,hitDiff:hit-baseHit,top5Diff:hit5-baseHit5,mrrDiff:rr-brr,brierDiff:scoreBrier-baseBrier});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,top1Hits:t1,baselineTop1Hits:b1,top5Hits:t5,baselineTop5Hits:b5,rankCounts:ranks,baselineRankCounts:baseRanks,meanExactScoreLogLoss:ll/n,baselineMeanExactScoreLogLoss:bll/n,meanBucketedBrier:br/n,baselineMeanBucketedBrier:bbr/n,meanReciprocalRank:mrr/n,baselineMeanReciprocalRank:bmrr/n,pairs};
}
function meanSe(xs:number[]){const n=xs.length,mean=xs.reduce((a,b)=>a+b,0)/Math.max(1,n),v=n>1?xs.reduce((s,x)=>s+(x-mean)**2,0)/(n-1):0;return {mean,se:Math.sqrt(v/Math.max(1,n))};}
function bootstrap(pairs:Pair[]){
 const n=pairs.length;let seed=20261208;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const keys:Array<keyof Pair>=['llDiff','hitDiff','top5Diff','mrrDiff','brierDiff'],samples:Record<keyof Pair,number[]>={llDiff:[],hitDiff:[],top5Diff:[],mrrDiff:[],brierDiff:[]};
 for(let b=0;b<2000;b++){const sums:Record<keyof Pair,number>={llDiff:0,hitDiff:0,top5Diff:0,mrrDiff:0,brierDiff:0};for(let i=0;i<n;i++){const p=pairs[Math.floor(rand()*n)];for(const k of keys)sums[k]+=p[k];}for(const k of keys)samples[k].push(sums[k]/n);}
 const ci=(x:number[])=>{x.sort((a,b)=>a-b);return [+x[Math.floor(.025*x.length)].toFixed(6),+x[Math.floor(.975*x.length)].toFixed(6)];};
 return {logLossDelta95CI:ci(samples.llDiff),top1RateDelta95CI:ci(samples.hitDiff),top5RateDelta95CI:ci(samples.top5Diff),meanReciprocalRankDelta95CI:ci(samples.mrrDiff),bucketedBrierDelta95CI:ci(samples.brierDiff)};
}
function selectParams(train:Match[],validation:Match[]){
 let bestParams:Params={eta:0,priorStrength:80,offsets:fitOffsets(train,80)},best=metrics(validation,bestParams),candidateCount=0;
 for(const priorStrength of PRIOR_GRID){const offsets=fitOffsets(train,priorStrength);for(const eta of ETA_GRID){candidateCount++;const p={eta,priorStrength,offsets},m=metrics(validation,p);
  if(m.top1Hits>best.top1Hits||(m.top1Hits===best.top1Hits&&m.meanExactScoreLogLoss<best.meanExactScoreLogLoss-1e-12)||(m.top1Hits===best.top1Hits&&Math.abs(m.meanExactScoreLogLoss-best.meanExactScoreLogLoss)<=1e-12&&m.top5Hits>best.top5Hits)){bestParams=p;best=m;}
 }}
 const hit=meanSe(best.pairs.map(p=>p.hitDiff)),loss=meanSe(best.pairs.map(p=>p.llDiff)),passed=hit.mean>hit.se&&loss.mean<=loss.se;
 if(!passed){bestParams={eta:0,priorStrength:80,offsets:fitOffsets(train,80)};best=metrics(validation,bestParams);}
 return {params:bestParams,validation:best,candidateCount,pairedTop1Improvement:hit.mean,pairedTop1SE:hit.se,pairedLogLossDelta:loss.mean,pairedLogLossSE:loss.se,passedOneSEGuard:passed,fallbackToPoisson:!passed};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Match[],hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||hash!==EXPECTED_HASH||manifest.inputSha256!==hash)abort('frozen 933 snapshot hash/count mismatch');
 if(all.some(m=>!(m.lambdaHome>0&&m.lambdaAway>0)||!Number.isFinite(m.lambdaHome)||!Number.isFinite(m.lambdaAway)))abort('invalid Poisson lambda');
 const ordered=[...all].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId)),train=ordered.slice(0,594),dates=[...new Set(train.map(x=>x.matchDate))].sort();
 const warm=dates.findIndex(d=>train.filter(x=>x.matchDate<=d).length>=100)+1,remaining=dates.slice(warm),folds=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const foldReports:any[]=[],pairs:Pair[]=[];let t1=0,b1=0,t5=0,b5=0,ll=0,bll=0,br=0,bbr=0,mrr=0,bmrr=0;const ranks=[0,0,0,0,0],baseRanks=[0,0,0,0,0];
 for(let fi=0;fi<folds.length;fi++){
  const ds=new Set(folds[fi]);if(!ds.size)continue;const test=train.filter(m=>ds.has(m.matchDate)),first=Math.min(...test.map(m=>Date.parse(m.kickoffUtc)));
  const past=train.filter(m=>!ds.has(m.matchDate)&&Date.parse(m.kickoffUtc)+BUFFER_MS<=first).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)abort('walk-forward fold has fewer than 100 prior training matches');
  const cut=Math.max(80,Math.floor(past.length*.8)),innerTrain=past.slice(0,cut),innerValidation=past.slice(cut),sel=selectParams(innerTrain,innerValidation),scored=metrics(test,sel.params);
  t1+=scored.top1Hits;b1+=scored.baselineTop1Hits;t5+=scored.top5Hits;b5+=scored.baselineTop5Hits;ll+=scored.meanExactScoreLogLoss*scored.matches;bll+=scored.baselineMeanExactScoreLogLoss*scored.matches;br+=scored.meanBucketedBrier*scored.matches;bbr+=scored.baselineMeanBucketedBrier*scored.matches;mrr+=scored.meanReciprocalRank*scored.matches;bmrr+=scored.baselineMeanReciprocalRank*scored.matches;
  for(let i=0;i<5;i++){ranks[i]+=scored.rankCounts[i];baseRanks[i]+=scored.baselineRankCounts[i];}pairs.push(...scored.pairs);
  foldReports.push({fold:fi+1,priorTrainingMatches:past.length,innerTrainingMatches:innerTrain.length,innerValidationMatches:innerValidation.length,testMatches:test.length,selected:{eta:sel.params.eta,priorStrength:sel.params.priorStrength,candidateCount:sel.candidateCount,pairedTop1Improvement:sel.pairedTop1Improvement,pairedTop1SE:sel.pairedTop1SE,pairedLogLossDelta:sel.pairedLogLossDelta,pairedLogLossSE:sel.pairedLogLossSE,passedOneSEGuard:sel.passedOneSEGuard,fallbackToPoisson:sel.fallbackToPoisson},validation:{top1Hits:sel.validation.top1Hits,baselineTop1Hits:sel.validation.baselineTop1Hits,top5Hits:sel.validation.top5Hits,baselineTop5Hits:sel.validation.baselineTop5Hits,meanExactScoreLogLoss:sel.validation.meanExactScoreLogLoss,baselineMeanExactScoreLogLoss:sel.validation.baselineMeanExactScoreLogLoss},heldOut:scored});
 }
 const n=pairs.length;if(n!==479)abort('expected exactly 479 outer OOF matches');
 const report={status:'EXACT_SCORE_EMPIRICAL_BAYES_OOF_COMPLETE',snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},method:{family:'regularized empirical-Bayes scoreline residual correction on original Poisson matrix',bucketGrid:'0,1,2,3,4,5,6+ goals for home and away',priorStrengthGrid:PRIOR_GRID,etaGrid:ETA_GRID,offsetFit:'observed bucket counts versus summed Poisson expected probabilities with log-ratio shrinkage',offsetsFittedOnEarlierInnerTrainingOnly:true,hyperparametersSelectedOnSeparateInnerValidationByTop1WithLogLossTieBreak:true,oneStandardErrorGuard:'paired Top-1 improvement > one SE and Log Loss non-inferiority within one SE, otherwise Poisson fallback',outerOofScoredOnce:true,sameDayFixturesBatched:true,priorResultBufferHours:6,originalPoissonLambdasUnmodified:true},scoredMatches:n,top1Hits:t1,baselineTop1Hits:b1,top1Rate:+(t1/n).toFixed(6),baselineTop1Rate:+(b1/n).toFixed(6),top5Hits:t5,baselineTop5Hits:b5,top5Rate:+(t5/n).toFixed(6),baselineTop5Rate:+(b5/n).toFixed(6),rankCounts:ranks,baselineRankCounts:baseRanks,meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(bll/n).toFixed(6),meanBucketedBrier:+(br/n).toFixed(6),baselineMeanBucketedBrier:+(bbr/n).toFixed(6),meanReciprocalRank:+(mrr/n).toFixed(6),baselineMeanReciprocalRank:+(bmrr/n).toFixed(6),deltaMeanReciprocalRank:+((mrr-bmrr)/n).toFixed(6),bootstrap:bootstrap(pairs),folds:foldReports,guardrails:{productionChanged:false,merged:false,holdoutOpened:false,allModelsUseSame479OuterOofFixtures:true,allOffsetsFittedOnEarlierInnerTrainingOnly:true,hyperparametersSelectedOnSeparateInnerValidationOnly:true,oneSEPoissonFallbackEnabled:true}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');console.log('[EXACT_SCORE_EMPIRICAL_BAYES_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
