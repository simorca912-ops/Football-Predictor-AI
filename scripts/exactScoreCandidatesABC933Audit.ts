import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Fixture = {
  fixtureId: string; matchDate: string; kickoffUtc: string; league: string;
  lambdaHome: number; lambdaAway: number; actualHomeGoals: number; actualAwayGoals: number;
  sourceCohort: string; walkForwardAsOf: boolean; historyCutoffUtc: string;
};
type Cell = { home: number; away: number; base: number; featuresB: number[]; featuresC: number[] };
type Prepared = { fixture: Fixture; cells: Cell[]; actualIndex: number };
type Weights = number[];
type Metrics = {
  n: number; rank1Hits: number; rank1Pct: number; rank3Hits: number; rank3Pct: number;
  top1Pct: number; top3Pct: number; top5Pct: number; logLoss: number; brier: number;
};
const INPUT = 'artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST = 'artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT = 'artifacts/exact-score-candidates-abc-933-report.json';
const EXPECTED = 933, TRAIN_N = 594, VALID_N = 339, EPS = 1e-12;
const FACTORS = [0.8, 0.9, 1.0, 1.1, 1.2];
const RIDGES = [0.05, 0.5, 5];
function abort(s: string): never { throw new Error('[ABC_933_ABORT] ' + s); }
function logFact(n: number): number { let x=0; for(let i=2;i<=n;i++) x+=Math.log(i); return x; }
function logPmf(k: number, l: number): number { return -l + k*Math.log(l) - logFact(k); }
function maxGoals(l: number): number {
  let p=Math.exp(-l), c=p, k=0;
  while(1-c>1e-12 && k<80){ k++; p*=l/k; c+=p; }
  return k;
}
function baseDistribution(r: Fixture): Cell[] {
  const mh=maxGoals(r.lambdaHome);
  const ma=maxGoals(r.lambdaAway);
  const cells: Cell[]=[];
  let mass=0;
  for(let h=0;h<=mh;h++) for(let a=0;a<=ma;a++){
    const lp=logPmf(h,r.lambdaHome)+logPmf(a,r.lambdaAway);
    const p=Math.exp(lp);
    const total=(h+a-r.lambdaHome-r.lambdaAway)/2;
    const diff=(h-a-r.lambdaHome+r.lambdaAway)/2;
    const fh=(h-r.lambdaHome)/2, fa=(a-r.lambdaAway)/2;
    const i00=Number(h===0&&a===0), i11=Number(h===1&&a===1);
    cells.push({
      home:h,away:a,base:p,
      featuresB:[i00,total,diff,fh,fa],
      featuresC:[i00,i11,total,diff,fh,fa]
    });
    mass+=p;
  }
  if(!Number.isFinite(mass)||mass<=0) abort('Bad Poisson mass '+r.fixtureId);
  for(const c of cells)c.base/=mass;
  const actualIndex=cells.findIndex(c=>c.home===r.actualHomeGoals&&c.away===r.actualAwayGoals);
  if(actualIndex<0) abort('Actual score missing from grid '+r.fixtureId);
  return cells;
}
function prepare(rows: Fixture[]): Prepared[] {
  return rows.map(f=>{const cells=baseDistribution(f);const actualIndex=cells.findIndex(c=>c.home===f.actualHomeGoals&&c.away===f.actualAwayGoals);if(actualIndex<0)abort('Actual score missing from prepared grid '+f.fixtureId);return {fixture:f,cells,actualIndex};});
}
function softmax(cells: Cell[], weights: Weights, mode: 'A'|'B'|'C', factor=1): number[] {
  const key=mode==='B'?'featuresB':'featuresC';
  const logs=cells.map(c=>Math.log(Math.max(EPS,c.base))+
    (mode==='A'?(c.home===1&&c.away===1?Math.log(factor):0):
      c[key].reduce((s,x,i)=>s+x*(weights[i]??0),0)));
  const max=Math.max(...logs);
  const exps=logs.map(x=>Math.exp(Math.max(-60,x-max)));
  const sum=exps.reduce((a,b)=>a+b,0);
  return exps.map(x=>x/sum);
}
function fitWeights(rows: Prepared[], mode: 'B'|'C', ridge: number): Weights {
  const dim=mode==='B'?5:6;
  let w=Array(dim).fill(0) as number[];
  const epochs=180, lr=0.075;
  for(let epoch=0;epoch<epochs;epoch++){
    const grad=Array(dim).fill(0) as number[];
    for(const row of rows){
      const ps=softmax(row.cells,w,mode);
      for(let j=0;j<row.cells.length;j++){
        const f=mode==='B'?row.cells[j].featuresB:row.cells[j].featuresC;
        const d=ps[j]-(j===row.actualIndex?1:0);
        for(let k=0;k<dim;k++)grad[k]+=d*f[k];
      }
    }
    for(let k=0;k<dim;k++){
      grad[k]=grad[k]/rows.length+ridge*w[k];
      w[k]-=lr*grad[k];
    }
  }
  return w;
}
function evaluate(rows: Prepared[], mode: 'A'|'B'|'C', params: {factor?:number;weights?:Weights}={}): Metrics {
  let rank1=0,rank3=0,top3=0,top5=0,ll=0,brier=0;
  for(const row of rows){
    const ps=mode==='A'?softmax(row.cells,[], 'A',params.factor??1):
      softmax(row.cells,params.weights??[],mode);
    const order=ps.map((p,i)=>({p,i})).sort((a,b)=>b.p-a.p||row.cells[a.i].home-row.cells[b.i].home||row.cells[a.i].away-row.cells[b.i].away);
    const r1=order[0].i, r3=order[2]?.i;
    if(r1===row.actualIndex)rank1++;
    if(r3===row.actualIndex)rank3++;
    if(order.slice(0,3).some(x=>x.i===row.actualIndex))top3++;
    if(order.slice(0,5).some(x=>x.i===row.actualIndex))top5++;
    ll-=Math.log(Math.max(EPS,ps[row.actualIndex]));
    for(let i=0;i<ps.length;i++)brier+=(ps[i]-(i===row.actualIndex?1:0))**2;
  }
  const n=rows.length;
  return {n,rank1Hits:rank1,rank1Pct:100*rank1/n,rank3Hits:rank3,rank3Pct:100*rank3/n,
    top1Pct:100*rank1/n,top3Pct:100*top3/n,top5Pct:100*top5/n,logLoss:ll/n,brier:brier/n};
}
function foldScore(rows: Prepared[], mode: 'A'|'B'|'C', factor:number, weights?:Weights): number {
  return evaluate(rows,mode,{factor,weights}).logLoss;
}
type DetailedArrays = { logLoss:number[]; brier:number[]; rank1:number[]; rank3:number[]; top3:number[]; top5:number[] };
function detailedArrays(rows: Prepared[], mode:'A'|'B'|'C', params:{factor?:number;weights?:Weights}={}): DetailedArrays {
  const out:DetailedArrays={logLoss:[],brier:[],rank1:[],rank3:[],top3:[],top5:[]};
  for(const row of rows){
    const ps=mode==='A'?softmax(row.cells,[],'A',params.factor??1):softmax(row.cells,params.weights??[],mode);
    const order=ps.map((p,i)=>({p,i})).sort((a,b)=>b.p-a.p||row.cells[a.i].home-row.cells[b.i].home||row.cells[a.i].away-row.cells[b.i].away);
    let br=0;
    for(let i=0;i<ps.length;i++)br+=(ps[i]-(i===row.actualIndex?1:0))**2;
    out.logLoss.push(-Math.log(Math.max(EPS,ps[row.actualIndex])));
    out.brier.push(br);
    out.rank1.push(Number(order[0].i===row.actualIndex));
    out.rank3.push(Number(order[2]?.i===row.actualIndex));
    out.top3.push(Number(order.slice(0,3).some(x=>x.i===row.actualIndex)));
    out.top5.push(Number(order.slice(0,5).some(x=>x.i===row.actualIndex)));
  }
  return out;
}
function pairedBootstrapImprovement(base:number[],candidate:number[],seed:number){
  if(base.length!==candidate.length||!base.length)abort('Paired bootstrap arrays do not align.');
  const diffs=base.map((x,i)=>x-candidate[i]),n=diffs.length,reps=10000;
  const mean=diffs.reduce((a,b)=>a+b,0)/n;
  let state=seed>>>0;
  const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};
  const samples:number[]=[];
  for(let r=0;r<reps;r++){let sum=0;for(let i=0;i<n;i++)sum+=diffs[Math.floor(random()*n)];samples.push(sum/n);}
  samples.sort((a,b)=>a-b);
  const q=(p:number)=>samples[Math.min(reps-1,Math.max(0,Math.floor(p*(reps-1))))];
  return {n,meanImprovement:+mean.toFixed(8),confidence95:[+q(.025).toFixed(8),+q(.975).toFixed(8)] as [number,number],replicates:reps};
}
function roundMetrics(m: Metrics): Metrics {
  return {n:m.n,rank1Hits:m.rank1Hits,rank1Pct:+m.rank1Pct.toFixed(4),rank3Hits:m.rank3Hits,
    rank3Pct:+m.rank3Pct.toFixed(4),top1Pct:+m.top1Pct.toFixed(4),top3Pct:+m.top3Pct.toFixed(4),
    top5Pct:+m.top5Pct.toFixed(4),logLoss:+m.logLoss.toFixed(8),brier:+m.brier.toFixed(8)};
}
async function main(){
  const raw=await readFile(INPUT,'utf8');
  const manifest=JSON.parse(await readFile(MANIFEST,'utf8'));
  const rows=JSON.parse(raw) as Fixture[];
  const hash=createHash('sha256').update(raw).digest('hex');
  if(rows.length!==EXPECTED||manifest.fixtureCount!==EXPECTED||manifest.inputSha256!==hash)abort('Frozen 933 input/manifest mismatch.');
  const ids=new Set<string>();
  for(const r of rows){
    if(!r.fixtureId||ids.has(r.fixtureId))abort('Duplicate/missing fixture ID.');
    ids.add(r.fixtureId);
    if(r.sourceCohort!=='exploratory-933'||r.walkForwardAsOf!==true)abort('Non-walk-forward row '+r.fixtureId);
    if(r.matchDate>=manifest.holdoutStartDate)abort('Hold-out row entered '+r.fixtureId);
    if(Date.parse(r.historyCutoffUtc)>=Date.parse(r.kickoffUtc))abort('Post-kickoff cutoff '+r.fixtureId);
    if(![r.lambdaHome,r.lambdaAway].every(x=>Number.isFinite(x)&&x>0))abort('Invalid lambda '+r.fixtureId);
    if(![r.actualHomeGoals,r.actualAwayGoals].every(x=>Number.isInteger(x)&&x>=0))abort('Invalid actual score '+r.fixtureId);
  }
  const sorted=[...rows].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
  const train=prepare(sorted.slice(0,TRAIN_N)),valid=prepare(sorted.slice(TRAIN_N));
  if(train.length!==TRAIN_N||valid.length!==VALID_N||sorted[TRAIN_N-1].matchDate>=sorted[TRAIN_N].matchDate)abort('Expected strict chronological 594/339 split.');
  const trainingDates=[...new Set(train.map(r=>r.fixture.matchDate))].sort();
  const warmupDateCount=Math.floor(trainingDates.length*0.55);
  const remainingDates=trainingDates.length-warmupDateCount;
  const folds=Array.from({length:3},(_,i)=>{
    const startDateIndex=warmupDateCount+Math.floor(i*remainingDates/3);
    const endDateIndex=warmupDateCount+Math.floor((i+1)*remainingDates/3);
    const validationDates=new Set(trainingDates.slice(startDateIndex,endDateIndex));
    const future=train.filter(r=>validationDates.has(r.fixture.matchDate));
    if(!future.length)abort('An internal date-grouped validation fold is empty.');
    const firstKickoff=Math.min(...future.map(r=>Date.parse(r.fixture.kickoffUtc)));
    const cutoff=firstKickoff-6*60*60*1000;
    const past=train.filter(r=>Date.parse(r.fixture.kickoffUtc)+6*60*60*1000<=firstKickoff);
    if(past.length<100)abort('Insufficient strictly prior training rows for an internal fold: '+past.length);
    return {past,future,trainingRows:past.length,validationRows:future.length,
      trainingEnd:past.map(r=>r.fixture.matchDate).sort().at(-1)!,
      validationStart:future.map(r=>r.fixture.matchDate).sort()[0],
      validationEnd:future.map(r=>r.fixture.matchDate).sort().at(-1)!,
      earliestValidationKickoffUtc:new Date(firstKickoff).toISOString(),
      sourceOutcomeCutoffUtc:new Date(cutoff).toISOString()};
  });
  const cvA=FACTORS.map(f=>({factor:f,loss:0,n:0}));
  const cvB=RIDGES.map(r=>({ridge:r,loss:0,n:0}));
  const cvC=RIDGES.map(r=>({ridge:r,loss:0,n:0}));
  for(const fold of folds){
    const past=fold.past,future=fold.future;
    for(const x of cvA){x.loss+=foldScore(future,'A',x.factor)*future.length;x.n+=future.length;}
    for(const x of cvB){const w=fitWeights(past,'B',x.ridge);x.loss+=foldScore(future,'B',1,w)*future.length;x.n+=future.length;}
    for(const x of cvC){const w=fitWeights(past,'C',x.ridge);x.loss+=foldScore(future,'C',1,w)*future.length;x.n+=future.length;}
  }
  const bestA=cvA.sort((a,b)=>a.loss/a.n-b.loss/b.n)[0];
  const bestB=cvB.sort((a,b)=>a.loss/a.n-b.loss/b.n)[0];
  const bestC=cvC.sort((a,b)=>a.loss/a.n-b.loss/b.n)[0];
  const weightsB=fitWeights(train,'B',bestB.ridge);
  const weightsC=fitWeights(train,'C',bestC.ridge);
  const results={
    A:{tuning:{selectedOneOneMultiplier:bestA.factor,cvLogLoss:+(bestA.loss/bestA.n).toFixed(8),grid:FACTORS},validation:roundMetrics(evaluate(valid,'A',{factor:bestA.factor}))},
    B:{tuning:{ridge:bestB.ridge,cvLogLoss:+(bestB.loss/bestB.n).toFixed(8),grid:RIDGES,weights:weightsB},validation:roundMetrics(evaluate(valid,'B',{weights:weightsB}))},
    C:{tuning:{ridge:bestC.ridge,cvLogLoss:+(bestC.loss/bestC.n).toFixed(8),grid:RIDGES,weights:weightsC,includesLearnedOneOneCorrection:true},validation:roundMetrics(evaluate(valid,'C',{weights:weightsC}))},
    OriginalPoisson:{tuning:{parametersChanged:false},validation:roundMetrics(evaluate(valid,'B',{weights:Array(5).fill(0)}))}
  };
  const baseDetail=detailedArrays(valid,'B',{weights:Array(5).fill(0)});
  const pairedVsOriginal={
    A:Object.fromEntries((['logLoss','brier','rank1','rank3','top3','top5'] as const).map((k,i)=>[k,pairedBootstrapImprovement(baseDetail[k],detailedArrays(valid,'A',{factor:bestA.factor})[k],20261208+i)])),
    B:Object.fromEntries((['logLoss','brier','rank1','rank3','top3','top5'] as const).map((k,i)=>[k,pairedBootstrapImprovement(baseDetail[k],detailedArrays(valid,'B',{weights:weightsB})[k],20261218+i)])),
    C:Object.fromEntries((['logLoss','brier','rank1','rank3','top3','top5'] as const).map((k,i)=>[k,pairedBootstrapImprovement(baseDetail[k],detailedArrays(valid,'C',{weights:weightsC})[k],20261228+i)]))
  };
  const report={
    status:'ABC_CANDIDATES_VALIDATION_COMPLETE',
    protocol:'Frozen exploratory-933 snapshot; chronological 594 training / 339 validation. A/B/C hyperparameters selected only by three date-grouped expanding-window folds inside the 594 training partition. For each fold, all source fixtures must have kicked off at least six hours before the earliest validation kickoff; this prevents same-day result leakage. Final candidate parameters refit on all 594 training rows and evaluated once on 339 validation rows. No hold-out data read. Poisson baseline remains unchanged.',
    input:{path:INPUT,sha256:hash,fixtureCount:rows.length,uniqueFixtureIds:ids.size,droppedRows:0},
    split:{trainingRows:train.length,validationRows:valid.length,trainingFirstDate:sorted[0].matchDate,trainingLastDate:sorted[TRAIN_N-1].matchDate,validationFirstDate:sorted[TRAIN_N].matchDate,validationLastDate:sorted.at(-1)!.matchDate},
    internalWalkForwardTuning:{folds:folds.map(f=>({trainingRows:f.trainingRows,validationRows:f.validationRows,trainingEnd:f.trainingEnd,validationStart:f.validationStart,validationEnd:f.validationEnd,earliestValidationKickoffUtc:f.earliestValidationKickoffUtc,sourceOutcomeCutoffUtc:f.sourceOutcomeCutoffUtc})),candidateA:cvA,candidateB:cvB,candidateC:cvC},
    results,
    pairedVsOriginal: { note:'For LogLoss and Brier, positive meanImprovement favors the candidate. For rank metrics, positive meanImprovement favors original Poisson because differences are baseline minus candidate. Rank metric values are fractions, not percentage points. Confidence intervals crossing zero are inconclusive.', ...pairedVsOriginal },
    safeguards:{productionChanged:false,merged:false,holdoutOpened:false,validationUsedForTuning:false}
  };
  await mkdir('artifacts',{recursive:true});
  await writeFile(OUTPUT,JSON.stringify(report,null,2));
  console.log('[ABC_CANDIDATES_933_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});

// Trigger the isolated candidate-audit workflow after workflow installation.
