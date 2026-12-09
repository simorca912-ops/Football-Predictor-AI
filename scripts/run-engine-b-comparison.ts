import { mkdir, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import {
  calculateShrunkPoissonPrediction,
  computeTeamStrengths,
  type StrengthInput,
} from '../src/shared/poisson.ts';
import { calculateEngineB } from '../src/shared/engineB/index.ts';
import { analyzeBestBet } from '../src/shared/bestBet.ts';
import type { MatchRecord, TeamDetailedAnalysis } from '../src/shared/types.ts';

const TARGET = 600;
const PER_LEAGUE_LIMIT = 20;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const LEAGUES = [
  'eng.1','eng.2','eng.3','eng.4','esp.1','esp.2','ita.1','ita.2','ger.1','ger.2',
  'fra.1','fra.2','ned.1','por.1','tur.1','sco.1','bel.1','aut.1','sui.1','gre.1',
  'usa.1','mex.1','bra.1','arg.1','aus.1','jpn.1','kor.1','den.1','nor.1','swe.1',
  'uefa.champions','uefa.europa','uefa.europa.conf','ksa.1',
] as const;

type Eval = {
  correct:boolean; brier:number; logLoss:number; over25Brier:number; over25LogLoss:number;
  bttsBrier:number; bttsLogLoss:number; over25Hit:boolean; bttsHit:boolean;
  top:'1'|'X'|'2'; confidence:number;
};
function outcome(h:number,a:number):'1'|'X'|'2'{return h>a?'1':h<a?'2':'X';}
function clamp(p:number):number{return Math.max(1e-9,Math.min(1-1e-9,p));}
function evaluate(p:any,actual:any):Eval{
  const raw=[p.homeWinProb,p.drawProb,p.awayWinProb].map((v:number)=>v/100);
  const sum=raw.reduce((a:number,b:number)=>a+b,0);
  const probs=raw.map((v:number)=>v/sum);
  const actualOutcome=outcome(actual.homeGoals,actual.awayGoals);
  const index=actualOutcome==='1'?0:actualOutcome==='X'?1:2;
  const topIndex=probs.indexOf(Math.max(...probs));
  const top=(['1','X','2'] as const)[topIndex];
  const over=actual.homeGoals+actual.awayGoals>=3?1:0;
  const btts=actual.homeGoals>0&&actual.awayGoals>0?1:0;
  const po=clamp(p.over25Prob/100), pb=clamp(p.bttsYesProb/100);
  return {
    correct:top===actualOutcome,
    brier:probs.reduce((s:number,v:number,i:number)=>s+(v-(i===index?1:0))**2,0),
    logLoss:-Math.log(clamp(probs[index])),
    over25Brier:(po-over)**2,
    over25LogLoss:-(over?Math.log(po):Math.log(1-po)),
    bttsBrier:(pb-btts)**2,
    bttsLogLoss:-(btts?Math.log(pb):Math.log(1-pb)),
    over25Hit:(p.over25Prob>=50)===(over===1),
    bttsHit:(p.bttsYesProb>=50)===(btts===1),
    top,confidence:Math.max(...probs)*100,
  };
}
function calibration(rows:Eval[]){
  return [{label:'50-60%',min:50,max:60},{label:'60-70%',min:60,max:70},{label:'70%+',min:70,max:101}].map(b=>{
    const part=rows.filter(r=>r.confidence>=b.min&&r.confidence<b.max);
    return {band:b.label,count:part.length,
      meanPredictedPct:part.length?Number((part.reduce((s,r)=>s+r.confidence,0)/part.length).toFixed(2)):null,
      observedAccuracyPct:part.length?Number((100*part.filter(r=>r.correct).length/part.length).toFixed(2)):null};
  });
}
function metrics(rows:Eval[]){
  const n=rows.length||1,mean=(key:keyof Eval)=>rows.reduce((s,r)=>s+Number(r[key]),0)/n;
  return {matches:rows.length,accuracyPct:Number((100*mean('correct')).toFixed(2)),
    multiclassBrier:Number(mean('brier').toFixed(6)),multiclassLogLoss:Number(mean('logLoss').toFixed(6)),
    over25:{accuracyPct:Number((100*mean('over25Hit')).toFixed(2)),brier:Number(mean('over25Brier').toFixed(6)),logLoss:Number(mean('over25LogLoss').toFixed(6))},
    btts:{accuracyPct:Number((100*mean('bttsHit')).toFixed(2)),brier:Number(mean('bttsBrier').toFixed(6)),logLoss:Number(mean('bttsLogLoss').toFixed(6))},
    calibration:calibration(rows)};
}
function selectStratified(rows:any[],target:number){
  const byLeague=new Map<string,any[]>();
  for(const row of rows){const list=byLeague.get(row.leagueSlug)??[];list.push(row);byLeague.set(row.leagueSlug,list);}
  const groups=[...byLeague.entries()].map(([league,items])=>({league,items:items.slice().sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.eventId.localeCompare(b.eventId)),
    quota:Math.floor(target*items.length/rows.length),remainder:(target*items.length)%rows.length}));
  let assigned=groups.reduce((s,g)=>s+g.quota,0);
  groups.sort((a,b)=>b.remainder-a.remainder||a.league.localeCompare(b.league));
  for(let i=0;assigned<target;i=(i+1)%groups.length,assigned++)groups[i].quota++;
  const selected:any[]=[];
  for(const group of groups){const n=group.items.length;for(let i=0;i<group.quota;i++){
    const index=Math.min(n-1,Math.floor((i+0.5)*n/group.quota));selected.push(group.items[index]);}}
  return selected.sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.eventId.localeCompare(b.eventId));
}
function strengthInput(team:TeamDetailedAnalysis,venue:'home'|'away',leagueHome:number,leagueAway:number):StrengthInput{
  const last5=team.last5Matches;
  return {last5Matches:last5,venueMatchesLast5:last5.filter(m=>venue==='home'?m.isHome:!m.isHome),
    seasonVenueSplit:venue==='home'?team.seasonHome:team.seasonAway,
    seasonOverallSplit:team.seasonOverall,
    leagueAvgScoredForVenue:venue==='home'?leagueHome:leagueAway,
    leagueAvgConcededForVenue:venue==='home'?leagueAway:leagueHome,
    congestionPenaltyFactor:1,venue};
}
function marketHit(key:string|null,actual:any):boolean|null{
  const h=actual.homeGoals,a=actual.awayGoals,t=h+a;
  switch(key){
    case 'home_win':return h>a; case 'away_win':return a>h;
    case 'over_15':return t>=2;case 'under_15':return t<=1;
    case 'over_25':return t>=3;case 'under_25':return t<=2;
    case 'over_35':return t>=4;case 'under_35':return t<=3;
    case 'home_score_1plus':return h>=1;case 'away_score_1plus':return a>=1;
    case 'btts_yes':return h>=1&&a>=1;case 'btts_no':return h===0||a===0;
    case 'home_over_15':return h>=2;case 'home_under_15':return h<=1;
    case 'away_over_15':return a>=2;case 'away_under_15':return a<=1;
    case 'fh_over_05':return actual.homeFirstHalfGoals==null||actual.awayFirstHalfGoals==null?null:actual.homeFirstHalfGoals+actual.awayFirstHalfGoals>=1;
    case 'fh_over_15':return actual.homeFirstHalfGoals==null||actual.awayFirstHalfGoals==null?null:actual.homeFirstHalfGoals+actual.awayFirstHalfGoals>=2;
    case 'fh_under_15':return actual.homeFirstHalfGoals==null||actual.awayFirstHalfGoals==null?null:actual.homeFirstHalfGoals+actual.awayFirstHalfGoals<=1;
    case 'fh_home_score_1plus':return actual.homeFirstHalfGoals==null?null:actual.homeFirstHalfGoals>=1;
    case 'fh_away_score_1plus':return actual.awayFirstHalfGoals==null?null:actual.awayFirstHalfGoals>=1;
    case 'fh_home_more_goals':return actual.homeFirstHalfGoals==null||actual.awayFirstHalfGoals==null?null:actual.homeFirstHalfGoals>actual.awayFirstHalfGoals;
    case 'fh_away_more_goals':return actual.homeFirstHalfGoals==null||actual.awayFirstHalfGoals==null?null:actual.awayFirstHalfGoals>actual.homeFirstHalfGoals;
    default:return null;
  }
}
function bestBetSummary(items:any[]){
  const selected=items.filter(x=>x.key!==null);
  const evaluated=selected.filter(x=>x.hit!==null);
  return {selectedCount:selected.length,evaluatedCount:evaluated.length,hits:evaluated.filter(x=>x.hit).length,
    accuracyPct:evaluated.length?Number((100*evaluated.filter(x=>x.hit).length/evaluated.length).toFixed(2)):null};
}
function buildAandB(record:any){
  const snapshot=record.historicalSnapshot;
  const meta=record.strengthSnapshot;
  if(!snapshot||!meta)throw new Error('Historical pre-match snapshot is missing.');
  const homeInput=strengthInput(snapshot.home,'home',meta.leagueAvgHomeGoals,meta.leagueAvgAwayGoals);
  const awayInput=strengthInput(snapshot.away,'away',meta.leagueAvgHomeGoals,meta.leagueAvgAwayGoals);
  const homeA=computeTeamStrengths(homeInput),awayA=computeTeamStrengths(awayInput);
  const shared={homeSampleMatches:meta.homeSampleMatches,awaySampleMatches:meta.awaySampleMatches,
    homeRank:meta.homeRank,awayRank:meta.awayRank,leagueSize:meta.leagueSize,
    leagueAvgHomeGoals:meta.leagueAvgHomeGoals,leagueAvgAwayGoals:meta.leagueAvgAwayGoals,
    usedLeagueBaselineFallback:meta.usedLeagueBaselineFallback};
  const A=calculateShrunkPoissonPrediction({...shared,homeAttackStrength:homeA.rawAttackStrength,
    homeDefenseStrength:homeA.rawDefenseStrength,awayAttackStrength:awayA.rawAttackStrength,
    awayDefenseStrength:awayA.rawDefenseStrength}).poisson;
  const side=(strengthInput:StrengthInput,sampleMatches:number,rank:number|null)=>({
    strengthInput,leagueAvgHomeGoals:meta.leagueAvgHomeGoals,leagueAvgAwayGoals:meta.leagueAvgAwayGoals,
    usedLeagueBaselineFallback:meta.usedLeagueBaselineFallback,sampleMatches,rank});
  const B=calculateEngineB({home:side(homeInput,meta.homeSampleMatches,meta.homeRank),
    away:side(awayInput,meta.awaySampleMatches,meta.awayRank),leagueSize:meta.leagueSize}).poisson;
  const quality={score:snapshot.dataQualityScore,reliabilityLabel:(snapshot.dataQualityScore>=55?'موثوقية متوسطة':'موثوقية محدودة') as 'موثوقية متوسطة'|'موثوقية محدودة',checks:[]};
  const bestA=analyzeBestBet({leagueNameAr:snapshot.league.nameAr,home:snapshot.home,away:snapshot.away,
    poisson:A,baselinePoisson:A,dataQuality:quality,uncertainKeyPlayerScenarios:[],generatedAt:record.predictedAt}).bestBet;
  const homeB={...snapshot.home,last5Matches:(awaitRobust(snapshot.home.last5Matches))};
  const awayB={...snapshot.away,last5Matches:(awaitRobust(snapshot.away.last5Matches))};
  const bestB=analyzeBestBet({leagueNameAr:snapshot.league.nameAr,home:homeB,away:awayB,
    poisson:B,baselinePoisson:B,dataQuality:quality,uncertainKeyPlayerScenarios:[],generatedAt:record.predictedAt}).bestBet;
  return {A,B,bestA,bestB};
}
function awaitRobust(matches:MatchRecord[]):MatchRecord[]{return robustify(matches);}
function robustify(matches:MatchRecord[]):MatchRecord[]{
  // Reuse B's exported robust transformation without touching the snapshot.
  return robustifyRecentMatches(matches);
}
import { robustifyRecentMatches } from '../src/shared/engineB/index.ts';

