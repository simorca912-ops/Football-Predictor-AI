import { mkdir, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';

const LEAGUES=['eng.1','esp.1','ger.1','ita.1','fra.1'] as const;
const WEIGHTS=[0,0.05,0.10,0.15,0.20,0.25,0.30,0.35,0.40] as const;
const BASE_WEIGHT=0.4;
const BUFFER_MS=6*60*60*1000;
const EPS=1e-12;
type Row={
 leagueSlug:string;eventId:string;matchDate:string;predictedAt:string;
 baselinePoisson:{homeWinProb:number;drawProb:number;awayWinProb:number;over25Prob:number;bttsYesProb:number};
 actualResult:{homeGoals:number;awayGoals:number;totalGoals:number;outcome:'1'|'X'|'2';btts:boolean}|null;
};
type Pred={p1:number[];over:number;btts:number};
function abort(s:string):never{throw new Error('[RECENCY_BLEND_OOF_ABORT] '+s);}
function pred(r:Row):Pred{const p=r.baselinePoisson;return{p1:[p.homeWinProb/100,p.drawProb/100,p.awayWinProb/100],over:p.over25Prob/100,btts:p.bttsYesProb/100};}
function labels(r:Row){const a=r.actualResult!;return{one:a.outcome==='1'?0:a.outcome==='X'?1:2,over:a.totalGoals>=3?1:0,btts:a.btts?1:0};}
function score(rows:Row[],model:(r:Row)=>Pred){
 const out:any={};
 for(const market of ['1X2','OVER25','BTTS'] as const){
  const ll:number[]=[],br:number[]=[],hit:number[]=[],dates:string[]=[];
  for(const r of rows){const p=model(r),y=labels(r);const ps=market==='1X2'?p.p1:market==='OVER25'?[1-p.over,p.over]:[1-p.btts,p.btts];const t=market==='1X2'?y.one:market==='OVER25'?y.over:y.btts;const pick=ps.indexOf(Math.max(...ps));ll.push(-Math.log(Math.max(EPS,ps[t])));br.push(ps.reduce((z,x,i)=>z+(x-(i===t?1:0))**2,0));hit.push(Number(pick===t));dates.push(r.matchDate.slice(0,10));}
  const mean=(a:number[])=>a.reduce((x,y)=>x+y,0)/Math.max(1,a.length);
  out[market]={matches:rows.length,accuracy:mean(hit),logLoss:mean(ll),brier:mean(br),perMatch:{ll,br,hit,dates}};
 }
 return out;
}
function boot(base:number[],candidate:number[],dates:string[],seed:number){
 let st=seed>>>0;const rand=()=>{st=(1664525*st+1013904223)>>>0;return st/4294967296;};
 const groups=new Map<string,number[]>();dates.forEach((d,i)=>{const a=groups.get(d)??[];a.push(i);groups.set(d,a);});
 const keys=[...groups.keys()],delta=base.map((x,i)=>x-candidate[i]),samples:number[]=[];
 for(let b=0;b<4000;b++){let sum=0,n=0;for(let j=0;j<keys.length;j++){for(const i of groups.get(keys[Math.floor(rand()*keys.length)])!){sum+=delta[i];n++;}}samples.push(sum/Math.max(1,n));}
 samples.sort((a,b)=>a-b);
 return{mean:delta.reduce((a,b)=>a+b,0)/Math.max(1,delta.length),ci95:[samples[99],samples[3899]],dateBlocks:keys.length,bootstrap:'paired date-cluster'};
}
async function main(){
 const byWeight=new Map<number,Map<string,Row>>();for(const w of WEIGHTS)byWeight.set(w,new Map());
 const failures:any[]=[];
 for(const w of WEIGHTS){
  for(const league of LEAGUES){
   try{
    const excludedByReason:Record<string,Set<string>>={delayed:new Set(),incomplete:new Set(),invalid_date:new Set(),time_buffer:new Set(),insufficient_prior_history:new Set()};
    const result=await runHistoricalWalkForwardBacktest(league,120,{persist:false,audit:{priorBufferMs:BUFFER_MS,homeHistoryLimit:1000,excludedByReason,recentOverallBlendWeight:w}});
    for(const raw of result.previewRecords??[]){const row=raw as unknown as Row;if(row.actualResult&&Number.isFinite(Date.parse(row.predictedAt)))byWeight.get(w)!.set(row.leagueSlug+':'+row.eventId,row);}
    console.log('[RECENCY_BLEND_LEAGUE]',JSON.stringify({weight:w,league,fixtures:result.previewRecords?.length??0}));
   }catch(e){const message=e instanceof Error?e.message:String(e);failures.push({weight:w,league,error:message});console.error('[RECENCY_BLEND_FAILED]',JSON.stringify({weight:w,league,error:message}));}
  }
 }
 const base=byWeight.get(BASE_WEIGHT)!;
 const common=[...base.keys()].filter(k=>WEIGHTS.every(w=>byWeight.get(w)!.has(k))).map(k=>base.get(k)!).sort((a,b)=>Date.parse(a.predictedAt)-Date.parse(b.predictedAt)||a.eventId.localeCompare(b.eventId));
 if(common.length<100)abort('fewer than 100 identical fixtures across all weights: '+common.length);
 const dates=[...new Set(common.map(r=>r.matchDate.slice(0,10)))].sort(),warm=Math.max(1,Math.floor(dates.length*.30)),testDates=dates.slice(warm);
 const foldDates=Array.from({length:5},(_,i)=>testDates.slice(Math.floor(i*testDates.length/5),Math.floor((i+1)*testDates.length/5))).filter(x=>x.length);
 const folds:any[]=[],baseParts:any={ '1X2':[],OVER25:[],BTTS:[]},candidateParts:any={ '1X2':[],OVER25:[],BTTS:[]},selected:number[]=[];
 for(let fi=0;fi<foldDates.length;fi++){
  const ds=new Set(foldDates[fi]),test=common.filter(r=>ds.has(r.matchDate.slice(0,10)));
  const first=Math.min(...test.map(r=>Date.parse(r.predictedAt)+BUFFER_MS));
  const train=common.filter(r=>!ds.has(r.matchDate.slice(0,10))&&Date.parse(r.predictedAt)+2*BUFFER_MS<=first);
  if(train.length<40||test.length<10)abort('fold '+(fi+1)+' too small train='+train.length+' test='+test.length);
  let chosen=BASE_WEIGHT,best=Infinity;const trainScores:any={};
  for(const w of WEIGHTS){const m=score(train,r=>pred(byWeight.get(w)!.get(r.leagueSlug+':'+r.eventId)!));const composite=(m['1X2'].brier/3+m.OVER25.brier+m.BTTS.brier)/3;trainScores[w]=composite;if(composite<best){best=composite;chosen=w;}}
  selected.push(chosen);
  const baseline=score(test,r=>pred(r));
  const candidate=score(test,r=>pred(byWeight.get(chosen)!.get(r.leagueSlug+':'+r.eventId)!));
  for(const m of ['1X2','OVER25','BTTS']){baseParts[m].push(baseline[m].perMatch);candidateParts[m].push(candidate[m].perMatch);}
  folds.push({fold:fi+1,trainMatches:train.length,testMatches:test.length,trainEnd:train.at(-1)?.matchDate,testStart:[...ds].sort()[0],testEnd:[...ds].sort().at(-1),selectedRecentOverallBlendWeight:chosen,trainingCompositeBrierByWeight:trainScores,baseline,candidate});
 }
 const results:any={};
 for(const m of ['1X2','OVER25','BTTS']){
  const flat=(k:string,parts:any[])=>parts.flatMap(p=>p[k]);const b=baseParts[m],c=candidateParts[m];
  const bll=flat('ll',b),cll=flat('ll',c),bbr=flat('br',b),cbr=flat('br',c),bh=flat('hit',b),ch=flat('hit',c),d=flat('dates',b);
  const mean=(a:number[])=>a.reduce((x,y)=>x+y,0)/Math.max(1,a.length);
  results[m]={matches:bll.length,baseline:{accuracy:mean(bh),logLoss:mean(bll),brier:mean(bbr)},walkForwardSelectedBlend:{accuracy:mean(ch),logLoss:mean(cll),brier:mean(cbr)},pairedImprovement:{logLoss:boot(bll,cll,d,20261231),brier:boot(bbr,cbr,d,20270101),accuracy:boot(bh,ch,d,20270102)},foldsBetterLogLoss:folds.filter(f=>f.candidate[m].logLoss<f.baseline[m].logLoss).length,foldsBetterBrier:folds.filter(f=>f.candidate[m].brier<f.baseline[m].brier).length};
 }
 const report={status:'POISSON_RECENCY_SEASON_BLEND_OOF_COMPLETE',source:'ESPN historical walk-forward, same strict prior-only pipeline',leagues:LEAGUES,fixtureCount:common.length,uniqueDateBlocks:dates.length,firstDate:dates[0],lastDate:dates.at(-1),protocol:{sameFixturesAcrossAllWeights:true,baselineRecentOverallBlendWeight:BASE_WEIGHT,candidateWeights:WEIGHTS,venueBlendFixedAt:0.30,seasonOverallWeight:'0.70 - recentOverallBlendWeight',sixHourCompletionBuffer:true,trainingOnlyWeightSelection:true,fiveChronologicalDateFolds:true,sameDayFixturesBatched:true,oddsUsed:false,productionPoissonModified:false,persist:false},selectedWeightsByFold:selected,results,folds,failures,guardrails:{productionChanged:false,persistedBacktestRecords:false,merged:false,allPredictionsPreKickoff:true}};
 await mkdir('artifacts',{recursive:true});await writeFile('artifacts/poisson-recency-season-blend-oof.json',JSON.stringify(report,null,2)+'\n');console.log('[POISSON_RECENCY_SEASON_BLEND_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
