import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';


const TARGET = 2500;
const PER_LEAGUE_LIMIT = 120;
const OUTPUT_DATA = 'artifacts/historical-2500-walk-forward-dataset.json';
const OUTPUT_REPORT = 'artifacts/historical-2500-walk-forward-report.json';
const FROZEN_COHORT_SOURCE = 'artifacts/frozen-cohort/historical-2500-walk-forward-dataset.json';
const FROZEN_TARGET_IDS_SHA256 = '46580a2b639399b5fcf0eb72339e56a3cfbf199ece81c7e0afde6753118d1589';
const LEAGUES = [
  'eng.1','eng.2','eng.3','eng.4','esp.1','esp.2','ita.1','ita.2',
  'ger.1','ger.2','fra.1','fra.2','ned.1','por.1','tur.1','sco.1',
  'bel.1','aut.1','sui.1','gre.1','usa.1','mex.1','bra.1','arg.1',
  'aus.1','jpn.1','kor.1','den.1','nor.1','swe.1','uefa.champions',
  'uefa.europa','uefa.europa.conf','ksa.1'
];

function abort(message: string): never {
  throw new Error('[HISTORICAL_2500_ABORT] ' + message);
}
function clamp(p: number): number {
  return Math.max(1e-9, Math.min(1 - 1e-9, p));
}
function pmf(lambda: number, goals: number): number {
  if (!Number.isFinite(lambda) || lambda < 0 || !Number.isInteger(goals) || goals < 0) return 0;
  let p = Math.exp(-lambda);
  for (let i = 1; i <= goals; i++) p *= lambda / i;
  return p;
}
function marketMetrics(rows: any[], modelKey: 'baselinePoisson' | 'adjustedPoisson') {
  let correct1x2 = 0, brier1x2 = 0, logLoss1x2 = 0, rps = 0;
  let correctOver25 = 0, brierOver25 = 0, logLossOver25 = 0;
  let correctBtts = 0, brierBtts = 0, logLossBtts = 0;
  let exactTop1 = 0, exactTop5 = 0, reciprocalRank = 0;
  const ranks = [0,0,0,0,0,0];
  const pairs: any[] = [];
  for (const row of rows) {
    const p = row[modelKey];
    const actual = row.actual;
    const raw = [p.awayWinProb, p.drawProb, p.homeWinProb].map((v: number) => Math.max(0, v) / 100);
    const total = raw.reduce((a: number,b: number) => a+b, 0);
    if (!(total > 0) || raw.some((v: number) => !Number.isFinite(v))) abort('invalid 1X2 probabilities in ' + row.fixtureId);
    const probs = raw.map((v: number) => v / total);
    const actualIndex = actual.outcome === '2' ? 0 : actual.outcome === 'X' ? 1 : 2;
    const predIndex = probs.indexOf(Math.max(...probs));
    const hit1 = Number(predIndex === actualIndex);
    const y = [0,0,0]; y[actualIndex] = 1;
    const b1 = probs.reduce((sum: number,v: number,i: number) => sum + (v-y[i])**2, 0);
    const ll1 = -Math.log(clamp(probs[actualIndex]));
    const cdf1 = probs[0], cdf2 = probs[0] + probs[1];
    const yc1 = y[0], yc2 = y[0] + y[1];
    const rp = ((cdf1-yc1)**2 + (cdf2-yc2)**2) / 2;

    const po = clamp(p.over25Prob / 100), yo = Number(actual.totalGoals >= 3);
    const hitO = Number((po >= 0.5) === (yo === 1));
    const bo = (po-yo)**2, llo = -(yo ? Math.log(po) : Math.log(1-po));
    const pb = clamp(p.bttsYesProb / 100), yb = Number(actual.homeGoals > 0 && actual.awayGoals > 0);
    const hitB = Number((pb >= 0.5) === (yb === 1));
    const bb = (pb-yb)**2, llb = -(yb ? Math.log(pb) : Math.log(1-pb));

    const ranked = p.topCorrectScores ?? [];
    const exact = ranked.findIndex((s: any) => s.homeGoals === actual.homeGoals && s.awayGoals === actual.awayGoals);
    const hitTop1 = Number(exact === 0), hitTop5 = Number(exact >= 0);
    const rank = exact >= 0 ? exact + 1 : 6;
    exactTop1 += hitTop1; exactTop5 += hitTop5; reciprocalRank += exact > -1 ? 1/(exact+1) : 0;
    ranks[rank-1]++;

    correct1x2 += hit1; brier1x2 += b1; logLoss1x2 += ll1; rps += rp;
    correctOver25 += hitO; brierOver25 += bo; logLossOver25 += llo;
    correctBtts += hitB; brierBtts += bb; logLossBtts += llb;
    pairs.push({acc1:hit1,accO:hitO,accB:hitB,ll1,b1,rp,llO:llo,bO:bo,llB:llb,bB:bb,top1:hitTop1,top5:hitTop5,mrr:exact > -1 ? 1/(exact+1) : 0});
  }
  const n = rows.length;
  return {
    matches:n,
    oneXtwo:{accuracy:correct1x2/n,brier:brier1x2/n,logLoss:logLoss1x2/n,rps:rps/n},
    over25:{accuracy:correctOver25/n,brier:brierOver25/n,logLoss:logLossOver25/n},
    btts:{accuracy:correctBtts/n,brier:brierBtts/n,logLoss:logLossBtts/n},
    exactScore:{top1Hits:exactTop1,top1Rate:exactTop1/n,top5Hits:exactTop5,top5Rate:exactTop5/n,rankCounts:ranks,meanReciprocalRank:reciprocalRank/n},
    pairs
  };
}
function pairedBootstrap(pairs: any[]) {
  const keys = ['acc1','ll1','b1','rp','accO','llO','bO','accB','llB','bB','top1','top5','mrr'];
  const samples: Record<string,number[]> = Object.fromEntries(keys.map(k => [k,[]]));
  let seed = 20261208;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const n = pairs.length;
  for (let b=0;b<2000;b++) {
    const sums: Record<string,number> = Object.fromEntries(keys.map(k => [k,0]));
    for (let i=0;i<n;i++) {
      const p = pairs[Math.floor(rand()*n)];
      for (const k of keys) sums[k] += p[k];
    }
    for (const k of keys) samples[k].push(sums[k]/n);
  }
  const ci = (key: string) => {
    const xs = samples[key].sort((a,b)=>a-b);
    return [Number(xs[Math.floor(.025*xs.length)].toFixed(6)),Number(xs[Math.floor(.975*xs.length)].toFixed(6))];
  };
  return {
    replicates:2000, unit:'paired fixture resampling', delta:'adjusted minus original',
    accuracy1X2:ci('acc1'), logLoss1X2:ci('ll1'), brier1X2:ci('b1'), rps1X2:ci('rp'),
    accuracyOver25:ci('accO'), logLossOver25:ci('llO'), brierOver25:ci('bO'),
    accuracyBtts:ci('accB'), logLossBtts:ci('llB'), brierBtts:ci('bB'),
    exactTop1:ci('top1'), exactTop5:ci('top5'), exactMeanReciprocalRank:ci('mrr')
  };
}
function chronologicalThreeWaySplit(rows: any[]) {
  const ordered = [...rows].sort((a,b)=>Date.parse(a.matchDate)-Date.parse(b.matchDate)||a.fixtureId.localeCompare(b.fixtureId));
  const groups = new Map<number,any[]>();
  for (const row of ordered) {
    const kickoff = Date.parse(row.matchDate);
    if (!Number.isFinite(kickoff)) abort('invalid kickoff timestamp while splitting: ' + row.fixtureId);
    const group = groups.get(kickoff) ?? [];
    group.push(row); groups.set(kickoff,group);
  }
  const buckets = [...groups.entries()].sort((a,b)=>a[0]-b[0]);
  if (buckets.length < 3) abort('not enough distinct kickoff timestamps for three-way split');
  const chooseBoundary = (start: number, end: number, target: number, used: number) => {
    let cumulative = used, best = -1, bestDistance = Number.POSITIVE_INFINITY;
    for (let i=start;i<end;i++) {
      cumulative += buckets[i][1].length;
      const distance = Math.abs(cumulative-target);
      if (distance < bestDistance) { best=i; bestDistance=distance; }
    }
    if (best < start) abort('unable to create chronological split boundary');
    return best;
  };
  const first = chooseBoundary(0,buckets.length-2,rows.length*0.6,0);
  const tuningCount = buckets.slice(0,first+1).reduce((n,x)=>n+x[1].length,0);
  const second = chooseBoundary(first+1,buckets.length-1,rows.length*0.8,tuningCount);
  const tuning = buckets.slice(0,first+1).flatMap(x=>x[1]);
  const selection = buckets.slice(first+1,second+1).flatMap(x=>x[1]);
  const reservedEvaluation = buckets.slice(second+1).flatMap(x=>x[1]);
  const key = (x:any) => x.fixtureId;
  const allIds = [...tuning,...selection,...reservedEvaluation].map(key);
  if (allIds.length!==rows.length || new Set(allIds).size!==rows.length) abort('three-way split lost or duplicated fixtures');
  const range = (xs:any[]) => ({count:xs.length,from:xs[0]?.matchDate??null,to:xs[xs.length-1]?.matchDate??null,sha256:createHash('sha256').update(JSON.stringify(xs)).digest('hex')});
  const maxTime = (xs:any[]) => Math.max(...xs.map(x=>Date.parse(x.matchDate)));
  const minTime = (xs:any[]) => Math.min(...xs.map(x=>Date.parse(x.matchDate)));
  if (!tuning.length || !selection.length || !reservedEvaluation.length ||
      !(maxTime(tuning)<minTime(selection) && maxTime(selection)<minTime(reservedEvaluation))) {
    abort('chronological split boundary validation failed');
  }
  return {
    tuning,selection,reservedEvaluation,
    manifest:{
      protocol:'chronological-60-20-20-with-identical-kickoff-groups-kept-together',
      tuning:range(tuning),selection:range(selection),reservedEvaluation:range(reservedEvaluation),
      noFixtureOverlap:true,strictChronologicalOrder:true,sameKickoffNeverSplit:true,
      targetProportions:{tuning:0.6,selection:0.2,reservedEvaluation:0.2},
      actualCounts:{tuning:tuning.length,selection:selection.length,reservedEvaluation:reservedEvaluation.length},
      reservedEvaluationPolicy:'Do not inspect challenger metrics or use these labels for tuning or model selection. Evaluate once only after candidate freeze.',
      limitation:'The fixed production/reference Poisson was benchmarked across the full 2500 sample in the preceding audit. This reserved slice is unexposed to challenger candidate scoring, but is not a pristine never-seen historical holdout; prior audit overlap must be checked before claiming fully independent validation.'
    }
  };
}

