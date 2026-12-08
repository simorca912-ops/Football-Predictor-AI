import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Fixture={fixtureId:string;matchDate:string;kickoffUtc:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type Cell={home:number;away:number;base:number;features:number[][]};
type Row={fixture:Fixture;cells:Cell[];actual:number};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT='artifacts/exactscore-distribution-next-train-only-report.json';
const RIDGES=[0.5,5,20], EPS=1e-12, SIX_HOURS=6*60*60*1000;
function fail(s:string):never{throw new Error('[TRAIN_ONLY_ABORT] '+s);}
function fact(n:number){let x=0;for(let i=2;i<=n;i++)x+=Math.log(i);return x;}
function maxGoals(l:number){let p=Math.exp(-l),sum=p,k=0;while(1-sum>EPS&&k<80){k++;p*=l/k;sum+=p;}return k;}
function features(h:number,a:number,lh:number,la:number){
 const total=(h+a-lh-la)/2,diff=(h-a-lh+la)/2,fh=(h-lh)/2,fa=(a-la)/2;
 const i00=Number(h===0&&a===0),i11=Number(h===1&&a===1),i22=Number(h===2&&a===2);
 const low=Number(h<=1&&a<=1),draw=Number(h===a),oneGoal=Number(h+a===1);
 return [
  [i00,total,diff,fh,fa],
  [i00,i11,total,diff,fh,fa],
  [i00,i11,i22,low,draw,oneGoal,total,diff,fh,fa]
 ];
}
function prepare(f:Fixture):Row{
 const cells:Cell[]=[];let mass=0;
 for(let h=0;h<=maxGoals(f.lambdaHome);h++)for(let a=0;a<=maxGoals(f.lambdaAway);a++){
  const p=Math.exp(-f.lambdaHome+h*Math.log(f.lambdaHome)-fact(h)-f.lambdaAway+a*Math.log(f.lambdaAway)-fact(a));
  cells.push({home:h,away:a,base:p,features:features(h,a,f.lambdaHome,f.lambdaAway)});mass+=p;
 }
 if(!Number.isFinite(mass)||mass<=0)fail('Invalid Poisson mass '+f.fixtureId);
 for(const c of cells)c.base/=mass;
 const actual=cells.findIndex(c=>c.home===f.actualHomeGoals&&c.away===f.actualAwayGoals);
 if(actual<0)fail('Actual score outside grid '+f.fixtureId);
 return {fixture:f,cells,actual};
}
function probabilities(row:Row,model:number,weights:number[]=[]){
 const logs=row.cells.map(c=>Math.log(Math.max(EPS,c.base))+c.features[model].reduce((s,x,i)=>s+x*(weights[i]??0),0));
 const mx=Math.max(...logs),ex=logs.map(x=>Math.exp(Math.max(-60,x-mx))),z=ex.reduce((a,b)=>a+b,0);
 return ex.map(x=>x/z);
}
function fit(rows:Row[],model:number,ridge:number){
 const dim=rows[0].cells[0].features[model].length,w=Array(dim).fill(0) as number[];
 for(let epoch=0;epoch<220;epoch++){
  const g=Array(dim).fill(0) as number[];
  for(const row of rows){const p=probabilities(row,model,w);for(let j=0;j<row.cells.length;j++){const d=p[j]-(j===row.actual?1:0),f=row.cells[j].features[model];for(let k=0;k<dim;k++)g[k]+=d*f[k];}}
  for(let k=0;k<dim;k++)w[k]-=0.06*(g[k]/rows.length+ridge*w[k]);
 }
 return w;
}
type Detail={ll:number[];brier:number[];top3:number[];top5:number[]};
function score(rows:Row[],model:number|null,weights:number[]=[]):Detail{
 const out:Detail={ll:[],brier:[],top3:[],top5:[]};
 for(const row of rows){const p=model===null?row.cells.map(c=>c.base):probabilities(row,model,weights);
  let br=0;for(let j=0;j<p.length;j++)br+=(p[j]-(j===row.actual?1:0))**2;
  const order=p.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v);
  out.ll.push(-Math.log(Math.max(EPS,p[row.actual])));out.brier.push(br);
  out.top3.push(Number(order.slice(0,3).some(x=>x.i===row.actual)));
  out.top5.push(Number(order.slice(0,5).some(x=>x.i===row.actual)));
 }return out;
}
function mean(a:number[]){return a.reduce((x,y)=>x+y,0)/a.length;}
function bootstrap(base:number[],candidate:number[],seed:number){
 const d=base.map((x,i)=>x-candidate[i]);let s=seed>>>0;const rand=()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};
 const samples:number[]=[];for(let r=0;r<10000;r++){let z=0;for(let i=0;i<d.length;i++)z+=d[Math.floor(rand()*d.length)];samples.push(z/d.length);}
 samples.sort((a,b)=>a-b);return {meanImprovement:+mean(d).toFixed(8),ci95:[+samples[249].toFixed(8),+samples[9749].toFixed(8)]};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Fixture[];
 const hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||manifest.inputSha256!==hash)fail('Frozen 933 manifest/hash mismatch');
 const seen=new Set<string>();for(const f of all){if(!f.fixtureId||seen.has(f.fixtureId))fail('Duplicate ID');seen.add(f.fixtureId);if(f.sourceCohort!=='exploratory-933'||f.walkForwardAsOf!==true||f.matchDate>=manifest.holdoutStartDate||Date.parse(f.historyCutoffUtc)>=Date.parse(f.kickoffUtc))fail('Leakage guard failed '+f.fixtureId);}
 const sorted=[...all].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=sorted.slice(0,594);if(train[593].matchDate>=sorted[594].matchDate)fail('594/339 date boundary invalid');
 const dates=[...new Set(train.map(x=>x.matchDate))].sort(),warm=Math.floor(dates.length*0.55),remaining=dates.slice(warm);
 const foldGroups=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const names=['B_existing_features','C_existing_plus_1_1','D_score_family_features'];
 const details:Record<string,Detail>={Poisson:{ll:[],brier:[],top3:[],top5:[]}};
 for(const n of names)for(const r of RIDGES)details[n+'_ridge_'+r]={ll:[],brier:[],top3:[],top5:[]};
 const folds:any[]=[];let testN=0;
 for(let fi=0;fi<foldGroups.length;fi++){
  const testDates=new Set(foldGroups[fi]);if(!testDates.size)continue;
  const testFixtures=train.filter(f=>testDates.has(f.matchDate)),first=Math.min(...testFixtures.map(f=>Date.parse(f.kickoffUtc)));
  const past=train.filter(f=>!testDates.has(f.matchDate)&&Date.parse(f.kickoffUtc)+SIX_HOURS<=first);
  if(past.length<100)fail('Fold '+(fi+1)+' has insufficient pre-cutoff training rows '+past.length);
  const tr=past.map(prepare),te=testFixtures.map(prepare);testN+=te.length;
  const b=score(te,null);for(const k of Object.keys(b) as (keyof Detail)[])details.Poisson[k].push(...b[k]);
  for(let m=0;m<3;m++)for(const ridge of RIDGES){const w=fit(tr,m,ridge),d=score(te,m,w),key=names[m]+'_ridge_'+ridge;for(const k of Object.keys(d) as (keyof Detail)[])details[key][k].push(...d[k]);}
  folds.push({fold:fi+1,trainingRows:tr.length,testRows:te.length,trainingEnd:past.map(x=>x.matchDate).sort().at(-1),testStart:[...testDates].sort()[0],testEnd:[...testDates].sort().at(-1),earliestTestKickoffUtc:new Date(first).toISOString(),trainingOutcomeCutoffUtc:new Date(first-SIX_HOURS).toISOString()});
 }
 const summary:any={};for(const [key,d] of Object.entries(details))summary[key]={n:d.ll.length,logLoss:+mean(d.ll).toFixed(8),brier:+mean(d.brier).toFixed(8),top3CoveragePct:+(100*mean(d.top3)).toFixed(4),top5CoveragePct:+(100*mean(d.top5)).toFixed(4)};
 const paired:any={};for(const [key,d] of Object.entries(details))if(key!=='Poisson')paired[key]={logLoss:bootstrap(details.Poisson.ll,d.ll,20261208+key.length),brier:bootstrap(details.Poisson.brier,d.brier,20261218+key.length)};
 const report={status:'TRAINING_ONLY_DISTRIBUTION_EXPERIMENT_COMPLETE',protocol:'Uses only the first 594 chronological training rows from the frozen 933 snapshot. The later 339 validation rows and final holdout are not read for fitting, tuning, or scoring. Five chronological test blocks after a 55% warm-up; each fold trains only on earlier fixtures completed at least six hours before the earliest test kickoff. No Rank1/Rank3 metrics; proper scoring rules are primary. All ridge values are fixed in advance, not selected on test folds.',input:{sha256:hash,rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false},folds,results:summary,pairedVsPoisson:paired,safeguards:{productionChanged:false,merged:false,rankingExperimentsNotIncluded:true,validationUsed:false,holdoutOpened:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2));console.log('[TRAIN_ONLY_DISTRIBUTION_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
