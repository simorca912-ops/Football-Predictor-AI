import { readFile } from 'node:fs/promises';
import { calculateShrunkPoissonPrediction, computeTeamStrengths, type StrengthInput } from '../src/shared/poisson.ts';
import { calculateEngineB } from '../src/shared/engineB/index.ts';

type Actual = {homeGoals:number;awayGoals:number};
type Row = {
  fixtureId:string; kickoff:string; predictionCutoff:string;
  home: {strengthInput:StrengthInput;leagueAvgHomeGoals:number;leagueAvgAwayGoals:number;usedLeagueBaselineFallback:boolean;sampleMatches:number;rank:number|null};
  away: {strengthInput:StrengthInput;leagueAvgHomeGoals:number;leagueAvgAwayGoals:number;usedLeagueBaselineFallback:boolean;sampleMatches:number;rank:number|null};
  leagueSize:number;
  homeSampleMatches:number; awaySampleMatches:number;
  homeRank:number|null; awayRank:number|null;
  actual:Actual;
  // Optional independently recorded Best Bet market keys, if present in the historical source.
  engineABestBetMarketKey?:string|null;
  engineBBestBetMarketKey?:string|null;
};
type Dataset = {matches:Row[];metadata?:Record<string,unknown>};
const arg = (name:string, fallback:string) => process.argv.find(x=>x.startsWith(name+'='))?.slice(name.length+1) ?? fallback;
const limit = Number(arg('--limit','600'));
const file = arg('--input','data/engine-ab-historical-inputs.json');
const SIX_HOURS = 6*60*60*1000;
function historyIsAsOf(row:Row): boolean {
 const cutoff=Date.parse(row.kickoff)-SIX_HOURS;
 if (!Number.isFinite(cutoff)) return false;
 for (const side of [row.home,row.away]) {
  const input=side.strengthInput;
  const groups=[input.last5Matches,input.last10Matches??[],input.venueMatchesLast5,input.venueMatchesLast10??[]];
  for (const matches of groups) for (const match of matches) {
   const matchTime=Date.parse(match.date);
   if (String(match.id)===String(row.fixtureId)||!Number.isFinite(matchTime)||matchTime>cutoff) return false;
  }
 }
 return true;
}
const clamp=(v:number)=>Math.max(1e-6,Math.min(1-1e-6,v));
function probs(p:any){const raw=[p.homeWinProb,p.drawProb,p.awayWinProb].map((v:number)=>v/100);const sum=raw.reduce((a:number,b:number)=>a+b,0);return raw.map((v:number)=>v/sum);}
function outcome(h:number,a:number){return h>a?'1':h<a?'2':'X';}
function topOutcome(p:any){const ps=[p.homeWinProb,p.drawProb,p.awayWinProb];return ['1','X','2'][ps.indexOf(Math.max(...ps))];}
function evaluate(p:any, actual:Actual){
 const ps=probs(p), y=outcome(actual.homeGoals,actual.awayGoals), yi=y==='1'?0:y==='X'?1:2;
 const brier=ps.reduce((s,v,i)=>s+(v-(i===yi?1:0))**2,0);
 return {correct:topOutcome(p)===y,brier,logLoss:-Math.log(clamp(ps[yi])),
   over25Brier:(p.over25Prob/100-(actual.homeGoals+actual.awayGoals>=3?1:0))**2,
   bttsBrier:(p.bttsYesProb/100-(actual.homeGoals>0&&actual.awayGoals>0?1:0))**2,
   top:topOutcome(p),confidence:Math.max(...ps)*100};
}
function summary(rows:any[]){
 const n=rows.length||1, avg=(k:string)=>rows.reduce((s,r)=>s+r[k],0)/n;
 const buckets=[{label:'50-60%',min:50,max:60},{label:'60-70%',min:60,max:70},{label:'70%+',min:70,max:101}].map(b=>{
  const part=rows.filter(r=>r.confidence>=b.min&&r.confidence<b.max);
  return {band:b.label,count:part.length,meanPredictedPct:part.length?Number((part.reduce((s,r)=>s+r.confidence,0)/part.length).toFixed(2)):null,
   observedAccuracyPct:part.length?Number((100*part.filter(r=>r.correct).length/part.length).toFixed(2)):null};
 });
 return {matches:rows.length,accuracyPct:Number((100*avg('correct')).toFixed(2)),
  multiclassBrier:Number(avg('brier').toFixed(6)),multiclassLogLoss:Number(avg('logLoss').toFixed(6)),
  over25Brier:Number(avg('over25Brier').toFixed(6)),bttsBrier:Number(avg('bttsBrier').toFixed(6)),calibration:buckets};
}
const dataset=JSON.parse(await readFile(file,'utf8')) as Dataset;
const eligible=dataset.matches.filter(r=>{
 const k=Date.parse(r.kickoff), c=Date.parse(r.predictionCutoff);
 return Number.isFinite(k)&&Number.isFinite(c)&&c<=k-SIX_HOURS&&historyIsAsOf(r);
}).slice(0,limit);
if(eligible.length!==limit) throw new Error(`Requested ${limit} matches, but only ${eligible.length} valid six-hour as-of rows exist in ${file}. No silent sample reduction.`);
const rows=eligible.map(r=>{
 const hsA=computeTeamStrengths(r.home.strengthInput), asA=computeTeamStrengths(r.away.strengthInput);
 const A=calculateShrunkPoissonPrediction({homeAttackStrength:hsA.rawAttackStrength,homeDefenseStrength:hsA.rawDefenseStrength,
  awayAttackStrength:asA.rawAttackStrength,awayDefenseStrength:asA.rawDefenseStrength,
  homeSampleMatches:r.homeSampleMatches,awaySampleMatches:r.awaySampleMatches,
  homeRank:r.homeRank,awayRank:r.awayRank,leagueSize:r.leagueSize,
  leagueAvgHomeGoals:r.home.leagueAvgHomeGoals,leagueAvgAwayGoals:r.home.leagueAvgAwayGoals,
  usedLeagueBaselineFallback:r.home.usedLeagueBaselineFallback||r.away.usedLeagueBaselineFallback}).poisson;
 const B=calculateEngineB({home:r.home,away:r.away,leagueSize:r.leagueSize}).poisson;
 return {actual:r.actual,A:evaluate(A,r.actual),B:evaluate(B,r.actual),AProb:A,BProb:B,
  aBestBet:r.engineABestBetMarketKey??null,bBestBet:r.engineBBestBetMarketKey??null};
});
const a=summary(rows.map(r=>r.A)), b=summary(rows.map(r=>r.B));
const bestBetComparable=rows.filter(r=>r.aBestBet!==null&&r.bBestBet!==null);
const result={
 metadata:{input:file,requestedMatches:limit,usedMatches:rows.length,asOfGuard:'predictionCutoff <= kickoff - 6 hours',
  noProductionWrites:true,engineA:'src/shared/poisson.ts frozen',engineB:'src/shared/engineB/index.ts',
  note:'This runner compares the 1X2 top outcome. Actual Best Bet comparison is reported only when both model-specific market keys are supplied in the input; no synthetic Best Bet is invented.'},
 engineA:a,engineB:b,
 comparison:{topOutcomeChanged:rows.filter(r=>r.A.top!==r.B.top).length,
  bestBetComparedMatches:bestBetComparable.length,
  bestBetChanged:bestBetComparable.filter(r=>r.aBestBet!==r.bBestBet).length,
  over25AccuracyA:Number((100*rows.filter(r=>(r.AProb.over25Prob>=50)===(r.actual.homeGoals+r.actual.awayGoals>=3)).length/rows.length).toFixed(2)),
  over25AccuracyB:Number((100*rows.filter(r=>(r.BProb.over25Prob>=50)===(r.actual.homeGoals+r.actual.awayGoals>=3)).length/rows.length).toFixed(2)),
  bttsAccuracyA:Number((100*rows.filter(r=>(r.AProb.bttsYesProb>=50)=== (r.actual.homeGoals>0&&r.actual.awayGoals>0)).length/rows.length).toFixed(2)),
  bttsAccuracyB:Number((100*rows.filter(r=>(r.BProb.bttsYesProb>=50)=== (r.actual.homeGoals>0&&r.actual.awayGoals>0)).length/rows.length).toFixed(2))},
};
console.log(JSON.stringify(result,null,2));
