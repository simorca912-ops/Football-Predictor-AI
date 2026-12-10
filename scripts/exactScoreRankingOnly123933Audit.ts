import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

type F={fixtureId:string;matchDate:string;kickoffUtc:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type C={h:number;a:number;p:number;f2:number[];f3:number[]};
type R={f:F;c:C[];actual:number};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUT='artifacts/ranking-only-123-933-report.json';
const N=933,TRAIN=594,VALID=339,EPS=1e-12;
function fail(s:string):never{throw new Error('[RANK_ONLY_ABORT] '+s);}
function fact(n:number){let x=0;for(let i=2;i<=n;i++)x+=Math.log(i);return x;}
function pmf(k:number,l:number){return Math.exp(-l+k*Math.log(l)-fact(k));}
function maxGoals(l:number){let p=Math.exp(-l),sum=p,k=0;while(1-sum>1e-12&&k<80){k++;p*=l/k;sum+=p;}return k;}
function prep(fs:F[]):R[]{
 return fs.map(f=>{
  const c:C[]=[];let mass=0;
  for(let h=0;h<=Math.max(maxGoals(f.lambdaHome),f.actualHomeGoals);h++)for(let a=0;a<=Math.max(maxGoals(f.lambdaAway),f.actualAwayGoals);a++){
   const p=pmf(h,f.lambdaHome)*pmf(a,f.lambdaAway);
   const total=f.lambdaHome+f.lambdaAway,gap=Math.abs(f.lambdaHome-f.lambdaAway);
   const isDraw=Number(h===a),is11=Number(h===1&&a===1),is10=Number((h===1&&a===0)||(h===0&&a===1));
   const f2=[Math.log(Math.max(EPS,p)),total,gap,h+a,Math.abs(h-a),isDraw,is11,is10];
   const f3=[...f2, f.lambdaHome,f.lambdaAway,h,a,(h-a),Number(h===2&&a===1),Number(h===1&&a===2),Number(h===2&&a===0),Number(h===0&&a===2)];
   c.push({h,a,p,f2,f3});mass+=p;
  }
  for(const x of c)x.p/=mass;
  const actual=c.findIndex(x=>x.h===f.actualHomeGoals&&x.a===f.actualAwayGoals);
  if(actual<0)fail('actual score missing '+f.fixtureId);
  return {f,c,actual};
 });
}
function baseOrder(r:R[]){return r.map(x=>x.c.map((c,i)=>({c,i})).sort((a,b)=>b.c.p-a.c.p||a.c.h-b.c.h||a.c.a-b.c.a));}
function fitLogit(rows:{x:number[];y:number}[],ridge:number):number[]{
 const d=rows[0]?.x.length??0,w=Array(d).fill(0) as number[],lr=.035;
 for(let ep=0;ep<450;ep++){
  const g=Array(d).fill(0) as number[];
  for(const z of rows){let s=0;for(let j=0;j<d;j++)s+=w[j]*z.x[j];const p=1/(1+Math.exp(-Math.max(-25,Math.min(25,s))));for(let j=0;j<d;j++)g[j]+=(p-z.y)*z.x[j];}
  for(let j=0;j<d;j++)w[j]-=lr*(g[j]/rows.length+ridge*w[j]);
 }
 return w;
}
function dot(x:number[],w:number[]){return x.reduce((s,v,i)=>s+v*(w[i]??0),0);}
function candidateRows(rows:R[],kind:2|3){
 const out:{x:number[];y:number}[]=[];
 for(const r of rows){const ord=r.c.map((c,i)=>({c,i})).sort((a,b)=>b.c.p-a.c.p).slice(0,3);
  for(const z of ord)out.push({x:kind===2?z.c.f2:z.c.f3,y:Number(z.i===r.actual)});
 }
 return out;
}
function pairRows(rows:R[]){
 const out:{x:number[];y:number}[]=[];
 for(const r of rows){const ord=r.c.map((c,i)=>({c,i})).sort((a,b)=>b.c.p-a.c.p).slice(0,3);
  for(let i=0;i<ord.length;i++)for(let j=i+1;j<ord.length;j++){
   const leftIsActual=ord[i].i===r.actual,rightIsActual=ord[j].i===r.actual;
   if(!leftIsActual&&!rightIsActual)continue;
   const a=ord[i].c.f3,b=ord[j].c.f3;
   out.push({x:a.map((v,k)=>v-b[k]),y:Number(leftIsActual)});
  }
 }
 return out;
}
function orderFor(r:R,kind:'base'|'one'|'two'|'three',param:any){
 const ord=r.c.map((c,i)=>({c,i})).sort((a,b)=>b.c.p-a.c.p||a.c.h-b.c.h||a.c.a-b.c.a);
 if(kind==='one'){if(ord[0].c.p-ord[2].c.p<=param.gap){[ord[0],ord[2]]=[ord[2],ord[0]];}return ord;}
 if(kind==='two'||kind==='three'){
  const w=param.w as number[],key=kind==='two'?'f2':'f3';
  const top=ord.slice(0,3).map(z=>({ ...z,score:dot(z.c[key],w)})).sort((a,b)=>b.score-a.score);
  return [...top,...ord.slice(3)];
 }
 return ord;
}
function metric(rows:R[],kind:'base'|'one'|'two'|'three',param:any={}){
 let r1=0,r3=0,t3=0,t5=0;
 for(const r of rows){const o=orderFor(r,kind,param);r1+=Number(o[0].i===r.actual);r3+=Number(o[2]?.i===r.actual);t3+=Number(o.slice(0,3).some(x=>x.i===r.actual));t5+=Number(o.slice(0,5).some(x=>x.i===r.actual));}
 return {n:rows.length,rank1Hits:r1,rank1Pct:+(100*r1/rows.length).toFixed(4),rank3Hits:r3,rank3Pct:+(100*r3/rows.length).toFixed(4),top3Pct:+(100*t3/rows.length).toFixed(4),top5Pct:+(100*t5/rows.length).toFixed(4)};
}
function pairAudit(rows:R[],kind:'one'|'two'|'three',param:any){
 let baseOnly=0,candidateOnly=0,both=0,neither=0;
 for(const r of rows){const b=orderFor(r,'base',{}),c=orderFor(r,kind,param);const bh=b[0].i===r.actual,ch=c[0].i===r.actual;
  if(bh&&ch)both++;else if(bh&&!ch)baseOnly++;else if(!bh&&ch)candidateOnly++;else neither++;
 }
 const n=baseOnly+candidateOnly;
 let tail=0;
 if(n>0){const m=Math.min(baseOnly,candidateOnly);let term=Math.pow(.5,n),sum=term;for(let k=0;k<m;k++){term*=((n-k)/(k+1));sum+=term;}tail=Math.min(1,2*sum);}
 return {baselineOnlyHits:baseOnly,candidateOnlyHits:candidateOnly,bothHit:both,bothMiss:neither,discordant:n,mcnemarExactTwoSidedP:+tail.toFixed(8)};
}
function probMetrics(rows:R[]){
 let ll=0,br=0;
 for(const r of rows)for(let i=0;i<r.c.length;i++){const p=r.c[i].p;ll-=i===r.actual?Math.log(Math.max(EPS,p)):0;br+=(p-(i===r.actual?1:0))**2;}
 return {logLoss:+(ll/rows.length).toFixed(8),brier:+(br/rows.length).toFixed(8)};
}
function cvSplit(train:R[]){
 const dates=[...new Set(train.map(r=>r.f.matchDate))].sort(),warm=Math.floor(dates.length*.55),remain=dates.length-warm;
 return Array.from({length:3},(_,i)=>{
  const a=warm+Math.floor(i*remain/3),b=warm+Math.floor((i+1)*remain/3),ds=new Set(dates.slice(a,b));
  const future=train.filter(r=>ds.has(r.f.matchDate)),first=Math.min(...future.map(r=>Date.parse(r.f.kickoffUtc)));
  const past=train.filter(r=>Date.parse(r.f.kickoffUtc)+21600000<=first);
  if(past.length<100||!future.length)fail('bad chronological fold');
  return {past,future};
 });
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),fs=JSON.parse(raw) as F[];
 const hash=createHash('sha256').update(raw).digest('hex');
 if(fs.length!==N||manifest.fixtureCount!==N||manifest.inputSha256!==hash)fail('snapshot/hash/manifest mismatch');
 const seen=new Set<string>();
 for(const f of fs){if(seen.has(f.fixtureId))fail('duplicate fixture');seen.add(f.fixtureId);if(f.sourceCohort!=='exploratory-933'||f.walkForwardAsOf!==true||Date.parse(f.historyCutoffUtc)>=Date.parse(f.kickoffUtc))fail('invalid as-of metadata '+f.fixtureId);if(f.matchDate>=manifest.holdoutStartDate)fail('holdout leakage');}
 const sorted=[...fs].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const all=prep(sorted),train=all.slice(0,TRAIN),valid=all.slice(TRAIN);
 if(train.length!==594||valid.length!==339||sorted[TRAIN-1].matchDate>=sorted[TRAIN].matchDate)fail('594/339 split mismatch');
 // Experiment 1: only swap original ranks 1 and 3 inside a probability-gap threshold.
 const gaps=[0,.0025,.005,.01,.02,.04,.08];let bestGap=0,bestScore=-Infinity,cvN=0;
 for(const gap of gaps){let hits=0,n=0;for(const fold of cvSplit(train)){for(const r of fold.future){const o=orderFor(r,'one',{gap});hits+=Number(o[0].i===r.actual);n++;}}if(hits>bestScore){bestScore=hits;bestGap=gap;cvN=n;}}
 // Experiment 2: ridge logistic candidate correctness using lambda/score-family features.
 let best2:{ridge:number;cv:number;w:number[]}|null=null;
 for(const ridge of [.1,1,10]){let hits=0,n=0;for(const fold of cvSplit(train)){const w=fitLogit(candidateRows(fold.past,2),ridge);for(const r of fold.future){const o=orderFor(r,'two',{w});hits+=Number(o[0].i===r.actual);n++;}}if(!best2||hits/n>best2.cv)best2={ridge,cv:hits/n,w:[]};}
 best2!.w=fitLogit(candidateRows(train,2),best2!.ridge);
 // Experiment 3: pairwise logistic ranker, fit only on the top-three candidate pairs.
 let best3:{ridge:number;cv:number;w:number[]}|null=null;
 for(const ridge of [.1,1,10]){let hits=0,n=0;for(const fold of cvSplit(train)){const w=fitLogit(pairRows(fold.past),ridge);for(const r of fold.future){const o=orderFor(r,'three',{w});hits+=Number(o[0].i===r.actual);n++;}}if(!best3||hits/n>best3.cv)best3={ridge,cv:hits/n,w:[]};}
 best3!.w=fitLogit(pairRows(train),best3!.ridge);
 const report={
  status:'RANKING_ONLY_VALIDATION_COMPLETE',
  protocol:'Frozen 933 rows; chronological 594 training / 339 validation. Three expanding date-grouped folds inside training, with a six-hour completion buffer before each validation kickoff. Hyperparameters frozen from training folds. Validation evaluated once. No holdout read.',
  input:{sha256:hash,rows:fs.length,uniqueFixtureIds:seen.size,droppedRows:0},
  split:{trainingRows:train.length,validationRows:valid.length,trainingStart:sorted[0].matchDate,trainingEnd:sorted[TRAIN-1].matchDate,validationStart:sorted[TRAIN].matchDate,validationEnd:sorted.at(-1)!.matchDate},
  originalPoisson:{ranking:metric(valid,'base'),probabilityQuality:probMetrics(valid),probabilitiesChanged:false},
  experiment1:{description:'Swap only original Rank 1 and Rank 3 when their original Poisson probability gap is at or below threshold.',selectedGap:bestGap,trainingCvRank1Pct:+(100*bestScore/cvN).toFixed(4),validation:metric(valid,'one',{gap:bestGap}),pairedRank1VsOriginal:pairAudit(valid,'one',{gap:bestGap})},
  experiment2:{description:'Ridge-logistic candidate hit scorer using original log probability, lambda total/gap, score total/difference and score-family indicators. Reorders only Top 3.',ridge:best2!.ridge,trainingCvRank1Pct:+(100*best2!.cv).toFixed(4),validation:metric(valid,'two',{w:best2!.w}),pairedRank1VsOriginal:pairAudit(valid,'two',{w:best2!.w})},
  experiment3:{description:'Pairwise ridge-logistic ranker trained on top-three candidate comparisons. Reorders only Top 3.',ridge:best3!.ridge,trainingCvRank1Pct:+(100*best3!.cv).toFixed(4),validation:metric(valid,'three',{w:best3!.w}),pairedRank1VsOriginal:pairAudit(valid,'three',{w:best3!.w})},
  guardrails:{probabilityVectorsSharedAndUnchanged:true,logLossAndBrierComputedOnlyFromOriginalPoisson:true,rankOnly:true,productionChanged:false,merged:false,holdoutOpened:false,validationUsedForTuning:false}
 };
 await writeFile(OUT,JSON.stringify(report,null,2));console.log('[RANKING_ONLY_123_REPORT]'+JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
