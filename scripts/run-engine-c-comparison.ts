import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import {
  calculateShrunkPoissonPrediction,
  computeTeamStrengths,
  type StrengthInput,
} from '../src/shared/poisson.ts';
import { calculateEngineB } from '../src/shared/engineB/index.ts';
import { analyzeBestBet } from '../src/shared/bestBet.ts';
import type { MatchRecord, TeamDetailedAnalysis } from '../src/shared/types.ts';
import { buildNegativeBinomialTopScores } from '../src/research/engineC/negativeBinomial.ts';

const TARGET = 600;
const MANIFEST_PATH = 'tests/fixtures/engine-b-pr109-fixture-ids.json';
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
  const bestB=analyzeBestBet({leagueNameAr:snapshot.league.nameAr,home:snapshot.home,away:snapshot.away,
    poisson:B,baselinePoisson:B,dataQuality:quality,uncertainKeyPlayerScenarios:[],generatedAt:record.predictedAt}).bestBet;
  return {A,B,bestA,bestB};
}

const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8')) as { count:number; fixtureIds:string[]; source?:string; cutoffHours?:number };
if (manifest.count !== TARGET || !Array.isArray(manifest.fixtureIds) || manifest.fixtureIds.length !== TARGET) {
  throw new Error(`Pinned manifest must declare exactly ${TARGET} IDs; declared count=${manifest.count}, actual list length=${manifest.fixtureIds?.length ?? 'invalid'}.`);
}
const pinnedIds = manifest.fixtureIds.map(String);
const pinnedSet = new Set(pinnedIds);
if (pinnedSet.size !== TARGET) {
  const duplicates = pinnedIds.filter((id, index) => pinnedIds.indexOf(id) !== index);
  throw new Error(`Pinned manifest contains duplicate fixtureIds: ${[...new Set(duplicates)].join(', ')}`);
}
if (manifest.cutoffHours !== 6) throw new Error(`Expected a six-hour cutoff in pinned manifest, got ${manifest.cutoffHours}.`);

