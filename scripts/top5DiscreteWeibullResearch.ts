import { readFile, mkdir, writeFile } from 'node:fs/promises';

type Fixture={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;historyCutoffUtc:string;walkForwardAsOf:boolean;sourceCohort:string};
type Score={h:number;a:number;p:number};
const INPUT='research-data/top5-exact-score-frozen-933.json';
const OUTPUT='artifacts/top5-discrete-weibull.json';
const EPS=1e-12;
function fail(s:string):never{throw new Error('[TOP5_DISCRETE_WEIBULL_ABORT] '+s)}
function logFact(n:number){let s=0;for(let i=2;i<=n;i++)s+=Math.log(i);return s}
function poisson(l:number,max=60){const out:number[]=[];let p=Math.exp(-l),sum=p;out.push(p);for(let k=1;k<=max;k++){p*=l/k;out.push(p);sum+=p;if(1-sum<1e-11)break}return out}
function dwQForMean(mean:number,beta:number){
 if(!(mean>0)||!(beta>0))fail('invalid mean or beta');
 const expected=(q:number)=>{let s=0;for(let k=1;k<=2000;k++){const term=Math.pow(q,Math.pow(k,beta));s+=term;if(term<1e-13&&k>mean*4+30)break}return s};
 let lo=1e-10,hi=1-1e-12;
 for(let i=0;i<90;i++){const mid=(lo+hi)/2;if(expected(mid)>mean)hi=mid;else lo=mid}
 return (lo+hi)/2;
}
function discreteWeibull(mean:number,beta:number){
 const q=dwQForMean(mean,beta),out:number[]=[];
 for(let k=0;k<=80;k++){const s0=Math.pow(q,Math.pow(k,beta)),s1=Math.pow(q,Math.pow(k+1,beta));out.push(Math.max(0,s0-s1));if(s1<1e-11)break}
 const total=out.reduce((a,b)=>a+b,0);
 if(total<.999999||total>1.000001)fail('discrete Weibull tail not normalized: '+total);
 return out.map(x=>x/total);
}
function scores(ph:number[],pa:number[]):Score[]{const out:Score[]=[];for(let h=0;h<ph.length;h++)for(let a=0;a<pa.length;a++)out.push({h,a,p:ph[h]*pa[a]});const total=out.reduce((s,x)=>s+x.p,0);if(total<.999999||total>1.000001)fail('joint distribution not normalized');return out.map(x=>({...x,p:x.p/total}))}
function ranking(xs:Score[]){return xs.map((x,i)=>({i,p:x.p})).sort((a,b)=>b.p-a.p||a.i-b.i).map(x=>x.i)}
function split(fs:Fixture[]){const dates=[...new Set(fs.map(x=>x.matchDate))].sort();let ci=1,best=Infinity;for(let i=1;i<dates.length;i++){const n=fs.filter(x=>x.matchDate<dates[i]).length,d=Math.abs(n-Math.floor(fs.length*.637));if(d<best){best=d;ci=i}}return {train:fs.filter(x=>x.matchDate<dates[ci]),test:fs.filter(x=>x.matchDate>=dates[ci])}}
function metrics(fs:Fixture[],beta:number|null){
 let top1=0,top3=0,top5=0,ll=0,brier=0;
 for(const f of fs){const ph=beta===null?poisson(f.lambdaHome):discreteWeibull(f.lambdaHome,beta),pa=beta===null?poisson(f.lambdaAway):discreteWeibull(f.lambdaAway,beta),xs=scores(ph,pa),order=ranking(xs),actual=xs.findIndex(x=>x.h===f.actualHomeGoals&&x.a===f.actualAwayGoals);if(actual<0)fail('actual score outside generated support');const pos=order.indexOf(actual);top1+=Number(pos===0);top3+=Number(pos<3);top5+=Number(pos<5);ll-=Math.log(Math.max(EPS,xs[actual].p));brier+=xs.reduce((z,x,i)=>z+(x.p-(i===actual?1:0))**2,0)}
 const n=fs.length;return {n,top1:top1/n,top3:top3/n,top5:top5/n,logLoss:ll/n,brier:brier/n}
}
async function main(){
 const fs=JSON.parse(await readFile(INPUT,'utf8')) as Fixture[];
 if(fs.length!==933)fail('expected frozen 933 cohort');
 if(fs.some(f=>!f.walkForwardAsOf||f.sourceCohort!=='exploratory-933'||!Number.isFinite(f.lambdaHome)||!Number.isFinite(f.lambdaAway)||f.lambdaHome<=0||f.lambdaAway<=0))fail('invalid cohort or feature provenance');
 const ordered=[...fs].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)),sp=split(ordered);
 if(sp.train.length<500||sp.test.length<250||sp.train.at(-1)!.matchDate>=sp.test[0].matchDate)fail('chronological split invalid');
 const candidates=[.65,.8,.9,1,1.1,1.25,1.5,1.8,2.1];
 const tuning=candidates.map(beta=>({beta,metrics:metrics(sp.train,beta)})).sort((a,b)=>b.metrics.top5-a.metrics.top5||a.metrics.logLoss-b.metrics.logLoss);
 const selected=tuning[0].beta,baseline=metrics(sp.test,null),challenger=metrics(sp.test,selected);
 const report={status:'EXPLORATORY_ONLY',model:'Independent discrete Weibull marginals',description:'Discrete Weibull count marginals with mean matched to each frozen Poisson lambda; home and away scores remain independent. No odds or market data.',input:{fixtures:fs.length,firstDate:ordered[0].matchDate,lastDate:ordered.at(-1)!.matchDate},split:{train:sp.train.length,validation:sp.test.length,trainEnd:sp.train.at(-1)!.matchDate,validationStart:sp.test[0].matchDate,sameDayLeakage:false},tuning:{objective:'training Top-5; LogLoss tie-break',betaCandidates:candidates,results:tuning},selectedBeta:selected,baseline,challenger,delta:{top1:challenger.top1-baseline.top1,top3:challenger.top3-baseline.top3,top5:challenger.top5-baseline.top5,logLoss:challenger.logLoss-baseline.logLoss,brier:challenger.brier-baseline.brier},limitations:['Only 933 exploratory fixtures; not a full historical archive.','The discrete Weibull mean is matched to existing Poisson lambdas; no new strength features are estimated.','Home and away goals remain independent; no copula dependence.','No confidence intervals yet; no model promotion allowed.'],guardrails:{oddsUsed:false,holdoutOpened:false,productionChanged:false,poissonChanged:false,uiChanged:false,merged:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\\n');console.log('[TOP5_DISCRETE_WEIBULL_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1});