const auditCounters={delayed:new Set<string>(),incomplete:new Set<string>(),invalid_date:new Set<string>(),time_buffer:new Set<string>(),insufficient_prior_history:new Set<string>()};
const pool:any[]=[];
const failures:Array<{league:string;error:string}>=[];
for(const league of LEAGUES){
  try{
    const result=await runHistoricalWalkForwardBacktest(league,PER_LEAGUE_LIMIT,{persist:false,
      audit:{priorBufferMs:SIX_HOURS_MS,homeHistoryLimit:1000,excludedByReason:auditCounters}});
    for(const record of result.previewRecords??[]){
      if(record.status!=='completed'||!record.actualResult||!record.historicalSnapshot||!record.strengthSnapshot)continue;
      const kickoff=Date.parse(record.matchDate),cutoff=Date.parse(record.predictedAt);
      if(!Number.isFinite(kickoff)||!Number.isFinite(cutoff)||cutoff>kickoff-SIX_HOURS_MS)continue;
      const histories=[...record.historicalSnapshot.home.last5Matches,...record.historicalSnapshot.away.last5Matches];
      if(histories.some((m:MatchRecord)=>String(m.id)===String(record.eventId)||!Number.isFinite(Date.parse(m.date))||Date.parse(m.date)>kickoff-SIX_HOURS_MS))continue;
      pool.push(record);
    }
  }catch(error){failures.push({league,error:error instanceof Error?error.message:String(error)});}
  console.log('[ENGINE_B_COLLECT]',JSON.stringify({league,poolCount:pool.length,failed:failures.length}));
}
if(pool.length<TARGET)throw new Error(`Need exactly ${TARGET} eligible fixtures; collected ${pool.length}. No reduced-sample result will be published.`);
const selected=selectStratified(pool,TARGET);
function runLimit(rows:any[]){
  const scored=rows.map(record=>{
    const {A,B,bestA,bestB}=buildAandB(record);
    const a=evaluate(A,record.actualResult),b=evaluate(B,record.actualResult);
    return {a,b,A,B,bestA,bestB,actual:record.actualResult};
  });
  const bestA=scored.map(x=>({key:x.bestA.hasClearBet?x.bestA.selectedMarketKey:null,hit:x.bestA.hasClearBet?marketHit(x.bestA.selectedMarketKey,x.actual):null}));
  const bestB=scored.map(x=>({key:x.bestB.hasClearBet?x.bestB.selectedMarketKey:null,hit:x.bestB.hasClearBet?marketHit(x.bestB.selectedMarketKey,x.actual):null}));
  return {engineA:metrics(scored.map(x=>x.a)),engineB:metrics(scored.map(x=>x.b)),
    comparison:{topOutcomeChanged:scored.filter(x=>x.a.top!==x.b.top).length,
      bestBetChanged:scored.filter(x=>(x.bestA.hasClearBet?x.bestA.selectedMarketKey:null)!==(x.bestB.hasClearBet?x.bestB.selectedMarketKey:null)).length,
      bestBetA:bestBetSummary(bestA),bestBetB:bestBetSummary(bestB)}};
}
const first100=runLimit(selected.slice(0,100));
const full600=runLimit(selected);
const output={metadata:{source:'ESPN historical walk-forward',fixtures:TARGET,cutoffHours:6,
  sameFixturesForAandB:true,asOfHistoryGuard:true,persist:false,noProductionStoreWrites:true,
  engineA:'frozen computeTeamStrengths + calculateShrunkPoissonPrediction + Poisson matrix',
  engineB:'v0.2.0 capped GD + robust preprocessing + net strength lambda tilt + anti-overconfidence temperature + close-lambda draw awareness'},
  first100:first100,full600:full600,
  exclusions:Object.fromEntries(Object.entries(auditCounters).map(([key,value])=>[key,value.size])),
  leagueFailures:failures};
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/engine-b-comparison.json',JSON.stringify(output,null,2));
console.log('[ENGINE_B_COMPARISON_RESULT]',JSON.stringify(output,null,2));
