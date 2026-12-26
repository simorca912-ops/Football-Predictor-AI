import { readFile, mkdir, writeFile } from 'node:fs/promises';

type Fixture = {
  fixtureId:string; matchDate:string; kickoffUtc:string; league:string;
  homeTeamId:string; awayTeamId:string; lambdaHome:number; lambdaAway:number;
  actualHomeGoals:number; actualAwayGoals:number; historyCutoffUtc:string;
  walkForwardAsOf:boolean; sourceCohort:string;
};
type TeamMatch={time:number;gf:number;ga:number};
type Row={f:Fixture;lh:number;la:number;profile:'closed'|'balanced'|'open';historyHome:number;historyAway:number};
const INPUT='research-data/top5-exact-score-frozen-933.json';
const OUTPUT='artifacts/top5-adaptive-open-closed.json';
const EPS=1e-12;
function fail(s:string):never{throw new Error('[TOP5_ADAPTIVE_ABORT] '+s)}
function poisson(k:number,l:number){return l<=0?(k===0?1:0):Math.exp(-l+k*Math.log(l)-logFact(k))}
function logFact(n:number){let x=0;for(let i=2;i<=n;i++)x+=Math.log(i);return x}
function maxGoals(l:number){let p=Math.exp(-l),cdf=p,k=0;while(1-cdf>1e-10&&k<40){k++;p*=l/k;cdf+=p}return k}
function pmf(k:number,l:number){return poisson(k,l)}
function topOrder(p:number[]){return p.map((v,i)=>({v,i})).sort((a,b)=>b.v-a.v||a.i-b.i).map(x=>x.i)}
function rolling(xs:TeamMatch[],cutoff:number){const prior=xs.filter(x=>x.time<cutoff).sort((a,b)=>b.time-a.time).slice(0,5);if(prior.length<3)return null;let sw=0,gf=0,ga=0;prior.forEach((x,i)=>{const w=Math.pow(.72,i);sw+=w;gf+=w*x.gf;ga+=w*x.ga});return {gf:gf/sw,ga:ga/sw,n:prior.length}}
function buildRows(fs:Fixture[]):Row[]{
 const teams=new Map<string,TeamMatch[]>(),leagueGoals=new Map<string,number[]>();
 const sorted=[...fs].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const out:Row[]=[];
 for(const f of sorted){
  if(!f.walkForwardAsOf||f.sourceCohort!=='exploratory-933')fail('unexpected cohort');
  const cutoff=Date.parse(f.historyCutoffUtc),ht=teams.get(f.homeTeamId)??[],at=teams.get(f.awayTeamId)??[];
  const h=rolling(ht,cutoff),a=rolling(at,cutoff),lg=leagueGoals.get(f.league)??[];
  const leagueAvg=lg.length?lg.reduce((s,x)=>s+x,0)/lg.length:1.35;
  const hSignal=h&&a?((h.gf+a.ga)/2)/Math.max(.3,leagueAvg):1;
  const aSignal=h&&a?((a.gf+h.ga)/2)/Math.max(.3,leagueAvg):1;
  const homeForm=h&&a?Math.max(.65,Math.min(1.45,hSignal)):1;
  const awayForm=h&&a?Math.max(.65,Math.min(1.45,aSignal)):1;
  const total=f.lambdaHome+f.lambdaAway;
  const profile=total>=3.25?'open':total<=2.25?'closed':'balanced';
  out.push({f,lh:f.lambdaHome,la:f.lambdaAway,profile,historyHome:h?.n??0,historyAway:a?.n??0});
  // Only completed earlier cohort fixtures can enter history for later kickoffs.
  const time=Date.parse(f.kickoffUtc);
  if(Number.isFinite(time)){
   teams.set(f.homeTeamId,[...ht,{time,gf:f.actualHomeGoals,ga:f.actualAwayGoals}]);
   teams.set(f.awayTeamId,[...at,{time,gf:f.actualAwayGoals,ga:f.actualHomeGoals}]);
   leagueGoals.set(f.league,[...lg,(f.actualHomeGoals+f.actualAwayGoals)/2]);
  }
 }
 // Form is recomputed in a second strict as-of pass, avoiding same-kickoff leakage.
 const history=new Map<string,TeamMatch[]>(),league=new Map<string,number[]>(),rows:Row[]=[];
 for(const f of sorted){
  const cutoff=Date.parse(f.historyCutoffUtc),h=rolling(history.get(f.homeTeamId)??[],cutoff),a=rolling(history.get(f.awayTeamId)??[],cutoff);
  const lg=league.get(f.league)??[],avg=lg.length?lg.reduce((s,x)=>s+x,0)/lg.length:1.35;
  const hs=h&&a?Math.max(.65,Math.min(1.45,((h.gf+a.ga)/2)/Math.max(.3,avg))):1;
  const as=a&&h?Math.max(.65,Math.min(1.45,((a.gf+h.ga)/2)/Math.max(.3,avg))):1;
  rows.push({f,lh:f.lambdaHome,la:f.lambdaAway,profile:(f.lambdaHome*hs+f.lambdaAway*as)>=3.25?'open':(f.lambdaHome*hs+f.lambdaAway*as)<=2.25?'closed':'balanced',historyHome:h?.n??0,historyAway:a?.n??0});
  const t=Date.parse(f.kickoffUtc);
  const add=(id:string,gf:number,ga:number)=>history.set(id,[...(history.get(id)??[]),{time:t,gf,ga}]);
  add(f.homeTeamId,f.actualHomeGoals,f.actualAwayGoals);add(f.awayTeamId,f.actualAwayGoals,f.actualHomeGoals);
  league.set(f.league,[...lg,(f.actualHomeGoals+f.actualAwayGoals)/2]);
 }
 return rows;
}
function split(rows:Row[]){const dates=[...new Set(rows.map(x=>x.f.matchDate))].sort();let cut=1,best=Infinity;for(let i=1;i<dates.length;i++){const n=rows.filter(x=>x.f.matchDate<dates[i]).length,d=Math.abs(n-Math.floor(rows.length*.637));if(d<best){best=d;cut=i}}return {train:rows.filter(x=>x.f.matchDate<dates[cut]),test:rows.filter(x=>x.f.matchDate>=dates[cut])}}
function adjusted(r:Row,alpha:number){const f=r.f;const h=Math.max(.65,Math.min(1.45,r.lh/Math.max(.1,f.lambdaHome)));const a=Math.max(.65,Math.min(1.45,r.la/Math.max(.1,f.lambdaAway)));return [f.lambdaHome*Math.pow(h,alpha),f.lambdaAway*Math.pow(a,alpha)] as const}
function predict(lh:number,la:number){const mh=maxGoals(lh),ma=maxGoals(la),scores:{h:number;a:number;p:number}[]=[];let mass=0;for(let h=0;h<=mh;h++)for(let a=0;a<=ma;a++){const p=pmf(h,lh)*pmf(a,la);scores.push({h,a,p});mass+=p}if(mass<.999999)fail('score grid tail mass not captured');return scores.map(x=>({...x,p:x.p/mass}))}
function metrics(rows:Row[],alpha:number){let top1=0,top3=0,top5=0,ll=0,brier=0;const groups:Record<string,{n:number;top5:number}>={closed:{n:0,top5:0},balanced:{n:0,top5:0},open:{n:0,top5:0}};for(const r of rows){const [lh,la]=adjusted(r,alpha),s=predict(lh,la),o=topOrder(s.map(x=>x.p)),idx=s.findIndex(x=>x.h===r.f.actualHomeGoals&&x.a===r.f.actualAwayGoals);if(idx<0)fail('actual score outside dynamic grid');const t=o.indexOf(idx);top1+=Number(t===0);top3+=Number(t<3);top5+=Number(t<5);ll-=Math.log(Math.max(EPS,s[idx].p));brier+=s.reduce((v,x,i)=>v+(x.p-(i===idx?1:0))**2,0);groups[r.profile].n++;groups[r.profile].top5+=Number(t<5)}const n=rows.length;return {n,top1:top1/n,top3:top3/n,top5:top5/n,logLoss:ll/n,brier:brier/n,byProfile:Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,{n:v.n,top5:v.n?v.top5/v.n:null}]))}}
async function main(){const fs=JSON.parse(await readFile(INPUT,'utf8')) as Fixture[];if(fs.length!==933)fail('frozen cohort count mismatch');const rows=buildRows(fs),sp=split(rows);if(sp.train.length<500||sp.test.length<250||sp.train.at(-1)!.f.matchDate>=sp.test[0].f.matchDate)fail('date split failed');const candidates=[0,.1,.2,.3,.4,.5];const tuned=candidates.map(alpha=>({alpha,metrics:metrics(sp.train,alpha)})).sort((a,b)=>b.metrics.top5-a.metrics.top5||a.metrics.logLoss-b.metrics.logLoss);const alpha=tuned[0].alpha,baseline=metrics(sp.test,0),adaptive=metrics(sp.test,alpha);const report={status:'EXPLORATORY_ONLY',purpose:'Adaptive open/balanced/closed exact-score ranking using strictly prior team form from the frozen cohort. Not production.',input:{fixtures:fs.length,firstDate:rows[0].f.matchDate,lastDate:rows.at(-1)!.f.matchDate},split:{train:sp.train.length,test:sp.test.length,trainEnd:sp.train.at(-1)!.f.matchDate,testStart:sp.test[0].f.matchDate,sameDayLeakage:false},history:{minimumPriorMatches:3,rollingWindow:5,recencyWeight:.72,historyOnlyBeforeSixHourCutoff:true,teamsWithInsufficientHistoryUseOriginalLambdas:true},tuning:{objective:'training Top-5; LogLoss tie-break',candidates:tuned},selectedAlpha:alpha,baseline,adaptive,delta:{top1:adaptive.top1-baseline.top1,top3:adaptive.top3-baseline.top3,top5:adaptive.top5-baseline.top5,logLoss:adaptive.logLoss-baseline.logLoss,brier:adaptive.brier-baseline.brier},guardrails:{oddsUsed:false,holdoutOpened:false,productionChanged:false,poissonChanged:false,uiChanged:false,merged:false}};await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');console.log('[TOP5_ADAPTIVE_REPORT]',JSON.stringify(report,null,2))}
main().catch(e=>{console.error(e);process.exitCode=1});
