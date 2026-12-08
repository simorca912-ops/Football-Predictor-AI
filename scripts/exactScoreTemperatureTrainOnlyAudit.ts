import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
type Fixture={fixtureId:string;matchDate:string;kickoffUtc:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type Cell={home:number;away:number;p:number};
type Row={fixture:Fixture;cells:Cell[];actual:number};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json',MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json',OUTPUT='artifacts/exactscore-temperature-train-only-report.json';
const TEMPS=[0.65,0.75,0.85,0.95,1,1.05,1.15,1.3,1.5],EPS=1e-12,BUFFER=6*60*60*1000;
function fail(s:string):never{throw new Error('[TEMPERATURE_AUDIT_ABORT] '+s);}
function logFact(n:number){let s=0;for(let i=2;i<=n;i++)s+=Math.log(i);return s;}
function maxG(l:number){let p=Math.exp(-l),sum=p,k=0;while(1-sum>EPS&&k<80){k++;p*=l/k;sum+=p;}return k;}
function prep(f:Fixture):Row{
 const cells:Cell[]=[];let z=0;
 for(let h=0;h<=maxG(f.lambdaHome);h++)for(let a=0;a<=maxG(f.lambdaAway);a++){
  const p=Math.exp(-f.lambdaHome+h*Math.log(f.lambdaHome)-logFact(h)-f.lambdaAway+a*Math.log(f.lambdaAway)-logFact(a));
  if(!Number.isFinite(p)||p<0)fail('Invalid cell probability '+f.fixtureId);
  cells.push({home:h,away:a,p});z+=p;
 }
 if(!(z>0))fail('Zero mass '+f.fixtureId);
 for(const c of cells)c.p/=z;
 const actual=cells.findIndex(c=>c.home===f.actualHomeGoals&&c.away===f.actualAwayGoals);
 if(actual<0)fail('Actual score not in grid '+f.fixtureId);
 return {fixture:f,cells,actual};
}
function probs(row:Row,t:number){if(t===1)return row.cells.map(c=>c.p);const v=row.cells.map(c=>Math.exp(Math.log(Math.max(EPS,c.p))/t));const z=v.reduce((a,b)=>a+b,0);return v.map(x=>x/z);}
function mean(x:number[]){return x.reduce((a,b)=>a+b,0)/x.length;}
function calc(rows:Row[],t:number){const ll:number[]=[],br:number[]=[],top3:number[]=[],top5:number[]=[];for(const r of rows){const p=probs(r,t);let b=0;for(let i=0;i<p.length;i++)b+=(p[i]-(i===r.actual?1:0))**2;const ord=p.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v);ll.push(-Math.log(Math.max(EPS,p[r.actual])));br.push(b);top3.push(Number(ord.slice(0,3).some(x=>x.i===r.actual)));top5.push(Number(ord.slice(0,5).some(x=>x.i===r.actual)));}return {ll,br,top3,top5};}
function boot(base:number[],candidate:number[],seed:number){const d=base.map((x,i)=>x-candidate[i]);let s=seed>>>0;const rand=()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};const a:number[]=[];for(let r=0;r<10000;r++){let v=0;for(let i=0;i<d.length;i++)v+=d[Math.floor(rand()*d.length)];a.push(v/d.length);}a.sort((x,y)=>x-y);return {meanImprovement:+mean(d).toFixed(9),ci95:[+a[249].toFixed(9),+a[9749].toFixed(9)]};}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Fixture[],hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||manifest.inputSha256!==hash||hash!=='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44')fail('Frozen snapshot mismatch');
 const ids=new Set<string>();for(const f of all){if(ids.has(f.fixtureId))fail('Duplicate ID');ids.add(f.fixtureId);if(f.sourceCohort!=='exploratory-933'||f.walkForwardAsOf!==true||Date.parse(f.historyCutoffUtc)>=Date.parse(f.kickoffUtc))fail('Walk-forward guard failed '+f.fixtureId);}
 const ordered=[...all].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=ordered.slice(0,594);if(train[593].matchDate>=ordered[594].matchDate)fail('Training boundary not chronological');
 const dates=[...new Set(train.map(f=>f.matchDate))].sort(),warm=Math.floor(dates.length*.55),remaining=dates.slice(warm),groups=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const allRows:Record<string,{ll:number[];br:number[];top3:number[];top5:number[]}>={};for(const t of TEMPS)allRows['T='+t]={ll:[],br:[],top3:[],top5:[]};
 const folds:any[]=[];
 for(let i=0;i<groups.length;i++){const ds=new Set(groups[i]);if(!ds.size)continue;const testF=train.filter(f=>ds.has(f.matchDate)),first=Math.min(...testF.map(f=>Date.parse(f.kickoffUtc))),past=train.filter(f=>!ds.has(f.matchDate)&&Date.parse(f.kickoffUtc)+BUFFER<=first);if(past.length<100)fail('Insufficient pre-cutoff training data');const rows=testF.map(prep);for(const t of TEMPS){const v=calc(rows,t),dst=allRows['T='+t];dst.ll.push(...v.ll);dst.br.push(...v.br);dst.top3.push(...v.top3);dst.top5.push(...v.top5);}folds.push({fold:i+1,trainingRows:past.length,testRows:rows.length,trainingEnd:past.map(f=>f.matchDate).sort().at(-1),testStart:[...ds].sort()[0],testEnd:[...ds].sort().at(-1),cutoffUtc:new Date(first-BUFFER).toISOString()});}
 const base=allRows['T=1'];const results:any={};for(const t of TEMPS){const x=allRows['T='+t];results['T='+t]={n:x.ll.length,logLoss:+mean(x.ll).toFixed(8),brier:+mean(x.br).toFixed(8),top3CoveragePct:+(100*mean(x.top3)).toFixed(4),top5CoveragePct:+(100*mean(x.top5)).toFixed(4),pairedVsPoisson:{logLoss:boot(base.ll,x.ll,20261208+t*100),brier:boot(base.br,x.br,20261218+t*100)}};}
 const report={status:'EXACT_SCORE_TEMPERATURE_TRAIN_ONLY_COMPLETE',protocol:'Fixed predeclared temperature grid, no selection/tuning on test folds. Five chronological OOF blocks within first 594 training rows after 55% warm-up. Every fold uses only earlier fixtures completed at least six hours before earliest test kickoff. 339 validation rows and holdout excluded. Temperature scaling is monotonic and cannot change exact-score ordering or Top3/Top5 membership; this experiment tests probability calibration only.',input:{sha256:hash,rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false},temperatures:TEMPS,folds,results,safeguards:{productionChanged:false,merged:false,rankingExperimentsNotIncluded:true,validationUsed:false,holdoutOpened:false,rankingCanChange:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2));console.log('[EXACT_SCORE_TEMPERATURE_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
