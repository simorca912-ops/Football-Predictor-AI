import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type F={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type C={h:number;a:number;base:number;x:number[]};
type R={f:F;c:C[];actual:number};
const INPUT='research-data/top5-exact-score-frozen-933.json', MANIFEST='research-data/top5-exact-score-frozen-933-manifest.json';
const OUTPUT='artifacts/top5-exact-score-engine-research.json', EPS=1e-12;
const CONFIGS=[
 {epochs:60,lr:0.01,ridge:0.1,margin:0.05,temp:0.5},
 {epochs:100,lr:0.015,ridge:0.5,margin:0.10,temp:0.5},
 {epochs:140,lr:0.01,ridge:1,margin:0.15,temp:0.75}
] as const;
function fail(s:string):never{throw new Error('[TOP5_RESEARCH_ABORT] '+s)}
function lf(n:number){let s=0;for(let i=2;i<=n;i++)s+=Math.log(i);return s}
function pois(k:number,l:number){return l<=0?(k===0?1:0):Math.exp(-l+k*Math.log(l)-lf(k))}
function maxg(l:number){let p=Math.exp(-l),s=p,k=0;while(1-s>1e-12&&k<80){k++;p*=l/k;s+=p}return k}
function feat(h:number,a:number,lh:number,la:number){return [
 Number(h===0&&a===0),Number(h===1&&a===1),Number(h===1&&a===0),Number(h===0&&a===1),
 Number(h===2&&a===0),Number(h===0&&a===2),Number(h===2&&a===1),Number(h===1&&a===2),
 Number(h===2&&a===2),Number(h===a),Number(h>0&&a>0),Number(h===0),Number(a===0),
 Number(h+a<=2),Number(h+a>=4),(h+a-lh-la)/2,(h-a-lh+la)/2,(h-lh)/2,(a-la)/2,
 Number(h>=2&&a>=2),Number(h>=3),Number(a>=3)
]}
function prep(f:F):R{
 const m=Math.max(14,maxg(f.lambdaHome),maxg(f.lambdaAway),f.actualHomeGoals,f.actualAwayGoals),c:C[]=[];let mass=0;
 for(let h=0;h<=m;h++)for(let a=0;a<=m;a++){const base=pois(h,f.lambdaHome)*pois(a,f.lambdaAway);c.push({h,a,base,x:feat(h,a,f.lambdaHome,f.lambdaAway)});mass+=base}
 if(!(mass>0))fail('bad baseline mass '+f.fixtureId);for(const z of c)z.base/=mass;
 const actual=c.findIndex(z=>z.h===f.actualHomeGoals&&z.a===f.actualAwayGoals);if(actual<0)fail('actual score missing '+f.fixtureId);
 return {f,c,actual}
}
function softmax(z:number[]){const m=Math.max(...z),e=z.map(x=>Math.exp(Math.max(-60,x-m))),s=e.reduce((a,b)=>a+b,0);return e.map(x=>x/s)}
function order(p:number[]){return p.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v||a.i-b.i).map(x=>x.i)}
function gamma(z:number):number{
 const p=[676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,12.507343278686905,-0.13857109526572012,9.9843695780195716e-6,1.5056327351493116e-7];
 if(z<0.5)return Math.log(Math.PI)-Math.log(Math.sin(Math.PI*z))-gamma(1-z);
 let x=0.99999999999980993,t=z-1;for(let i=0;i<p.length;i++)x+=p[i]/(t+i+1);const u=t+p.length-0.5;
 return 0.9189385332046727+(t+0.5)*Math.log(u)-u+Math.log(x)
}
function dist(r:R,model:string,q:any={}):number[]{
 const lh=r.f.lambdaHome,la=r.f.lambdaAway;
 if(model==='rank'||model==='logrank')return softmax(r.c.map(c=>Math.log(Math.max(EPS,c.base))+c.x.reduce((s,x,i)=>s+x*(q.w[i]??0),0)));
 const raw:number[]=[];let mass=0;
 for(const c of r.c){let p=0;
  if(model==='pois')p=c.base;
  else if(model==='dc'){let t=1,rho=q.rho;if(c.h===0&&c.a===0)t=1-lh*la*rho;else if(c.h===0&&c.a===1)t=1+lh*rho;else if(c.h===1&&c.a===0)t=1+la*rho;else if(c.h===1&&c.a===1)t=1-rho;p=c.base*Math.max(0,t)}
  else if(model==='bi'){const lc=Math.min(q.lc,Math.min(lh,la)*0.95),l1=Math.max(EPS,lh-lc),l2=Math.max(EPS,la-lc);for(let k=0;k<=Math.min(c.h,c.a);k++)p+=Math.exp(-(l1+l2+lc)+(c.h-k)*Math.log(l1)-lf(c.h-k)+(c.a-k)*Math.log(l2)-lf(c.a-k)+(lc>0?k*Math.log(lc)-lf(k):(k===0?0:-Infinity))) }
  else if(model==='nb'){const shape=q.shape;const nb=(k:number,l:number)=>Math.exp(gamma(k+shape)-gamma(shape)-lf(k)+shape*Math.log(shape/(shape+l))+k*Math.log(l/(shape+l)));p=nb(c.h,lh)*nb(c.a,la)}
  else if(model==='zip'){const pi=q.pi,zi=(k:number,l:number)=>k===0?pi+(1-pi)*pois(0,l):(1-pi)*pois(k,l);p=zi(c.h,lh)*zi(c.a,la)}
  raw.push(p);mass+=p
 }
 if(!(mass>0)||!Number.isFinite(mass))fail('invalid distribution '+model);
 return raw.map(x=>x/mass)
}
type PM={top1:number;top3:number;top5:number;logLoss:number;brier:number;date:string};
function evaluate(rows:R[],model:string,q:any={}){
 const per:PM[]=rows.map(r=>{const p=dist(r,model,q),o=order(p),b=p.reduce((s,v,i)=>s+(v-(i===r.actual?1:0))**2,0);return {top1:Number(o[0]===r.actual),top3:Number(o.slice(0,3).includes(r.actual)),top5:Number(o.slice(0,5).includes(r.actual)),logLoss:-Math.log(Math.max(EPS,p[r.actual])),brier:b,date:r.f.matchDate}});
 const avg=(k:keyof PM)=>per.reduce((s,x)=>s+(x[k] as number),0)/Math.max(1,per.length);
 return {metrics:{n:rows.length,top1:avg('top1'),top3:avg('top3'),top5:avg('top5'),logLoss:avg('logLoss'),brier:avg('brier')},per}
}
function fitRho(rows:R[]){let best=0,loss=Infinity;for(const rho of [-.15,-.1,-.075,-.05,-.025,0,.025,.05,.075,.1,.15]){const l=evaluate(rows,'dc',{rho}).metrics.logLoss;if(l<loss){loss=l;best=rho}}return best}
function fitLc(rows:R[]){let s=0,lim=Infinity;for(const r of rows){s+=(r.f.actualHomeGoals-r.f.lambdaHome)*(r.f.actualAwayGoals-r.f.lambdaAway);lim=Math.min(lim,Math.min(r.f.lambdaHome,r.f.lambdaAway)*.95)}return Math.max(0,Math.min(lim,s/Math.max(1,rows.length)))}
function fitShape(rows:R[]){let best=1000,loss=Infinity;for(const shape of [2,3,4,6,10,20,50,100,1000]){const l=evaluate(rows,'nb',{shape}).metrics.logLoss;if(l<loss){loss=l;best=shape}}return best}
function fitZip(rows:R[]){let best=0,loss=Infinity;for(const pi of [0,.02,.04,.06,.08,.1,.15]){const l=evaluate(rows,'zip',{pi}).metrics.logLoss;if(l<loss){loss=l;best=pi}}return best}
function fitLogRank(rows:R[],epochs=120,lr=.025,ridge=.5){const d=rows[0].c[0].x.length;let w=Array(d).fill(0) as number[];for(let ep=0;ep<epochs;ep++){const g=Array(d).fill(0) as number[];for(const r of rows){const p=softmax(r.c.map(c=>Math.log(Math.max(EPS,c.base))+c.x.reduce((s,x,i)=>s+x*w[i],0)));for(let j=0;j<r.c.length;j++){const e=p[j]-(j===r.actual?1:0);for(let k=0;k<d;k++)g[k]+=e*r.c[j].x[k]}}for(let k=0;k<d;k++){g[k]=g[k]/rows.length+ridge*w[k];w[k]-=lr*g[k]}}return w}
function fitTop5(rows:R[],cfg:typeof CONFIGS[number]){const d=rows[0].c[0].x.length;let w=Array(d).fill(0) as number[];for(let ep=0;ep<cfg.epochs;ep++){const g=Array(d).fill(0) as number[];let active=0;for(const r of rows){const z=r.c.map(c=>Math.log(Math.max(EPS,c.base))+c.x.reduce((s,x,i)=>s+x*w[i],0)),top=order(z).slice(0,5);if(top.includes(r.actual))continue;active++;const a=r.c[r.actual],za=z[r.actual];for(const j of top){const b=r.c[j],d0=(z[j]-za+cfg.margin)/cfg.temp,sig=d0>30?1:d0< -30?0:1/(1+Math.exp(-d0));for(let k=0;k<d;k++)g[k]+=sig*(b.x[k]-a.x[k])/cfg.temp}}const den=Math.max(1,active*5);for(let k=0;k<d;k++){g[k]=g[k]/den+cfg.ridge*w[k];w[k]-=cfg.lr*g[k]}}return w}
function splitDates(fs:F[],target:number){const ds=[...new Set(fs.map(x=>x.matchDate))].sort();let cut=1,best=Infinity;for(let i=1;i<ds.length;i++){const n=fs.filter(x=>x.matchDate<ds[i]).length,d=Math.abs(n-target);if(d<best){best=d;cut=i}}return {train:fs.filter(x=>x.matchDate<ds[cut]),test:fs.filter(x=>x.matchDate>=ds[cut])}}
function folds(fs:F[]){const ds=[...new Set(fs.map(x=>x.matchDate))].sort();return [[.5,.67],[.67,.83],[.83,1]].map(([a,b])=>{const i=Math.floor(ds.length*a),j=Math.max(i+1,Math.floor(ds.length*b)),tr=new Set(ds.slice(0,i)),te=new Set(ds.slice(i,j));return {train:fs.filter(x=>tr.has(x.matchDate)),test:fs.filter(x=>te.has(x.matchDate))}}).filter(x=>x.train.length>=100&&x.test.length>=30)}
function bootstrap(a:PM[],b:PM[],seed:number){let st=seed>>>0;const rand=()=>{st=(1664525*st+1013904223)>>>0;return st/4294967296};const groups=new Map<string,number[]>();a.forEach((x,i)=>groups.set(x.date,[...(groups.get(x.date)??[]),i]));const ds=[...groups.keys()],delta=a.map((x,i)=>b[i].top5-x.top5),s:number[]=[];for(let k=0;k<5000;k++){let v=0,n=0;for(let j=0;j<ds.length;j++)for(const i of groups.get(ds[Math.floor(rand()*ds.length)])!){v+=delta[i];n++}s.push(v/Math.max(1,n))}s.sort((x,y)=>x-y);return {top5Lift:delta.reduce((x,y)=>x+y,0)/Math.max(1,delta.length),ci95:[s[124],s[4874]],dateClusters:ds.length,resamples:5000}}
async function main(){
 const raw=await readFile(INPUT,'utf8'),m=JSON.parse(await readFile(MANIFEST,'utf8')),fs=JSON.parse(raw) as F[],hash=createHash('sha256').update(raw).digest('hex');
 if(fs.length!==m.fixtureCount||hash!==m.inputSha256||m.holdoutRowsRead!==0)fail('frozen input/manifest mismatch');
 const ids=new Set<string>();for(const f of fs){if(!f.fixtureId||ids.has(f.fixtureId))fail('duplicate ID');ids.add(f.fixtureId);if(f.sourceCohort!=='exploratory-933'||!f.walkForwardAsOf)fail('non walk-forward row');if(Date.parse(f.historyCutoffUtc)>=Date.parse(f.kickoffUtc))fail('post-kickoff cutoff');if(!(f.lambdaHome>0&&f.lambdaAway>0))fail('invalid lambda');if(!Number.isInteger(f.actualHomeGoals)||!Number.isInteger(f.actualAwayGoals))fail('invalid score')}
 fs.sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const sp=splitDates(fs,Math.floor(fs.length*.637));if(sp.train.length<500||sp.test.length<250||sp.train.at(-1)!.matchDate>=sp.test[0].matchDate)fail('chronological split failed');
 const tr=sp.train.map(prep),va=sp.test.map(prep),cv=folds(sp.train);if(cv.length!==3)fail('need three date-disjoint folds');
 const tuned=CONFIGS.map(cfg=>{const res=cv.map(f=>evaluate(f.test.map(prep),'rank',{w:fitTop5(f.train.map(prep),cfg)}).metrics),n=res.reduce((s,x)=>s+x.n,0);return {config:cfg,folds:res,top5:res.reduce((s,x)=>s+x.top5*x.n,0)/n,logLoss:res.reduce((s,x)=>s+x.logLoss*x.n,0)/n}}).sort((a,b)=>b.top5-a.top5||a.logLoss-b.logLoss);
 const cfg=tuned[0].config,rho=fitRho(tr),lc=fitLc(tr),shape=fitShape(tr),pi=fitZip(tr),wTop=fitTop5(tr,cfg),wLog=fitLogRank(tr);
 const specs=[['OriginalPoisson','pois',{}],['DixonColes','dc',{rho}],['BivariatePoisson','bi',{lc}],['NegativeBinomial','nb',{shape}],['ZeroInflatedPoisson','zip',{pi}],['LogLossResidualRanker','logrank',{w:wLog}],['DirectTop5Ranker','rank',{w:wTop}]] as const;
 const base=evaluate(va,'pois'),results=specs.map(([name,model,q],i)=>{const x=evaluate(va,model,q);return {name,parameters:name==='LogLossResidualRanker'||name==='DirectTop5Ranker'?{weights:q.w}:q,metrics:x.metrics,deltaVsPoisson:{top1:x.metrics.top1-base.metrics.top1,top3:x.metrics.top3-base.metrics.top3,top5:x.metrics.top5-base.metrics.top5,logLoss:x.metrics.logLoss-base.metrics.logLoss,brier:x.metrics.brier-base.metrics.brier},pairedTop5Bootstrap:i===0?null:bootstrap(base.per,x.per,20261226+i*101)}});
 const report={status:'TOP5_EXACT_SCORE_RESEARCH_COMPLETE',purpose:'Research-only Top-5 scoreline ranking tournament. Not connected to live or production forecasts.',input:{sha256:hash,fixtures:fs.length,uniqueIds:ids.size,firstDate:fs[0].matchDate,lastDate:fs.at(-1)!.matchDate,leagues:[...new Set(fs.map(x=>x.league))].sort()},split:{training:tr.length,validation:va.length,trainStart:sp.train[0].matchDate,trainEnd:sp.train.at(-1)!.matchDate,validationStart:sp.test[0].matchDate,validationEnd:sp.test.at(-1)!.matchDate,sameDayLeakage:false,folds:cv.map(x=>({training:x.train.length,validation:x.test.length,trainingEnd:x.train.at(-1)!.matchDate,validationStart:x.test[0].matchDate}))},tuning:{objective:'maximize Top-5 hit rate in expanding date-disjoint folds; LogLoss tie-break',selectedDirectTop5Config:cfg,configResults:tuned,dcRho:rho,bivariateCommonComponent:lc,negativeBinomialShape:shape,zeroInflation:pi},baseline:base.metrics,results,guardrails:{parametersFitOnTrainingOnly:true,validationUsedForTuning:false,holdoutOpened:false,oddsUsed:false,productionChanged:false,poissonSourceChanged:false,uiChanged:false,merged:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');console.log('[TOP5_EXACT_SCORE_RESEARCH_REPORT]',JSON.stringify(report,null,2))
}
main().catch(e=>{console.error(e);process.exitCode=1});

// Research workflow trigger: isolated Top-5 tournament only.

// Trigger run with corrected dependency installation.

// rerun after bivariate PMF syntax fix

// Bootstrap lift is candidate minus baseline; keep the sign convention explicit.

// rerun after correcting bootstrap sign.
