import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { applyBinaryTemperature, applyThreeWayTemperature } from './auditMarketCalibration.ts';

type Row = { fixtureId:string; matchDate:string; lambdaHome:number; lambdaAway:number; actualHomeGoals:number; actualAwayGoals:number };
type Forecast = { grid:number[][]; p1x2:[number,number,number]; over25:number; btts:number };
type Block = { lo:number; hi:number; sum:number; n:number };
const EPS=1e-12;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const clamp=(x:number)=>Math.max(EPS,Math.min(1-EPS,x));
const poissonPmf=(k:number,mean:number)=>{let f=1;for(let i=2;i<=k;i++)f*=i;return Math.exp(-mean)*Math.pow(mean,k)/f;};
const nbPmf=(k:number,mean:number,shape:number)=>{let p=Math.pow(shape/(shape+mean),shape);for(let n=0;n<k;n++)p*=((n+shape)/(n+1))*(mean/(shape+mean));return p;};
function normalize(grid:number[][]){const z=grid.flat().reduce((s,x)=>s+x,0);if(!(z>0))throw Error('Shadow forecast has zero probability mass');return grid.map(row=>row.map(x=>x/z));}
function summarize(grid:number[][]):Forecast{
 let h=0,d=0,a=0,o=0,b=0;
 for(let i=0;i<grid.length;i++)for(let j=0;j<grid[i].length;j++){const p=grid[i][j];if(i>j)h+=p;else if(i===j)d+=p;else a+=p;if(i+j>=3)o+=p;if(i>0&&j>0)b+=p;}
 return {grid,p1x2:[h,d,a],over25:o,btts:b};
}
function poissonForecast(lh:number,la:number):Forecast{
 const grid=Array.from({length:19},(_,h)=>Array.from({length:19},(_,a)=>poissonPmf(h,lh)*poissonPmf(a,la)));
 return summarize(normalize(grid));
}
function negativeBinomialForecast(lh:number,la:number,shape:number):Forecast{
 const grid=Array.from({length:19},(_,h)=>Array.from({length:19},(_,a)=>nbPmf(h,lh,shape)*nbPmf(a,la,shape)));
 return summarize(normalize(grid));
}
function fitIsotonic(points:{p:number;y:number}[]):Block[]{
 if(points.length<2)throw Error('Isotonic calibration needs at least two tuning rows');
 const sorted=[...points].sort((a,b)=>a.p-b.p),blocks:Block[]=[];
 for(const x of sorted){
  blocks.push({lo:x.p,hi:x.p,sum:x.y,n:1});
  while(blocks.length>1){const b=blocks[blocks.length-1],a=blocks[blocks.length-2];if(a.sum/a.n<=b.sum/b.n)break;a.hi=b.hi;a.sum+=b.sum;a.n+=b.n;blocks.pop();}
 }
 return blocks;
}
function applyIsotonic(blocks:Block[],p:number){
 const b=blocks.find(x=>p>=x.lo&&p<=x.hi)??(p<blocks[0].lo?blocks[0]:blocks[blocks.length-1]);
 return b.sum/b.n;
}
function normalizeThree(p:number[]):[number,number,number]{
 const z=p.reduce((s,x)=>s+x,0);if(!(z>0))throw Error('Invalid isotonic 1X2 mass');
 return p.map(x=>x/z) as [number,number,number];
}
function validate(f:Forecast,name:string){
 const p=[...f.p1x2,f.over25,f.btts,...f.grid.flat()];
 if(p.some(x=>!Number.isFinite(x)||x<0||x>1))throw Error('Invalid '+name+' shadow probability');
 if(Math.abs(f.p1x2.reduce((s,x)=>s+x,0)-1)>1e-6)throw Error('1X2 does not sum to one for '+name);
 if(Math.abs(f.grid.flat().reduce((s,x)=>s+x,0)-1)>1e-6)throw Error('Exact-score grid does not sum to one for '+name);
}
export async function loadShadowForecastFactory(){
 const inputRaw=await readFile('artifacts/forecast-audit-v2-exploratory-933.json','utf8');
 const report=JSON.parse(await readFile('artifacts/forecast-audit-v2-cycle-10-report.json','utf8'));
 if(sha(inputRaw)!==report.inputHash)throw Error('Frozen exploratory 933 input hash mismatch; shadow capture blocked');
 const rows=JSON.parse(inputRaw) as Row[];
 if(rows.length!==933)throw Error('Shadow calibration requires exactly the frozen 933 exploratory fixtures');
 const sorted=[...rows].sort((a,b)=>Date.parse(a.matchDate)-Date.parse(b.matchDate));
 const days=[...new Set(sorted.map(r=>r.matchDate.slice(0,10)))].sort();
 const tuningDayCount=Math.max(1,Math.min(days.length-2,Math.floor(days.length*.7)));
 const tuningDays=new Set(days.slice(0,tuningDayCount));
 const tuning=sorted.filter(r=>tuningDays.has(r.matchDate.slice(0,10)));
 if(tuning.length!==594)throw Error('Expected 594 frozen Tuning fixtures, got '+tuning.length);
 const development=report.development;
 const calibration=development?.marketCalibration;
 const blend=development?.marketBlend?.markets;
 if(calibration?.fitPartition!=='Tuning only'||calibration.fitRows!==594)throw Error('Cycle-10 calibration provenance is not the preregistered Tuning partition');
 if(blend?.oneXtwo?.model!=='NBMarketIsotonic'||blend.oneXtwo.weight!==1||
    blend?.over25?.model!=='Isotonic'||blend.over25.weight!==1||
    blend?.btts?.model!=='Isotonic'||blend.btts.weight!==1||
    blend?.exactScore?.model!=='NBBttsTuned'||blend.exactScore.weight!==.6)throw Error('Cycle-10 MarketBlendTuned specification differs from preregistration');
 const poissonRows=tuning.map(r=>({r,f:poissonForecast(r.lambdaHome,r.lambdaAway)}));
 const nbRows=tuning.map(r=>({r,f:negativeBinomialForecast(r.lambdaHome,r.lambdaAway,development.tunedHyperparameters.negativeBinomialShape)}));
 const outcome=(r:Row)=>r.actualHomeGoals>r.actualAwayGoals?0:r.actualHomeGoals===r.actualAwayGoals?1:2;
 const isoPoisson1=[0,1,2].map(k=>fitIsotonic(poissonRows.map(({r,f})=>({p:f.p1x2[k],y:outcome(r)===k?1:0}))));
 const isoPoissonOver=fitIsotonic(poissonRows.map(({r,f})=>({p:f.over25,y:r.actualHomeGoals+r.actualAwayGoals>=3?1:0})));
 const isoPoissonBtts=fitIsotonic(poissonRows.map(({r,f})=>({p:f.btts,y:r.actualHomeGoals>0&&r.actualAwayGoals>0?1:0})));
 const isoNb1=[0,1,2].map(k=>fitIsotonic(nbRows.map(({r,f})=>({p:f.p1x2[k],y:outcome(r)===k?1:0}))));
 const temps=calibration.negativeBinomial;
 const nbShape=development.tunedHyperparameters.negativeBinomialShape;
 const exactShape=development.tunedHyperparameters.negativeBinomialBttsShape;
 return (lh:number,la:number,appPoisson?:{homeWinProb:number;drawProb:number;awayWinProb:number;over25Prob:number;bttsYesProb:number;topCorrectScores?:Array<{homeGoals:number;awayGoals:number;probability:number}>})=>{
  if(!Number.isFinite(lh)||lh<=0||!Number.isFinite(la)||la<=0)throw Error('Invalid pre-match Poisson lambdas');
  const rawPoisson=poissonForecast(lh,la);
  if(appPoisson){
   const appP=[appPoisson.homeWinProb,appPoisson.drawProb,appPoisson.awayWinProb,appPoisson.over25Prob,appPoisson.bttsYesProb];
   if(appP.some(x=>!Number.isFinite(x)||x<0||x>1)||Math.abs(appP.slice(0,3).reduce((a,b)=>a+b,0)-1)>1e-6)throw Error('Invalid application Poisson probabilities in shadow capture');
  }
  const p:Forecast=appPoisson?{...rawPoisson,p1x2:[appPoisson.homeWinProb,appPoisson.drawProb,appPoisson.awayWinProb],over25:appPoisson.over25Prob,btts:appPoisson.bttsYesProb}:rawPoisson;
  const nb=negativeBinomialForecast(lh,la,nbShape),nbExact=negativeBinomialForecast(lh,la,exactShape);
  const poissonIso:Forecast={
   ...p,
   p1x2:normalizeThree(isoPoisson1.map((fn,k)=>applyIsotonic(fn,p.p1x2[k]))),
   over25:applyIsotonic(isoPoissonOver,p.over25),
   btts:applyIsotonic(isoPoissonBtts,p.btts)
  };
  const nbIsoP1=normalizeThree(isoNb1.map((fn,k)=>applyIsotonic(fn,nb.p1x2[k])));
  const nbMarketTemperature:Forecast={
   ...nb,
   p1x2:applyThreeWayTemperature(nb.p1x2,temps.oneXtwo),
   over25:applyBinaryTemperature(nb.over25,temps.over25),
   btts:applyBinaryTemperature(nb.btts,temps.btts)
  };
  const nbMarketIsotonic:Forecast={...nb,p1x2:nbIsoP1};
  const blendGrid=normalize(p.grid.map((row,h)=>row.map((v,a)=>(1-.6)*v+.6*nbExact.grid[h][a])));
  const marketBlend:Forecast={
   ...summarize(blendGrid),
   p1x2:nbMarketIsotonic.p1x2,
   over25:poissonIso.over25,
   btts:poissonIso.btts
  };
  const result={Poisson:{...p,...(appPoisson?.topCorrectScores?{exactScoreTop5:appPoisson.topCorrectScores}: {})},NBMarketTemperature:nbMarketTemperature,Isotonic:poissonIso,MarketBlendTuned:marketBlend};
  for(const [name,f] of Object.entries(result))validate(f,name);
  return Object.fromEntries(Object.entries(result).map(([name,f])=>[name,{
   p1x2:{home:f.p1x2[0],draw:f.p1x2[1],away:f.p1x2[2]},
   over25:f.over25,btts:f.btts,exactScoreGrid:f.grid,
   ...(name==='Poisson'&&(f as any).exactScoreTop5?{exactScoreTop5:(f as any).exactScoreTop5}:{})
  }]));
 };
}
