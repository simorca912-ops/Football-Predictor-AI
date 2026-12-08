import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';

type Fixture={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type Cell={home:number;away:number;p:number};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT='artifacts/exact-score-top5-rank-hit-rates-933-report.json';
const TRAIN_N=594,VALID_N=339,MIN_LOCAL=60,Q_STEPS=950,EPS=1e-12;
function abort(s:string):never{throw new Error('[TOP5_RANK_AUDIT_ABORTED] '+s);}
function fact(n:number){let x=0;for(let i=2;i<=n;i++)x+=Math.log(i);return x;}
function poisLog(k:number,l:number){if(l===0)return k===0?0:Number.NEGATIVE_INFINITY;if(k<0)return Number.NEGATIVE_INFINITY;return -l+k*Math.log(l)-fact(k);}
function bivPmf(h:number,a:number,lh:number,la:number,q:number){
 const shared=q*Math.min(lh,la),ho=lh-shared,ao=la-shared;let sum=0;
 for(let k=0;k<=Math.min(h,a);k++)sum+=Math.exp(poisLog(k,shared)+poisLog(h-k,ho)+poisLog(a-k,ao));
 return sum;
}
function fitQ(rows:Fixture[]){
 let bestQ=0,bestLL=Number.NEGATIVE_INFINITY;
 for(let i=0;i<=Q_STEPS;i++){const q=i/Q_STEPS*.95;let ll=0;
  for(const r of rows){const p=bivPmf(r.actualHomeGoals,r.actualAwayGoals,r.lambdaHome,r.lambdaAway,q);if(!Number.isFinite(p)||p<=0){ll=Number.NEGATIVE_INFINITY;break;}ll+=Math.log(p);}
  if(ll>bestLL){bestLL=ll;bestQ=q;}
 }
 return {q:Number(bestQ.toFixed(6)),n:rows.length,logLikelihood:bestLL};
}
function distribution(r:Fixture,kind:'poisson'|'bivariate',q=0):Cell[]{
 const mh=poissonTailSafeMaxGoals(r.lambdaHome),ma=poissonTailSafeMaxGoals(r.lambdaAway),out:Cell[]=[];let mass=0;
 const hp=(kind==='poisson'||q===0)?Array.from({length:mh+1},(_,i)=>poissonPmf(i,r.lambdaHome)):null;
 const ap=(kind==='poisson'||q===0)?Array.from({length:ma+1},(_,i)=>poissonPmf(i,r.lambdaAway)):null;
 for(let h=0;h<=mh;h++)for(let a=0;a<=ma;a++){
  const p=(kind==='poisson'||q===0)?hp![h]*ap![a]:bivPmf(h,a,r.lambdaHome,r.lambdaAway,q);
  if(!Number.isFinite(p)||p<0)abort('Invalid cell probability '+r.fixtureId);
  out.push({home:h,away:a,p});mass+=p;
 }
 if(!Number.isFinite(mass)||mass<=0||Math.abs(1-mass)>1e-8)abort('Score matrix mass check failed '+r.fixtureId+' '+mass);
 return out.map(c=>({...c,p:c.p/mass}));
}
function rankHit(rows:Fixture[],kind:'poisson'|'bivariate',qMap:Map<string,number>){
 const rankCounts=[0,0,0,0,0],outside=0;let top1=0,top3=0,top5=0;
 const perMatch:any[]=[];
 for(const r of rows){
  const q=qMap.get(r.league)??0,dist=distribution(r,kind,q);
  dist.sort((a,b)=>Math.abs(b.p-a.p)<=1e-14?(a.home-b.home||a.away-b.away):(b.p-a.p));
  const top=dist.slice(0,5),actual=top.findIndex(c=>c.home===r.actualHomeGoals&&c.away===r.actualAwayGoals);
  if(actual>=0)rankCounts[actual]++;
  const key=r.actualHomeGoals+'-'+r.actualAwayGoals;
  if(actual===0)top1++;if(actual>=0&&actual<3)top3++;if(actual>=0)top5++;
  perMatch.push({fixtureId:r.fixtureId,league:r.league,actualScore:key,actualRank:actual<0?null:actual+1,top5:top.map((c,i)=>({rank:i+1,score:c.home+'-'+c.away,probability:c.p}))});
 }
 const n=rows.length,percent=(x:number)=>100*x/n;
 return {matches:n,rankCounts:rankCounts.map((count,i)=>({rank:i+1,count,percent:percent(count)})),
  outsideTop5:{count:n-top5,percent:percent(n-top5)},cumulative:{top1:{count:top1,percent:percent(top1)},top3:{count:top3,percent:percent(top3)},top5:{count:top5,percent:percent(top5)}},
  rankSumCheck:rankCounts.reduce((a,b)=>a+b,0),perMatch};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),rows=JSON.parse(raw) as Fixture[];
 const sha=createHash('sha256').update(raw).digest('hex');
 if(rows.length!==933||manifest.fixtureCount!==933||manifest.inputSha256!==sha)abort('Frozen snapshot/hash mismatch');
 const ids=new Set<string>();
 for(const r of rows){if(!r.fixtureId||ids.has(r.fixtureId))abort('Duplicate fixture ID');ids.add(r.fixtureId);
  if(r.sourceCohort!=='exploratory-933'||r.walkForwardAsOf!==true||r.matchDate>=manifest.holdoutStartDate||Date.parse(r.historyCutoffUtc)>=Date.parse(r.kickoffUtc))abort('Cohort, walk-forward, or holdout guard failed');
  if(![r.lambdaHome,r.lambdaAway].every(x=>Number.isFinite(x)&&x>0)||![r.actualHomeGoals,r.actualAwayGoals].every(x=>Number.isInteger(x)&&x>=0))abort('Invalid fixture values');
 }
 const sorted=[...rows].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=sorted.slice(0,TRAIN_N),valid=sorted.slice(TRAIN_N);
 if(train.length!==TRAIN_N||valid.length!==VALID_N||train.at(-1)!.matchDate>=valid[0].matchDate)abort('Chronological split mismatch');
 const pooled=fitQ(train),byLeague=new Map<string,Fixture[]>();
 for(const r of train)byLeague.set(r.league,[...(byLeague.get(r.league)??[]),r]);
 const localFit:Record<string,unknown>={},localQ=new Map<string,number>(),pooledQ=new Map<string,number>();
 for(const league of new Set(valid.map(r=>r.league))){
  const sample=byLeague.get(league)??[],fit=sample.length>=MIN_LOCAL?fitQ(sample):pooled;
  localQ.set(league,fit.q);pooledQ.set(league,pooled.q);
  localFit[league]={...fit,fittedLocally:sample.length>=MIN_LOCAL};
 }
 const poisson=rankHit(valid,'poisson',new Map()),bivariateLocal=rankHit(valid,'bivariate',localQ),bivariatePooled=rankHit(valid,'bivariate',pooledQ);
 for(const x of [poisson,bivariateLocal,bivariatePooled]){
  if(x.rankSumCheck!==x.cumulative.top5.count)abort('Top5 rank-count reconciliation failed');
  if(x.cumulative.top1.count!==x.rankCounts[0].count||x.cumulative.top3.count!==x.rankCounts.slice(0,3).reduce((s,v)=>s+v.count,0))abort('Cumulative reconciliation failed');
 }
 const report={status:'EXACT_SCORE_TOP5_RANK_HIT_RATES_FROZEN_933_COMPLETE',
  protocol:'For each of the untouched 339 chronological validation fixtures, rank all scorelines by model probability descending; probabilities within 1e-14 are treated as ties and ordered by home goals then away goals ascending; when q=0 the bivariate distribution uses the exact independent-Poisson product to avoid floating-point rank drift. Record the exact rank of the observed score within top five. The Bivariate q values are fitted on the fixed 594 training fixtures only (league-local when >=60, otherwise pooled).',
  input:{path:INPUT,sha256:sha,fixtures:rows.length},split:{training:train.length,validation:valid.length,uniqueFixtureIds:ids.size,droppedRows:0,trainingDates:[train[0].matchDate,train.at(-1)!.matchDate],validationDates:[valid[0].matchDate,valid.at(-1)!.matchDate]},
  bivariateCalibration:{pooledTrainingFit:pooled,leagueFits:localFit},results:{poisson,bivariatePoissonLeagueSpecific:bivariateLocal,bivariatePoissonPooled:bivariatePooled},
  reconciliation:{poissonTop1MatchesPriorBaseline:poisson.cumulative.top1.count,poissonTop3MatchesPriorBaseline:poisson.cumulative.top3.count,poissonTop5MatchesPriorBaseline:poisson.cumulative.top5.count,allRankCountsSumToTop5:true,holdoutOpened:false,productionChanged:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2));console.log('[EXACT_SCORE_TOP5_RANK_HIT_RATES_933_FINAL]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
