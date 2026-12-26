import { readFile, mkdir, writeFile } from 'node:fs/promises';

type Fixture={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;historyCutoffUtc:string;walkForwardAsOf:boolean;sourceCohort:string};
type Score={h:number;a:number;p:number};
const INPUT='research-data/top5-exact-score-frozen-933.json';
const OUTPUT='artifacts/top5-frank-copula.json';
const EPS=1e-12;
function fail(s:string):never{throw new Error('[TOP5_FRANK_COPULA_ABORT] '+s)}
function logFact(n:number){let s=0;for(let i=2;i<=n;i++)s+=Math.log(i);return s}
function poissonPmf(k:number,l:number){return l<=0?(k===0?1:0):Math.exp(-l+k*Math.log(l)-logFact(k))}
function marginal(l:number){const out:number[]=[];let p=Math.exp(-l),cdf=p;out.push(p);let k=0;while(1-cdf>1e-11&&k<60){k++;p*=l/k;out.push(p);cdf+=p}if(1-cdf>1e-8)fail('marginal tail exceeds tolerance');return out}
function frankCdf(u:number,v:number,t:number){
 if(Math.abs(t)<1e-8)return u*v;
 const et=Math.expm1(-t),eu=Math.expm1(-t*u),ev=Math.expm1(-t*v);
 const z=1+(eu*ev)/et;
 if(!(z>0))fail('invalid Frank copula CDF');
 return Math.max(0,Math.min(1,-Math.log(z)/t));
}
function joint(lh:number,la:number,theta:number):Score[]{
 const ph=marginal(lh),pa=marginal(la),fh:number[]=[],fa:number[]=[];
 let s=0;for(const p of ph){s+=p;fh.push(Math.min(1,s))}
 s=0;for(const p of pa){s+=p;fa.push(Math.min(1,s))}
 const out:Score[]=[];let total=0;
 for(let h=0;h<ph.length;h++)for(let a=0;a<pa.length;a++){
  const u=fh[h],v=fa[a],u0=h?fh[h-1]:0,v0=a?fa[a-1]:0;
  let p=frankCdf(u,v,theta)-frankCdf(u0,v,theta)-frankCdf(u,v0,theta)+frankCdf(u0,v0,theta);
  if(p<0&&p>-1e-10)p=0;
  if(p<0)fail('negative joint probability');
  out.push({h,a,p});total+=p;
 }
 if(total<.999999||total>1.000001)fail('joint distribution does not normalize: '+total);
 return out.map(x=>({...x,p:x.p/total}));
}
function ranking(xs:Score[]){return xs.map((x,i)=>({i,p:x.p})).sort((a,b)=>b.p-a.p||a.i-b.i).map(x=>x.i)}
function split(fs:Fixture[]){const dates=[...new Set(fs.map(x=>x.matchDate))].sort();let ci=1,best=Infinity;for(let i=1;i<dates.length;i++){const n=fs.filter(x=>x.matchDate<dates[i]).length,d=Math.abs(n-Math.floor(fs.length*.637));if(d<best){best=d;ci=i}}return {train:fs.filter(x=>x.matchDate<dates[ci]),test:fs.filter(x=>x.matchDate>=dates[ci])}}
function metrics(fs:Fixture[],theta:number){
 let top1=0,top3=0,top5=0,ll=0,brier=0;
 for(const f of fs){const xs=joint(f.lambdaHome,f.lambdaAway,theta),order=ranking(xs),actual=xs.findIndex(x=>x.h===f.actualHomeGoals&&x.a===f.actualAwayGoals);if(actual<0)fail('actual score outside adaptive grid');const pos=order.indexOf(actual);top1+=Number(pos===0);top3+=Number(pos<3);top5+=Number(pos<5);ll-=Math.log(Math.max(EPS,xs[actual].p));brier+=xs.reduce((z,x,i)=>z+(x.p-(i===actual?1:0))**2,0)}
 const n=fs.length;return {n,top1:top1/n,top3:top3/n,top5:top5/n,logLoss:ll/n,brier:brier/n}
}
async function main(){
 const fs=JSON.parse(await readFile(INPUT,'utf8')) as Fixture[];
 if(fs.length!==933)fail('expected frozen 933 cohort');
 if(fs.some(f=>!f.walkForwardAsOf||f.sourceCohort!=='exploratory-933'||!Number.isFinite(f.lambdaHome)||!Number.isFinite(f.lambdaAway)))fail('invalid cohort or feature provenance');
 const ordered=[...fs].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc));
 const sp=split(ordered);if(sp.train.length<500||sp.test.length<250||sp.train.at(-1)!.matchDate>=sp.test[0].matchDate)fail('chronological split invalid');
 const candidates=[-4,-2,-1,0,1,2,4];
 const tuning=candidates.map(theta=>({theta,metrics:metrics(sp.train,theta)})).sort((a,b)=>b.metrics.top5-a.metrics.top5||a.metrics.logLoss-b.metrics.logLoss);
 const selected=tuning[0].theta,baseline=metrics(sp.test,0),challenger=metrics(sp.test,selected);
 const report={status:'EXPLORATORY_ONLY',model:'Poisson marginals + Frank copula',description:'Dependence-only challenger. Marginals remain Poisson; Frank copula changes joint dependence. No odds or market data.',input:{fixtures:fs.length,firstDate:ordered[0].matchDate,lastDate:ordered.at(-1)!.matchDate},split:{train:sp.train.length,validation:sp.test.length,trainEnd:sp.train.at(-1)!.matchDate,validationStart:sp.test[0].matchDate,sameDayLeakage:false},tuning:{objective:'training Top-5; LogLoss tie-break',thetaCandidates:candidates,results:tuning},selectedTheta:selected,baseline,challenger,delta:{top1:challenger.top1-baseline.top1,top3:challenger.top3-baseline.top3,top5:challenger.top5-baseline.top5,logLoss:challenger.logLoss-baseline.logLoss,brier:challenger.brier-baseline.brier},limitations:['Only 933 exploratory fixtures; this is not a full historical archive.','Poisson marginal distributions are retained; only dependence is changed.','No confidence intervals yet; no model promotion allowed.'],guardrails:{oddsUsed:false,holdoutOpened:false,productionChanged:false,poissonChanged:false,uiChanged:false,merged:false}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\\n');console.log('[TOP5_FRANK_COPULA_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1});
