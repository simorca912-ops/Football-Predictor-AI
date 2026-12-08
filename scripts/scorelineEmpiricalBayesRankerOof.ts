import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match = { fixtureId:string; matchDate:string; kickoffUtc:string; league:string; homeTeamId:string; awayTeamId:string; lambdaHome:number; lambdaAway:number; actualHomeGoals:number; actualAwayGoals:number };
type Pair = { llDiff:number; hitDiff:number };
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT='artifacts/scoreline-empirical-bayes-ranker-oof-report.json';
const EXPECTED_HASH='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44';
const K_GRID=[0.5,1,2,5,10,20,50,100,500,1000000];
const CELLS=6;
function abort(s:string):never{throw new Error('[SCORELINE_RANKER_ABORT] '+s)}
function pmf(l:number,g:number){if(!(l>0)||g<0||!Number.isInteger(g))return 0;let p=Math.exp(-l);for(let i=1;i<=g;i++)p*=l/i;return p;}
function tail(l:number){return Math.max(0,1-Array.from({length:10},(_,g)=>pmf(l,g)).reduce((a,b)=>a+b,0));}
function clamp(x:number,a:number,b:number){return Math.max(a,Math.min(b,x));}
function fitFactors(rows:Match[],k:number){
 const observed=Array.from({length:CELLS},()=>Array(CELLS).fill(0));
 const expected=Array.from({length:CELLS},()=>Array(CELLS).fill(0));
 for(const m of rows){
  for(let h=0;h<CELLS;h++)for(let a=0;a<CELLS;a++)expected[h][a]+=pmf(m.lambdaHome,h)*pmf(m.lambdaAway,a);
  if(m.actualHomeGoals<CELLS&&m.actualAwayGoals<CELLS)observed[m.actualHomeGoals][m.actualAwayGoals]++;
 }
 const factors:Record<string,number>={};
 for(let h=0;h<CELLS;h++)for(let a=0;a<CELLS;a++)factors[h+'-'+a]=clamp((observed[h][a]+k)/(expected[h][a]+k),0.5,2);
 return factors;
}
function matrix(lh:number,la:number,factors:Record<string,number>){
 const p:number[][]=Array.from({length:11},()=>Array(11).fill(0));let z=0;
 for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){
  const ph=h===10?tail(lh):pmf(lh,h),pa=a===10?tail(la):pmf(la,a);
  const f=h<CELLS&&a<CELLS?(factors[h+'-'+a]??1):1;
  p[h][a]=ph*pa*f;z+=p[h][a];
 }
 if(!(z>0)||!Number.isFinite(z))abort('scoreline matrix normalization failed');
 for(let h=0;h<=10;h++)for(let a=0;a<=10;a++)p[h][a]/=z;
 return {p,z};
}
const IDENTITY:Record<string,number>={};
function metrics(rows:Match[],factors:Record<string,number>){
 let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0;
 const rankCounts=[0,0,0,0,0],baseRankCounts=[0,0,0,0,0],pairs:Pair[]=[];
 for(const m of rows){
  const c=matrix(m.lambdaHome,m.lambdaAway,factors),b=matrix(m.lambdaHome,m.lambdaAway,IDENTITY);
  const ranked=(p:number[][])=>Array.from({length:100},(_,i)=>({h:Math.floor(i/10),a:i%10,p:p[Math.floor(i/10)][i%10]})).sort((x,y)=>y.p-x.p);
  const cr=ranked(c.p),br=ranked(b.p),actual=m.actualHomeGoals+'-'+m.actualAwayGoals;
  const ci=cr.findIndex(x=>x.h+'-'+x.a===actual),bi=br.findIndex(x=>x.h+'-'+x.a===actual);
  const ch=Number(ci===0),bh=Number(bi===0);hits+=ch;baseHits+=bh;
  if(ci>=0&&ci<5)rankCounts[ci]++;if(bi>=0&&bi<5)baseRankCounts[bi]++;
  const f=m.actualHomeGoals<CELLS&&m.actualAwayGoals<CELLS?(factors[actual]??1):1;
  const cp=pmf(m.lambdaHome,m.actualHomeGoals)*pmf(m.lambdaAway,m.actualAwayGoals)*f/c.z;
  const bp=pmf(m.lambdaHome,m.actualHomeGoals)*pmf(m.lambdaAway,m.actualAwayGoals);
  const l=-Math.log(Math.max(1e-15,cp)),bl=-Math.log(Math.max(1e-15,bp));ll+=l;baseLl+=bl;
  let bs=0,bbs=0;
  for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){
   const target=Number(Math.min(m.actualHomeGoals,10)===h&&Math.min(m.actualAwayGoals,10)===a);
   bs+=(c.p[h][a]-target)**2;bbs+=(b.p[h][a]-target)**2;
  }
  brier+=bs;baseBrier+=bbs;pairs.push({llDiff:l-bl,hitDiff:ch-bh});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),rankCounts,baselineRankCounts:baseRankCounts,top5Hits:rankCounts.reduce((a,b)=>a+b,0),baselineTop5Hits:baseRankCounts.reduce((a,b)=>a+b,0),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),pairs};
}
function chooseK(train:Match[],validation:Match[]){
 let best={k:1000000,top1Hits:-1,loss:Infinity};
 for(const k of K_GRID){const f=fitFactors(train,k),m=metrics(validation,f);if(m.top1Hits>best.top1Hits||(m.top1Hits===best.top1Hits&&m.meanExactScoreLogLoss<best.loss))best={k,top1Hits:m.top1Hits,loss:m.meanExactScoreLogLoss};}
 return best;
}
function bootstrapCI(pairs:Pair[]){
 const n=pairs.length;if(!n)return null;let seed=20261208;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const ll:number[]=[],hit:number[]=[];
 for(let b=0;b<2000;b++){let l=0,h=0;for(let i=0;i<n;i++){const p=pairs[Math.floor(rand()*n)];l+=p.llDiff;h+=p.hitDiff;}ll.push(l/n);hit.push(h/n);}
 ll.sort((a,b)=>a-b);hit.sort((a,b)=>a-b);
 return {logLossDelta95CI:[+ll[Math.floor(.025*ll.length)].toFixed(6),+ll[Math.floor(.975*ll.length)].toFixed(6)],top1RateDelta95CI:[+hit[Math.floor(.025*hit.length)].toFixed(6),+hit[Math.floor(.975*hit.length)].toFixed(6)]};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Match[];
 const hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||hash!==EXPECTED_HASH||manifest.inputSha256!==hash)abort('frozen 933 snapshot hash/count mismatch');
 const ordered=[...all].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=ordered.slice(0,594),dates=[...new Set(train.map(x=>x.matchDate))].sort();
 const warm=dates.findIndex(d=>train.filter(x=>x.matchDate<=d).length>=100)+1,remaining=dates.slice(warm);
 const folds=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const foldReports:any[]=[],oof:Array<{rows:Match[];factors:Record<string,number>;selectedK:number}>=[];
 for(let fi=0;fi<folds.length;fi++){
  const testDates=new Set(folds[fi]);if(!testDates.size)continue;
  const test=train.filter(x=>testDates.has(x.matchDate)),firstDate=[...testDates].sort()[0];
  const past=train.filter(x=>x.matchDate<firstDate).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)abort('walk-forward fold has fewer than 100 strictly prior-date matches');
  const pastDates=[...new Set(past.map(x=>x.matchDate))].sort(),cut=Math.max(1,Math.floor(pastDates.length*.8));
  const innerTrainDates=new Set(pastDates.slice(0,cut)),innerTrain=past.filter(x=>innerTrainDates.has(x.matchDate)),innerValidation=past.filter(x=>!innerTrainDates.has(x.matchDate));
  if(innerTrain.length<50||innerValidation.length<10)abort('inner chronological train/validation split too small');
  const selected=chooseK(innerTrain,innerValidation),factors=fitFactors(past,selected.k),held=metrics(test,factors);
  oof.push({rows:test,factors,selectedK:selected.k});
  foldReports.push({fold:fi+1,priorMatches:past.length,innerTrainingMatches:innerTrain.length,innerValidationMatches:innerValidation.length,testMatches:test.length,selected,heldOut:((({pairs,...rest})=>rest)(held))});
 }
 const allPairs:Pair[]=[],rankCounts=[0,0,0,0,0],baseRankCounts=[0,0,0,0,0];
 let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0,n=0;
 for(const block of oof){
  const m=metrics(block.rows,block.factors);n+=m.matches;hits+=m.top1Hits;baseHits+=m.baselineTop1Hits;ll+=m.meanExactScoreLogLoss*m.matches;baseLl+=m.baselineMeanExactScoreLogLoss*m.matches;brier+=m.meanExactScoreBrier*m.matches;baseBrier+=m.baselineMeanExactScoreBrier*m.matches;
  for(let i=0;i<5;i++){rankCounts[i]+=m.rankCounts[i];baseRankCounts[i]+=m.baselineRankCounts[i];}allPairs.push(...m.pairs);
 }
 if(n!==479)abort('expected exactly 479 OOF test predictions');
 const pooled={matches:n,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),rankCounts,baselineRankCounts:baseRankCounts,top5Hits:rankCounts.reduce((a,b)=>a+b,0),baselineTop5Hits:baseRankCounts.reduce((a,b)=>a+b,0),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),bootstrap:bootstrapCI(allPairs),foldShrinkageK:oof.map(x=>x.selectedK)};
 const report={status:'SCORELINE_EMPIRICAL_BAYES_RANKER_OOF_COMPLETE',snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},method:{name:'empirical-Bayes scoreline-cell calibration',cells:'exact scorelines 0-0 through 5-5',factor:'clamp((observed count + k) / (expected Poisson count + k), 0.5, 2.0)',normalization:'renormalize full 11x11 score matrix after cell correction',shrinkageGrid:K_GRID,selection:'maximize Top-1 on earlier inner chronological validation; Log Loss tie-breaker',training:'only matches strictly earlier than the first date of each held-out fold; inner split by calendar dates; no same-day or future outcomes',baseline:'unchanged production Poisson score matrix',top1AndRankPositionsMeasured:true},scoredMatches:n,pooled,folds:foldReports,guardrails:{productionChanged:false,merged:false,validationUsed:false,holdoutOpened:false,allModelsUseSame479Fixtures:true,sameDayResultsExcluded:true,strictChronologicalDates:true}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');console.log('[SCORELINE_EMPIRICAL_BAYES_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
