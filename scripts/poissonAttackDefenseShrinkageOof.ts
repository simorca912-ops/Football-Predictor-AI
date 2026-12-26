import { mkdir, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'] as const;
const PRIORS = [0, 4, 8, 12, 16, 24, 32];
const BUFFER_MS = 6 * 60 * 60 * 1000;
const EPS = 1e-12;

type RecordRow = {
  leagueSlug: string; eventId: string; matchDate: string; predictedAt: string;
  strengthSnapshot: {
    homeAttackStrength: number; homeDefenseStrength: number;
    awayAttackStrength: number; awayDefenseStrength: number;
    homeSampleMatches: number; awaySampleMatches: number;
    homeRank: number | null; awayRank: number | null; leagueSize: number;
    leagueAvgHomeGoals: number; leagueAvgAwayGoals: number;
    usedLeagueBaselineFallback: boolean;
  };
  baselinePoisson: {
    lambdaHome: number; lambdaAway: number;
    homeWinProb: number; drawProb: number; awayWinProb: number;
    over25Prob: number; bttsYesProb: number;
  };
  actualResult: { homeGoals: number; awayGoals: number; totalGoals: number; outcome: '1'|'X'|'2'; btts: boolean } | null;
};
type Prediction = { p1:number[]; over:number; btts:number };
function stop(message:string):never { throw new Error('[ATTACK_DEFENSE_OOF_ABORT] '+message); }
function prediction(row:RecordRow, priorMatches:number):Prediction {
  const s=row.strengthSnapshot;
  const result=calculateShrunkPoissonPrediction({
    homeAttackStrength:s.homeAttackStrength, homeDefenseStrength:s.homeDefenseStrength,
    awayAttackStrength:s.awayAttackStrength, awayDefenseStrength:s.awayDefenseStrength,
    homeSampleMatches:s.homeSampleMatches, awaySampleMatches:s.awaySampleMatches,
    homeRank:s.homeRank, awayRank:s.awayRank, leagueSize:s.leagueSize,
    leagueAvgHomeGoals:s.leagueAvgHomeGoals, leagueAvgAwayGoals:s.leagueAvgAwayGoals,
    usedLeagueBaselineFallback:s.usedLeagueBaselineFallback, priorMatches,
  }).poisson;
  return {p1:[result.homeWinProb/100,result.drawProb/100,result.awayWinProb/100],over:result.over25Prob/100,btts:result.bttsYesProb/100};
}
function baseline(row:RecordRow):Prediction {
  const p=row.baselinePoisson;
  return {p1:[p.homeWinProb/100,p.drawProb/100,p.awayWinProb/100],over:p.over25Prob/100,btts:p.bttsYesProb/100};
}
function labels(row:RecordRow) {
  const a=row.actualResult!;
  return {one:a.outcome==='1'?0:a.outcome==='X'?1:2,over:a.totalGoals>=3?1:0,btts:a.btts?1:0};
}
function score(rows:RecordRow[], model:(r:RecordRow)=>Prediction) {
  const values:any={};
  for(const market of ['1X2','OVER25','BTTS'] as const) {
    const ll:number[]=[], br:number[]=[], hit:number[]=[], dates:string[]=[];
    for(const r of rows) {
      const p=model(r), y=labels(r);
      const probs=market==='1X2'?p.p1:market==='OVER25'?[1-p.over,p.over]:[1-p.btts,p.btts];
      const target=market==='1X2'?y.one:market==='OVER25'?y.over:y.btts;
      const chosen=probs.indexOf(Math.max(...probs));
      ll.push(-Math.log(Math.max(EPS,probs[target])));
      br.push(probs.reduce((sum,x,i)=>sum+(x-(i===target?1:0))**2,0));
      hit.push(Number(chosen===target)); dates.push(r.matchDate.slice(0,10));
    }
    const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/Math.max(1,x.length);
    values[market]={matches:rows.length,accuracy:mean(hit),logLoss:mean(ll),brier:mean(br),perMatch:{ll,br,hit,dates}};
  }
  return values;
}
function bootstrap(base:number[],candidate:number[],dates:string[],seed:number) {
  let state=seed>>>0; const rand=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};
  const groups=new Map<string,number[]>();
  dates.forEach((d,i)=>{const a=groups.get(d)??[];a.push(i);groups.set(d,a);});
  const keys=[...groups.keys()],delta=base.map((x,i)=>x-candidate[i]),samples:number[]=[];
  for(let b=0;b<4000;b++){let sum=0,n=0;for(let j=0;j<keys.length;j++){const ix=groups.get(keys[Math.floor(rand()*keys.length)])!;for(const i of ix){sum+=delta[i];n++;}}samples.push(sum/Math.max(1,n));}
  samples.sort((a,b)=>a-b);
  return {mean:delta.reduce((a,b)=>a+b,0)/Math.max(1,delta.length),ci95:[samples[99],samples[3899]],dateBlocks:keys.length,bootstrap:'date-cluster'};
}
async function main() {
  const all:RecordRow[]=[]; const failures:any[]=[];
  for(const league of LEAGUES) {
    try {
      const result=await runHistoricalWalkForwardBacktest(league,120,{persist:false});
      const rows=(result.previewRecords??[]) as unknown as RecordRow[];
      const valid=rows.filter(r=>r.actualResult&&r.strengthSnapshot&&r.baselinePoisson&&Number.isFinite(Date.parse(r.predictedAt)));
      all.push(...valid);
      console.log('[ATTACK_DEFENSE_LEAGUE]',JSON.stringify({league,evaluated:rows.length,valid:valid.length}));
    } catch(error) {
      const message=error instanceof Error?error.message:String(error);
      failures.push({league,error:message});
      console.error('[ATTACK_DEFENSE_LEAGUE_FAILED]',JSON.stringify({league,error:message}));
    }
  }
  const unique=new Map<string,RecordRow>();
  for(const r of all) unique.set(r.leagueSlug+':'+r.eventId,r);
  const rows=[...unique.values()].sort((a,b)=>Date.parse(a.predictedAt)-Date.parse(b.predictedAt)||a.eventId.localeCompare(b.eventId));
  if(rows.length<100) stop('fewer than 100 complete fixtures with pre-kickoff strength snapshots: '+rows.length);
  // Prior 12 is the current production shrinkage default. Reconstructing it must
  // reproduce the saved pre-kickoff baseline before any alternative is compared.
  let maxBaselineReconstructionError=0;
  for(const row of rows) {
    const reconstructed=prediction(row,12), saved=baseline(row);
    const errors=[...reconstructed.p1.map((x,i)=>Math.abs(x-saved.p1[i])),Math.abs(reconstructed.over-saved.over),Math.abs(reconstructed.btts-saved.btts)];
    maxBaselineReconstructionError=Math.max(maxBaselineReconstructionError,...errors);
  }
  if(maxBaselineReconstructionError>1e-7) stop('prior-12 baseline reconstruction mismatch: '+maxBaselineReconstructionError);
  const dates=[...new Set(rows.map(r=>r.matchDate.slice(0,10)))].sort();
  const warmup=Math.max(1,Math.floor(dates.length*.30));
  const testDates=dates.slice(warmup);
  const foldDates=Array.from({length:5},(_,i)=>testDates.slice(Math.floor(i*testDates.length/5),Math.floor((i+1)*testDates.length/5))).filter(x=>x.length);
  const folds:any[]=[]; const pooledBase:Record<string,any[]>={}; const pooledCandidate:Record<string,any[]>={};
  for(const market of ['1X2','OVER25','BTTS']) {pooledBase[market]=[];pooledCandidate[market]=[];}
  const selectedPriors:number[]=[];
  for(let fi=0;fi<foldDates.length;fi++) {
    const ds=new Set(foldDates[fi]);
    const test=rows.filter(r=>ds.has(r.matchDate.slice(0,10)));
    const firstKickoff=Math.min(...test.map(r=>Date.parse(r.predictedAt)+BUFFER_MS));
    const train=rows.filter(r=>!ds.has(r.matchDate.slice(0,10))&&Date.parse(r.predictedAt)+BUFFER_MS+BUFFER_MS<=firstKickoff);
    if(train.length<40||test.length<10) stop('fold '+(fi+1)+' too small: train='+train.length+' test='+test.length);
    let selected=12,best=Infinity;
    for(const prior of PRIORS) {
      const m=score(train,r=>prediction(r,prior));
      const composite=(m['1X2'].brier/3+m.OVER25.brier+m.BTTS.brier)/3;
      if(composite<best){best=composite;selected=prior;}
    }
    selectedPriors.push(selected);
    const base=score(test,baseline),candidate=score(test,r=>prediction(r,selected));
    for(const market of ['1X2','OVER25','BTTS']) {
      pooledBase[market].push(base[market].perMatch);
      pooledCandidate[market].push(candidate[market].perMatch);
    }
    folds.push({fold:fi+1,trainMatches:train.length,testMatches:test.length,trainEnd:train.at(-1)?.matchDate,testStart:[...ds].sort()[0],testEnd:[...ds].sort().at(-1),selectedPriorMatches:selected,selectionMetric:'training-only composite Brier across 1X2/Over2.5/BTTS',baseline:base,candidate});
  }
  const results:any={};
  for(const market of ['1X2','OVER25','BTTS']) {
    const flatten=(key:'ll'|'br'|'hit'|'dates',source:any[])=>source.flatMap(x=>x[key]);
    const baseParts=pooledBase[market],candParts=pooledCandidate[market];
    const bll=flatten('ll',baseParts),cll=flatten('ll',candParts),bbr=flatten('br',baseParts),cbr=flatten('br',candParts),bh=flatten('hit',baseParts),ch=flatten('hit',candParts),datesFlat=flatten('dates',baseParts);
    const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/Math.max(1,x.length);
    results[market]={matches:bll.length,baseline:{accuracy:mean(bh),logLoss:mean(bll),brier:mean(bbr)},dynamicShrinkage:{accuracy:mean(ch),logLoss:mean(cll),brier:mean(cbr)},pairedImprovement:{logLoss:bootstrap(bll,cll,datesFlat,20261223),brier:bootstrap(bbr,cbr,datesFlat,20261224),accuracy:bootstrap(bh,ch,datesFlat,20261225)},foldsBetterLogLoss:folds.filter(f=>f.candidate[market].logLoss<f.baseline[market].logLoss).length,foldsBetterBrier:folds.filter(f=>f.candidate[market].brier<f.baseline[market].brier).length};
  }
  const report={status:'POISSON_ATTACK_DEFENSE_SHRINKAGE_OOF_COMPLETE',source:'ESPN schedules via existing strict historical walk-forward',leagues:LEAGUES,fixtureCount:rows.length,uniqueDateBlocks:dates.length,firstDate:dates[0],lastDate:dates.at(-1),protocol:{sameFixturesForBaselineAndCandidate:true,strictPriorFixtureStrengthSnapshots:true,sixHourCompletionBuffer:true,trainingOnlyPriorSelection:true,fiveChronologicalDateFolds:true,sameDayFixturesBatched:true,oddsUsed:false,productionPoissonModified:false,priorCandidates:PRIORS,selection:'per-fold prior selected on earlier-only training rows using composite Brier; evaluated only on next chronological fold'},selectedPriorsByFold:selectedPriors,results,folds,failures,guardrails:{productionChanged:false,persistedBacktestRecords:false,merged:false,allPredictionsPreKickoff:true}};
  await mkdir('artifacts',{recursive:true});
  await writeFile('artifacts/poisson-attack-defense-shrinkage-oof.json',JSON.stringify(report,null,2)+'\n');
  console.log('[POISSON_ATTACK_DEFENSE_REPORT]',JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