const auditCounters={delayed:new Set<string>(),incomplete:new Set<string>(),invalid_date:new Set<string>(),time_buffer:new Set<string>(),insufficient_prior_history:new Set<string>()};
const pool:any[]=[];
const recordsById = new Map<string, any>();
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
      const id = String(record.eventId);
      if (pinnedSet.has(id)) recordsById.set(id, record);
    }
  }catch(error){failures.push({league,error:error instanceof Error?error.message:String(error)});}
  console.log('[ENGINE_B_COLLECT]',JSON.stringify({league,poolCount:pool.length,failed:failures.length}));
}
let missingIds = pinnedIds.filter(id => !recordsById.has(id));
const targetedRecovery:Array<{fixtureId:string;league:string;status:'found'|'not_in_schedule'|'insufficient_history'|'error';error?:string}> = [];
if (missingIds.length) {
  const likelyLeagueForId = (id:string):string[] => {
    if (id.startsWith('401915')) return ['uefa.champions'];
    if (id.startsWith('401880')) return ['eng.2'];
    return [];
  };
  for (const fixtureId of missingIds) {
    const preferred = likelyLeagueForId(fixtureId);
    const searchOrder = [...preferred, ...LEAGUES.filter(slug => !preferred.includes(slug))];
    for (const league of searchOrder) {
      try {
        const targetedAudit={priorBufferMs:SIX_HOURS_MS,homeHistoryLimit:1000,
          excludedByReason:{delayed:new Set<string>(),incomplete:new Set<string>(),invalid_date:new Set<string>(),
            time_buffer:new Set<string>(),insufficient_prior_history:new Set<string>()}};
        const targeted = await runHistoricalWalkForwardBacktest(league,1,{targetEventId:fixtureId,persist:false,audit:targetedAudit});
        const found = (targeted.previewRecords??[]).find((record:any)=>String(record.eventId)===fixtureId);
        if (found) {
          recordsById.set(fixtureId,found);
          targetedRecovery.push({fixtureId,league,status:'found'});
          console.log('[ENGINE_B_TARGET_RECOVERY]',JSON.stringify({fixtureId,league,status:'found'}));
          break;
        }
        const insufficient = targetedAudit.excludedByReason.insufficient_prior_history.has(fixtureId);
        const status = insufficient ? 'insufficient_history' : 'not_in_schedule';
        targetedRecovery.push({fixtureId,league,status});
        if (insufficient) {
          console.log('[ENGINE_B_TARGET_RECOVERY]',JSON.stringify({fixtureId,league,status}));
          break;
        }
      } catch(error) {
        targetedRecovery.push({fixtureId,league,status:'error',error:error instanceof Error?error.message:String(error)});
      }
    }
  }
}
missingIds = pinnedIds.filter(id => !recordsById.has(id));
if (missingIds.length || recordsById.size !== TARGET) {
  throw new Error(`Pinned PR #109 fixture set validation failed: expected ${TARGET}, found ${recordsById.size}, missing ${missingIds.length}. Missing fixtureIds: ${missingIds.join(', ')}. Targeted recovery diagnostics: ${JSON.stringify(targetedRecovery)}. No partial report was written.`);
}
const selected = pinnedIds.map(id => recordsById.get(id));
if (selected.length !== TARGET || new Set(selected.map((r:any) => String(r.eventId))).size !== TARGET) {
  throw new Error('Resolved fixture rows do not match the pinned 600 unique fixtureIds. No report was written.');
}
function probabilities(p:any):[number,number,number] {
  const raw = [p.homeWinProb,p.drawProb,p.awayWinProb].map((v:number)=>v/100);
  const sum = raw.reduce((a:number,b:number)=>a+b,0);
  if (!raw.every(Number.isFinite) || !Number.isFinite(sum) || sum <= 0) throw new Error('Invalid 1X2 probability vector.');
  return raw.map(v=>v/sum) as [number,number,number];
}
function scorelineKey(score:any):string { return String(score.homeGoals) + '-' + String(score.awayGoals); }
function scorelineFrequency(items:any[]) {
  const counts=new Map<string,number>();
  for(const item of items){const key=typeof item==='string'?item:scorelineKey(item);counts.set(key,(counts.get(key)??0)+1);}
  const total=items.length||1;
  return [...counts.entries()].map(([scoreline,count])=>({scoreline,count,frequencyPct:Number((100*count/total).toFixed(2))}))
    .sort((a,b)=>b.count-a.count||a.scoreline.localeCompare(b.scoreline)).slice(0,5);
}
function correctScoreEngineSummary(rows:any[],engine:'A'|'B'|'C') {
  const n=rows.length||1;
  const top1=rows.map(row=>row.correctScores[engine][0]);
  const top5=rows.map(row=>row.correctScores[engine]);
  const actual=rows.map(row=>row.actual.homeGoals+'-'+row.actual.awayGoals);
  const oneOne=top1.filter((score:any)=>score.homeGoals===1&&score.awayGoals===1).length;
  const unique=new Set(top1.map(scorelineKey)).size;
  const top1Hits=rows.filter((row,index)=>top1[index]&&top1[index].homeGoals===row.actual.homeGoals&&top1[index].awayGoals===row.actual.awayGoals).length;
  const top5Hits=rows.filter(row=>row.correctScores[engine].some((score:any)=>score.homeGoals===row.actual.homeGoals&&score.awayGoals===row.actual.awayGoals)).length;
  return {
    matches:rows.length,
    top1:{oneOneCount:oneOne,oneOnePct:Number((100*oneOne/n).toFixed(2)),
      uniqueScorelines:unique,diversityPct:Number((100*unique/n).toFixed(2)),
      hits:top1Hits,accuracyPct:Number((100*top1Hits/n).toFixed(2))},
    top5:{hits:top5Hits,accuracyPct:Number((100*top5Hits/n).toFixed(2))},
    mostFrequentTop1Predictions:scorelineFrequency(top1),
    mostFrequentTop5Candidates:scorelineFrequency(top5.flat()),
    mostFrequentActualResults:scorelineFrequency(actual),
  };
}
function selectionSummary(items:any[]) {
  const hits = items.filter(x=>x.hit).length;
  return {selectedCount:items.length,hits,accuracyPct:items.length?Number((100*hits/items.length).toFixed(2)):null};
}
function eliteSelections(rows:any[], engine:'A'|'B', threshold:number) {
  return rows.flatMap(row => {
    const p = probabilities(row[engine==='A'?'engineA':'engineB']);
    const max = Math.max(...p);
    if (max*100 < threshold) return [];
    const index = p.indexOf(max), actual = outcome(row.actual.homeGoals,row.actual.awayGoals);
    return [{fixtureId:row.fixtureId,market:(['1','X','2'] as const)[index],hit:(['1','X','2'] as const)[index]===actual}];
  });
}
function doubleChanceSelections(rows:any[], engine:'A'|'B', rule:'close5'|'close10'|'draw28'|'draw30'|'combined5_28'|'combined10_30') {
  const selected:any[]=[];
  for (const row of rows) {
    const [home,draw,away] = probabilities(row[engine==='A'?'engineA':'engineB']);
    const allSorted = [home,draw,away].sort((a,b)=>b-a);
    const closeGapPct = Math.abs(Math.max(home,away)-allSorted[1])*100;
    const close5 = closeGapPct <= 5, close10 = closeGapPct <= 10;
    const draw28 = draw*100 >= 28, draw30 = draw*100 >= 30;
    const trigger = rule==='close5'?close5:rule==='close10'?close10:rule==='draw28'?draw28:rule==='draw30'?draw30:rule==='combined5_28'?(close5||draw28):(close10||draw30);
    if (!trigger) continue;
    const oneX = home+draw, xTwo = draw+away;
    const market = oneX >= xTwo ? '1X' : 'X2'; // deterministic tie-break: 1X
    const actual = outcome(row.actual.homeGoals,row.actual.awayGoals);
    selected.push({fixtureId:row.fixtureId,market,combinedProbabilityPct:Number((Math.max(oneX,xTwo)*100).toFixed(2)),
      closeWinGapPct:Number(closeGapPct.toFixed(2)),drawProbabilityPct:Number((draw*100).toFixed(2)),
      hit:market==='1X'?(actual==='1'||actual==='X'):(actual==='X'||actual==='2')});
  }
  return selected;
}
function bestBetDiagnostic(best:any,actual:any){
  const markets=(best.allAnalyzedMarkets??[]).map((market:any)=>({
    marketKey:market.marketKey,marketLabel:market.marketLabel,categoryLabel:market.categoryLabel,
    poissonProbPct:market.poissonProbPct,empiricalProbPct:market.empiricalProbPct,
    modelFormAlignmentPct:market.modelFormAlignmentPct,compositeScore:market.compositeScore,
    keyPlayerSensitivityPct:market.keyPlayerSensitivityPct,
    historicalHitRatePct:market.historicalHitRatePct,historicalSampleSize:market.historicalSampleSize,
    hit:marketHit(market.marketKey,actual),
  })).sort((x:any,y:any)=>y.compositeScore-x.compositeScore);
  const selectedKey=best.hasClearBet?best.selectedMarketKey:null;
  return {
    hasClearBet:best.hasClearBet,haltedByValidation:best.haltedByValidation,
    selectedMarketKey:selectedKey,selectedMarketLabel:best.hasClearBet?best.selectedMarketLabel:null,
    selectedPoissonProbPct:best.hasClearBet?best.poissonProbPct:null,
    selectedEmpiricalProbPct:best.hasClearBet?best.empiricalProbPct:null,
    selectedAlignmentPct:best.hasClearBet?best.modelFormAlignmentPct:null,
    selectedCompositeScore:best.hasClearBet?best.compositeScore:null,
    selectedHit:selectedKey?marketHit(selectedKey,actual):null,
    noBetReasons:best.noBetReasons,
    topCandidates:markets.slice(0,3),allMarketScores:markets,
  };
}
function runLimit(rows:any[]){
  const scored=rows.map(record=>{
    const {A,B,bestA,bestB}=buildAandB(record);
    const a=evaluate(A,record.actualResult),b=evaluate(B,record.actualResult);
    const C=buildNegativeBinomialTopScores(A.lambdaHome,A.lambdaAway);
    return {fixtureId:String(record.eventId),leagueSlug:record.leagueSlug,kickoff:record.matchDate,
      homeTeam:record.historicalSnapshot.home.team.nameEn,awayTeam:record.historicalSnapshot.away.team.nameEn,
      actual:{homeGoals:record.actualResult.homeGoals,awayGoals:record.actualResult.awayGoals,
        totalGoals:record.actualResult.homeGoals+record.actualResult.awayGoals,
        outcome:outcome(record.actualResult.homeGoals,record.actualResult.awayGoals),
        btts:record.actualResult.homeGoals>0&&record.actualResult.awayGoals>0},
      engineA:{homeWinProb:A.homeWinProb,drawProb:A.drawProb,awayWinProb:A.awayWinProb,
        over25Prob:A.over25Prob,bttsYesProb:A.bttsYesProb,lambdaHome:A.lambdaHome,lambdaAway:A.lambdaAway,
        topOutcome:a.top,topProbabilityPct:a.confidence,correct:a.correct,topCorrectScores:A.topCorrectScores},
      engineB:{homeWinProb:B.homeWinProb,drawProb:B.drawProb,awayWinProb:B.awayWinProb,
        over25Prob:B.over25Prob,bttsYesProb:B.bttsYesProb,lambdaHome:B.lambdaHome,lambdaAway:B.lambdaAway,
        topOutcome:b.top,topProbabilityPct:b.confidence,correct:b.correct,topCorrectScores:B.topCorrectScores},
      engineC:{lambdaHome:A.lambdaHome,lambdaAway:A.lambdaAway,dispersionR:6,topCorrectScores:C},
      correctScores:{A:A.topCorrectScores,B:B.topCorrectScores,C},a,b,bestA,bestB};
  });
  const bestA=scored.map(x=>({key:x.bestA.hasClearBet?x.bestA.selectedMarketKey:null,hit:x.bestA.hasClearBet?marketHit(x.bestA.selectedMarketKey,x.actual):null}));
  const bestB=scored.map(x=>({key:x.bestB.hasClearBet?x.bestB.selectedMarketKey:null,hit:x.bestB.hasClearBet?marketHit(x.bestB.selectedMarketKey,x.actual):null}));
  const selection:any = {};
  for (const engine of ['A','B'] as const) {
    const noFilter=scored.map((x:any)=>({hit:x[engine==='A'?'a':'b'].correct}));
    const elite:any={};
    for (const threshold of [60,65,70]) elite[`topOutcomeAtLeast${threshold}Pct`]=selectionSummary(eliteSelections(scored,engine,threshold));
    const safer:any={};
    for (const rule of ['close5','close10','draw28','draw30','combined5_28','combined10_30'] as const) {
      safer[rule]=selectionSummary(doubleChanceSelections(scored,engine,rule));
    }
    selection[engine]={noFilter:selectionSummary(noFilter),eliteFilter:elite,doubleChance:safer};
  }
  const detailedRows=scored.map(({a,b,bestA,bestB,...row})=>({
    ...row,
    bestBetA:bestBetDiagnostic(bestA,row.actual),
    bestBetB:bestBetDiagnostic(bestB,row.actual),
    bestBetChanged:(bestA.hasClearBet?bestA.selectedMarketKey:null)!==(bestB.hasClearBet?bestB.selectedMarketKey:null),
  }));
  const bestBetChangedRows=detailedRows.filter(row=>row.bestBetChanged).map(row=>({
    fixtureId:row.fixtureId,leagueSlug:row.leagueSlug,kickoff:row.kickoff,
    homeTeam:row.homeTeam,awayTeam:row.awayTeam,actual:row.actual,
    engineA:row.bestBetA,engineB:row.bestBetB,
  }));
  const correctScoreComparison={engineA:correctScoreEngineSummary(scored,'A'),engineB:correctScoreEngineSummary(scored,'B'),engineC:correctScoreEngineSummary(scored,'C')};
  return {engineA:metrics(scored.map(x=>x.a)),engineB:metrics(scored.map(x=>x.b)),
    correctScoreComparison,selection,comparison:{topOutcomeChanged:scored.filter(x=>x.a.top!==x.b.top).length,
      bestBetChanged:bestBetChangedRows.length,
      bestBetA:bestBetSummary(bestA),bestBetB:bestBetSummary(bestB),
      bestBetChangedRows},detailedRows};
}
const full600=runLimit(selected);
const first100={fixtureIds:selected.slice(0,100).map((r:any)=>String(r.eventId)),note:'First 100 in pinned PR #109 manifest order; full 600 is the primary result.'};
const output={metadata:{source:'ESPN historical walk-forward',fixtures:TARGET,manifestPath:MANIFEST_PATH,
  manifestSource:manifest.source??null,manifestValidation:'600 unique pinned fixtureIds; every ID resolved exactly once',targetedRecovery,
  cutoffHours:6,sameFixturesForAandBAndC:true,asOfHistoryGuard:true,persist:false,noProductionStoreWrites:true,
  productionWrites:'Disabled: runHistoricalWalkForwardBacktest called with persist:false; no write API is invoked by this runner.',
  engineA:'frozen computeTeamStrengths + calculateShrunkPoissonPrediction + Poisson matrix',
  engineB:'v0.3.0 exact Engine A strengths/lambdas + close-lambda draw rebalance (absolute gap <=0.25) + 2% gentle probability smoothing',
  engineC:'Research-only independent Negative Binomial scoreline distribution; fixed r=6; uses the exact Engine A lambdaHome/lambdaAway; no fitting or post-hoc parameter selection; does not modify A or B.',
  doubleChancePolicy:'For each trigger, select the higher combined-probability side of 1X and X2; exact tie selects 1X. Each fixture counted once per rule.',
  doubleChanceRules:{close5:'(max(home,away) - second-highest of 1X2) <= 5 percentage points',
    close10:'same gap <= 10 percentage points',draw28:'draw probability >= 28%',draw30:'draw probability >= 30%',
    combined5_28:'close5 OR draw28',combined10_30:'close10 OR draw30'},
  eliteFilterRules:'Top 1X2 outcome probability >= 60%, >= 65%, >= 70%'},
  first100,full600:full600,exclusions:Object.fromEntries(Object.entries(auditCounters).map(([key,value])=>[key,value.size])),
  leagueFailures:failures};
await mkdir('artifacts',{recursive:true});
await writeFile('artifacts/engine-c-comparison.json',JSON.stringify(output,null,2));
console.log('[ENGINE_C_COMPARISON_RESULT]',JSON.stringify(output,null,2));