async function main() {
  await mkdir('artifacts',{recursive:true});
  const pool: any[] = [], leagueRuns: any[] = [];
  for (const slug of LEAGUES) {
    try {
      console.log('[2500_PROGRESS] start ' + slug + ' accumulated=' + pool.length);
      const result = await runHistoricalWalkForwardBacktest(slug,PER_LEAGUE_LIMIT,{persist:false});
      const records = result.previewRecords ?? [];
      let added = 0;
      for (const r of records) {
        if (r.status !== 'completed' || !r.actualResult || !r.baselinePoisson || !r.adjustedPoisson) continue;
        const kickoff = Date.parse(r.matchDate), predictedAt = Date.parse(r.predictedAt);
        if (!Number.isFinite(kickoff) || !Number.isFinite(predictedAt) || predictedAt > kickoff - 6*60*60*1000 + 1000) abort('pre-kickoff timestamp guard failed: ' + r.id);
        const a = r.actualResult;
        const b = r.baselinePoisson, d = r.adjustedPoisson;
        const valid = (p:any) => [p.lambdaHome,p.lambdaAway,p.homeWinProb,p.drawProb,p.awayWinProb,p.over25Prob,p.bttsYesProb].every((v:any)=>Number.isFinite(v)) &&
          p.lambdaHome >= 0 && p.lambdaAway >= 0 && [p.homeWinProb,p.drawProb,p.awayWinProb,p.over25Prob,p.bttsYesProb].every((v:number)=>v>=0&&v<=100);
        if (!valid(b) || !valid(d)) abort('non-finite/out-of-range model output: ' + r.id);
        const row = {
          fixtureId:r.id, eventId:r.eventId, leagueSlug:r.leagueSlug, leagueName:r.leagueNameEn,
          matchDate:r.matchDate, predictedAt:r.predictedAt,
          homeTeamId:r.homeTeamId, homeTeam:r.homeTeamNameEn, awayTeamId:r.awayTeamId, awayTeam:r.awayTeamNameEn,
          actual:{homeGoals:a.homeGoals,awayGoals:a.awayGoals,totalGoals:a.totalGoals,outcome:a.outcome},
          baselinePoisson:{lambdaHome:b.lambdaHome,lambdaAway:b.lambdaAway,homeWinProb:b.homeWinProb,drawProb:b.drawProb,awayWinProb:b.awayWinProb,over25Prob:b.over25Prob,bttsYesProb:b.bttsYesProb,topCorrectScores:b.topCorrectScores},
          adjustedPoisson:{lambdaHome:d.lambdaHome,lambdaAway:d.lambdaAway,homeWinProb:d.homeWinProb,drawProb:d.drawProb,awayWinProb:d.awayWinProb,over25Prob:d.over25Prob,bttsYesProb:d.bttsYesProb,topCorrectScores:d.topCorrectScores}
        };
        pool.push(row); added++;
      }
      leagueRuns.push({league:slug,evaluatedFixtures:result.evaluatedFixtures,validCompletedAdded:added,skippedDuplicates:result.skippedDuplicateCount,error:null});
      console.log('[2500_PROGRESS] done ' + slug + ' added=' + added + ' accumulated=' + pool.length);
    } catch (error) {
      leagueRuns.push({league:slug,evaluatedFixtures:0,validCompletedAdded:0,error:String(error)});
      console.log('[2500_LEAGUE_ERROR] ' + slug + ' ' + String(error));
    }
  }
  const unique = new Map<string,any>();
  for (const row of pool) {
    if (unique.has(row.fixtureId)) abort('duplicate fixture key across collection: ' + row.fixtureId);
    unique.set(row.fixtureId,row);
  }
  const uniquePool = [...unique.values()];
  const byLeague = Object.fromEntries([...new Set(uniquePool.map(x=>x.leagueSlug))].sort().map(l=>[l,uniquePool.filter(x=>x.leagueSlug===l).length]));
  const baseReport: any = {
    status:uniquePool.length>=TARGET?'DATA_COLLECTION_COMPLETE':'INSUFFICIENT_HISTORICAL_DATA',
    targetMatches:TARGET,uniqueValidCompletedMatches:uniquePool.length,
    leagueCount:Object.keys(byLeague).length,leagueCounts:byLeague,leagueRuns,
    source:'ESPN historical team schedules via the application historical walk-forward forecast path',
    method:{
      forecastPath:'runHistoricalWalkForwardBacktest, baselinePoisson and adjustedPoisson outputs',
      strictAsOf:true,priorResultCompletionBufferHours:6,targetFixtureExcludedFromHistoricalContext:true,
      targetScoreReadOnlyAfterForecast:true,forecastTimestampAtOrBeforeKickoffMinus6Hours:true,
      sameFixtureSetForBothModels:true,productionCodeDefaultsUnchanged:true,
      sampling:'exact fixture IDs from the reviewed original 2500-match artifact; no dynamic re-sampling',
      noFabricatedRows:true
    }
  };
  if (uniquePool.length < TARGET) {
    await writeFile(OUTPUT_REPORT,JSON.stringify(baseReport,null,2)+'\n');
    abort('only ' + uniquePool.length + ' valid completed walk-forward fixtures collected; required ' + TARGET + '. No sample-size substitution.');
  }
  const frozenSource = JSON.parse(await readFile(FROZEN_COHORT_SOURCE,'utf8'));
  const frozenRows = frozenSource.matches;
  if (!Array.isArray(frozenRows) || frozenRows.length !== TARGET) abort('reviewed frozen cohort manifest must contain exactly 2500 fixtures');
  const frozenIds = frozenRows.map((row:any)=>row.fixtureId);
  if (frozenIds.some((id:any)=>typeof id!=='string') || new Set(frozenIds).size !== TARGET) abort('frozen cohort manifest contains invalid or duplicate fixture IDs');
  const frozenTargetFixtureIdsSha256 = createHash('sha256').update(JSON.stringify(frozenIds)).digest('hex');
  if (frozenTargetFixtureIdsSha256 !== FROZEN_TARGET_IDS_SHA256) abort('reviewed frozen fixture ID hash mismatch: '+frozenTargetFixtureIdsSha256);
  const currentById = new Map(uniquePool.map(row=>[row.fixtureId,row]));
  const missingFrozenIds = frozenIds.filter((id:string)=>!currentById.has(id));
  if (missingFrozenIds.length) abort('current ESPN pool is missing '+missingFrozenIds.length+' frozen fixtures; refusing to substitute: '+missingFrozenIds.slice(0,10).join(','));
  const frozenById = new Map(frozenRows.map((row:any)=>[row.fixtureId,row]));
  const rows = frozenIds.map((id:string)=>currentById.get(id)).sort((a:any,b:any)=>a.matchDate.localeCompare(b.matchDate)||a.fixtureId.localeCompare(b.fixtureId));
  for (const row of rows) {
    const expected:any = frozenById.get(row.fixtureId);
    if (row.eventId!==expected.eventId || row.leagueSlug!==expected.leagueSlug || row.matchDate!==expected.matchDate || row.homeTeamId!==expected.homeTeamId || row.awayTeamId!==expected.awayTeamId) {
      abort('frozen fixture identity changed: '+row.fixtureId);
    }
  }
  if (rows.length!==TARGET || new Set(rows.map(x=>x.fixtureId)).size!==TARGET) abort('frozen cohort count or uniqueness check failed');
  const selectedCounts = new Map<string,number>();
  for (const row of rows) selectedCounts.set(row.leagueSlug,(selectedCounts.get(row.leagueSlug)??0)+1);
  const sampled = { selected: rows, quotas: [...selectedCounts.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([league,selected])=>({league,available:uniquePool.filter(row=>row.leagueSlug===league).length,selected})) };
  const split: any = chronologicalThreeWaySplit(rows);
  const prior933Raw = JSON.parse(await readFile('artifacts/forecast-audit-v2-exploratory-933.json','utf8'));
  const prior933Rows = Array.isArray(prior933Raw) ? prior933Raw : (prior933Raw.matches ?? []);
  if (!Array.isArray(prior933Rows)) abort('prior 933 audit cohort could not be parsed for overlap audit');
  const prior933Ids = new Set(prior933Rows.map((x:any)=>x.fixtureId).filter((x:any)=>typeof x==='string'));
  const overlapCount = (xs:any[]) => xs.filter(x=>prior933Ids.has(x.fixtureId)).length;
  split.manifest.priorExploratory933Overlap = {
    cohortRows:prior933Rows.length,
    tuning:overlapCount(split.tuning),
    selection:overlapCount(split.selection),
    reservedEvaluation:overlapCount(split.reservedEvaluation),
    note:'Overlap is counted against the known exploratory 933 cohort. A zero count does not prove independence from every earlier audit.'
  };
  const baseline = marketMetrics(rows,'baselinePoisson');
  const adjusted = marketMetrics(rows,'adjustedPoisson');
  const paired = baseline.pairs.map((p:any,i:number)=>{
    const q=adjusted.pairs[i];
    return Object.fromEntries(Object.keys(p).map(k=>[k,q[k]-p[k]]));
  });
  const report = {
    ...baseReport,status:'HISTORICAL_2500_WALK_FORWARD_AUDIT_COMPLETE',
    selectedMatches:rows.length,selectedLeagueQuotas:sampled.quotas,
    dateRange:{from:rows[0].matchDate,to:rows[rows.length-1].matchDate},
    datasetSha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
    frozenTargetFixtureIdsSha256,
    models:{originalProductionPoisson:withoutPairs(baseline),productionPoissonWithHistoricalRedCardContext:withoutPairs(adjusted)},
    pairedBootstrap2000:pairedBootstrap(paired),
    developmentSplit:split.manifest,
    guardrails:{productionChanged:false,merged:false,challengerHoldoutUsed:false,allModelsScoredOnSame2500:true,outerSampleOpenedOnce:true,originalPoissonLambdasUnmodified:true,referencePoissonBenchmarkedAcrossAll2500:true,challengerMetricsOnReservedEvaluation:false}
  };
  await writeFile(OUTPUT_DATA,JSON.stringify({metadata:{target:TARGET,sha256:report.datasetSha256,frozenTargetFixtureIdsSha256},matches:rows},null,2)+'\n');
  await writeFile('artifacts/historical-2500-tuning.json',JSON.stringify({metadata:split.manifest.tuning,role:'TUNING_ONLY',matches:split.tuning},null,2)+'\n');
  await writeFile('artifacts/historical-2500-selection.json',JSON.stringify({metadata:split.manifest.selection,role:'SELECTION_ONLY',matches:split.selection},null,2)+'\n');
  await writeFile('artifacts/historical-2500-reserved-evaluation.json',JSON.stringify({metadata:split.manifest.reservedEvaluation,role:'RESERVED_FOR_ONE_TIME_CHALLENGER_EVALUATION',matches:split.reservedEvaluation},null,2)+'\n');
  await writeFile('artifacts/historical-2500-split-manifest.json',JSON.stringify(split.manifest,null,2)+'\n');
  await writeFile(OUTPUT_REPORT,JSON.stringify(report,null,2)+'\n');
  console.log('[HISTORICAL_2500_REPORT]',JSON.stringify({...report,models:undefined},null,2));
}
function withoutPairs<T extends {pairs:any[]}>(metrics:T) {
  const {pairs,...summary}=metrics;
  return summary;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
