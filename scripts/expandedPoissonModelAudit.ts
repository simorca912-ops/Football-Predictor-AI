import { mkdir, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import type { BacktestPredictionRecord, BacktestActualResult } from '../src/shared/types.ts';
import {
  calculateShrunkPoissonPrediction,
  poissonPmf,
  poissonTailSafeMaxGoals,
} from '../src/shared/poisson.ts';
import { dixonColesTau, estimateDixonColesRho, type DixonColesTrainingSample } from '../src/shared/dixonColes.ts';

type SavedResponse = { status: number; statusText: string; headers: [string, string][]; bodyBase64: string };
const snapshot = new Map<string, SavedResponse>();
const attemptedEspnUrls = new Set<string>();
const nativeFetch = globalThis.fetch.bind(globalThis);
let replayOnly = false;

function toResponse(saved: SavedResponse): Response {
  return new Response(Buffer.from(saved.bodyBase64, 'base64'), {
    status: saved.status, statusText: saved.statusText, headers: saved.headers,
  });
}

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (!url.includes('site.api.espn.com/apis/site/v2/sports/soccer/')) return nativeFetch(input, init);
  attemptedEspnUrls.add(url);
  const existing = snapshot.get(url);
  if (existing) return toResponse(existing);
  if (replayOnly) throw new Error('Frozen ESPN snapshot is missing URL: ' + url);
  const response = await nativeFetch(input, init);
  const saved: SavedResponse = {
    status: response.status,
    statusText: response.statusText,
    headers: Array.from(response.headers.entries()),
    bodyBase64: Buffer.from(await response.clone().arrayBuffer()).toString('base64'),
  };
  if (response.ok || (response.status !== 429 && response.status < 500)) snapshot.set(url, saved);
  return toResponse(saved);
};

const { runHistoricalWalkForwardBacktest, invalidateFootballDataCache } =
  await import('../server/footballData.ts');

// Broad coverage: major leagues, second tiers, continental competitions and additional regions.
// Each competition contributes up to 120 of its most recent eligible fixtures.
const leagues = [
  'eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1', 'uefa.champions',
  'ksa.1', 'ned.1', 'por.1', 'tur.1', 'eng.2', 'esp.2',
  'ger.2', 'ita.2', 'fra.2', 'sco.1', 'sco.2', 'bra.1',
  'arg.1', 'usa.1', 'mex.1', 'uefa.europa', 'caf.champions', 'afc.champions',
] as const;


const failures: Array<{ league: string; phase: string; error: string }> = [];
const captureCounts: Record<string, number> = {};
for (const league of leagues) {
  invalidateFootballDataCache();
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120, { persist: false });
    captureCounts[league] = result.evaluatedFixtures;
    console.log('[ABCD_CAPTURE]', JSON.stringify({ league, evaluated: result.evaluatedFixtures }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push({ league, phase: 'capture', error: message });
    console.error('[ABCD_CAPTURE_FAILED]', JSON.stringify({ league, error: message }));
  }
}

// Freeze exactly the ESPN URLs requested by the first walk-forward pass.
// Every summary actually used for target/prior-match construction is already in this set.
const summaryRequests = new Set(
  [...attemptedEspnUrls].filter(url => url.includes('/summary?event='))
);
const summaryFetchFailures = [...summaryRequests].filter(url => !snapshot.has(url)).length;
replayOnly = true;
const frozenAt = new Date().toISOString();
console.log('[ABCD_SNAPSHOT_FROZEN]', JSON.stringify({
  frozenAt, responseCount: snapshot.size, summaryRequestCount: summaryRequests.size,
  summaryFetchFailures,
}));

const records: BacktestPredictionRecord[] = [];
for (const league of leagues) {
  invalidateFootballDataCache();
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120, { persist: false });
    for (const record of result.previewRecords ?? []) {
      if (record.status === 'completed' && record.actualResult && record.strengthSnapshot) records.push(record);
    }
    console.log('[ABCD_REPLAY]', JSON.stringify({ league, completed: result.previewRecords?.filter(r => r.status === 'completed' && r.actualResult && r.strengthSnapshot).length ?? 0 }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push({ league, phase: 'replay', error: message });
    console.error('[ABCD_REPLAY_FAILED]', JSON.stringify({ league, error: message }));
  }
}

const byId = new Map<string, BacktestPredictionRecord>();
for (const record of records) byId.set(record.leagueSlug + ':' + record.eventId, record);
const chronological = [...byId.values()].sort((a, b) =>
  new Date(a.matchDate).getTime() - new Date(b.matchDate).getTime()
);
// Split each competition independently in chronological order: 60% train, 20% validation, 20% untouched final test.
const partitionsByLeague = new Map<string, { training: BacktestPredictionRecord[]; validation: BacktestPredictionRecord[]; finalTest: BacktestPredictionRecord[] }>();
for (const league of [...new Set(chronological.map(record => record.leagueSlug))]) {
  const rows = chronological.filter(record => record.leagueSlug === league);
  const trainEnd = Math.floor(rows.length * 0.6);
  const validationEnd = Math.floor(rows.length * 0.8);
  partitionsByLeague.set(league, {
    training: rows.slice(0, trainEnd),
    validation: rows.slice(trainEnd, validationEnd),
    finalTest: rows.slice(validationEnd),
  });
}
const training = [...partitionsByLeague.values()].flatMap(part => part.training);
const validation = [...partitionsByLeague.values()].flatMap(part => part.validation);
const finalTest = [...partitionsByLeague.values()].flatMap(part => part.finalTest);

type Cell = { home: number; away: number; p: number };
type Distribution = { cells: Cell[]; lambdaHome: number; lambdaAway: number };

function buildDistribution(lambdaHome: number, lambdaAway: number, rho = 0): Distribution {
  const maxHome = Math.max(14, poissonTailSafeMaxGoals(lambdaHome));
  const maxAway = Math.max(14, poissonTailSafeMaxGoals(lambdaAway));
  const cells: Cell[] = [];
  let total = 0;
  for (let h = 0; h <= maxHome; h += 1) {
    const ph = poissonPmf(h, lambdaHome);
    for (let a = 0; a <= maxAway; a += 1) {
      const tau = rho === 0 ? 1 : dixonColesTau(h, a, lambdaHome, lambdaAway, rho);
      const p = ph * poissonPmf(a, lambdaAway) * tau;
      if (!Number.isFinite(p) || p < 0) throw new Error('Invalid score probability encountered.');
      cells.push({ home: h, away: a, p });
      total += p;
    }
  }
  if (!(total > 0) || !Number.isFinite(total)) throw new Error('Invalid score probability mass.');
  return {
    cells: cells.map(cell => ({ ...cell, p: cell.p / total })),
    lambdaHome,
    lambdaAway,
  };
}

function ensemble(parts: Distribution[]): Distribution {
  const map = new Map<string, number>();
  for (const part of parts) {
    for (const cell of part.cells) {
      const key = cell.home + ':' + cell.away;
      map.set(key, (map.get(key) ?? 0) + cell.p / parts.length);
    }
  }
  const cells = [...map.entries()].map(([key, p]) => {
    const [home, away] = key.split(':').map(Number);
    return { home, away, p };
  });
  const mass = cells.reduce((sum, cell) => sum + cell.p, 0);
  const norm = cells.map(cell => ({ ...cell, p: cell.p / mass }));
  const lambdaHome = norm.reduce((sum, cell) => sum + cell.home * cell.p, 0);
  const lambdaAway = norm.reduce((sum, cell) => sum + cell.away * cell.p, 0);
  return { cells: norm, lambdaHome, lambdaAway };
}

function market(distribution: Distribution) {
  let home = 0, draw = 0, away = 0, over25 = 0, btts = 0;
  for (const cell of distribution.cells) {
    if (cell.home > cell.away) home += cell.p;
    else if (cell.home === cell.away) draw += cell.p;
    else away += cell.p;
    if (cell.home + cell.away >= 3) over25 += cell.p;
    if (cell.home > 0 && cell.away > 0) btts += cell.p;
  }
  return { home, draw, away, over25, btts };
}

function evaluate(distribution: Distribution, actual: BacktestActualResult) {
  const m = market(distribution);
  // Same tie-breaking convention as the app's evaluateSingleModel: home wins ties.
  const predicted = m.home >= m.draw && m.home >= m.away ? '1' :
    m.draw >= m.away ? 'X' : '2';
  const actualP = actual.outcome === '1' ? m.home : actual.outcome === 'X' ? m.draw : m.away;
  const actualScore = actual.homeGoals + ':' + actual.awayGoals;
  const ranked = [...distribution.cells].sort((a, b) => b.p - a.p);
  const top = ranked.slice(0, 5);
  const exactHit = (n: number) => top.slice(0, n).some(cell =>
    cell.home === actual.homeGoals && cell.away === actual.awayGoals
  );
  const yHome = actual.outcome === '1' ? 1 : 0;
  const yDraw = actual.outcome === 'X' ? 1 : 0;
  const yAway = actual.outcome === '2' ? 1 : 0;
  const yOver = actual.totalGoals >= 3 ? 1 : 0;
  const yBtts = actual.btts ? 1 : 0;
  return {
    hit1X2: predicted === actual.outcome,
    hitOver25: (m.over25 >= 0.5) === Boolean(yOver),
    hitBtts: (m.btts >= 0.5) === Boolean(yBtts),
    exactTop1: exactHit(1),
    exactTop3: exactHit(3),
    exactTop5: exactHit(5),
    brier1X2: (m.home - yHome) ** 2 + (m.draw - yDraw) ** 2 + (m.away - yAway) ** 2,
    logLoss1X2: -Math.log(Math.max(1e-12, actualP)),
    brierOver25: (m.over25 - yOver) ** 2,
    brierBtts: (m.btts - yBtts) ** 2,
    lambdaHomeError: Math.abs(distribution.lambdaHome - actual.homeGoals),
    lambdaAwayError: Math.abs(distribution.lambdaAway - actual.awayGoals),
    predictedScore: top[0] ? top[0].home + ':' + top[0].away : null,
    actualScore,
  };
}

const priors = [0, 4, 8, 12, 16, 24];
function candidateC(record: BacktestPredictionRecord, priorMatches: number): Distribution {
  const s = record.strengthSnapshot!;
  const base = record.baselinePoisson;
  const final = record.adjustedPoisson;
  const adjustedHomeRatio = base.lambdaHome > 0 ? final.lambdaHome / base.lambdaHome : 1;
  const adjustedAwayRatio = base.lambdaAway > 0 ? final.lambdaAway / base.lambdaAway : 1;
  const result = calculateShrunkPoissonPrediction({
    homeAttackStrength: s.homeAttackStrength,
    homeDefenseStrength: s.homeDefenseStrength,
    awayAttackStrength: s.awayAttackStrength,
    awayDefenseStrength: s.awayDefenseStrength,
    homeSampleMatches: s.homeSampleMatches,
    awaySampleMatches: s.awaySampleMatches,
    homeRank: s.homeRank,
    awayRank: s.awayRank,
    leagueSize: s.leagueSize,
    leagueAvgHomeGoals: s.leagueAvgHomeGoals,
    leagueAvgAwayGoals: s.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: s.usedLeagueBaselineFallback,
    priorMatches,
  }).poisson;
  const lh = Math.max(0.25, Math.min(4.2, Number((result.lambdaHome * adjustedHomeRatio).toFixed(2))));
  const la = Math.max(0.25, Math.min(4.2, Number((result.lambdaAway * adjustedAwayRatio).toFixed(2))));
  return buildDistribution(lh, la);
}

function compositeBrier(distribution: Distribution, record: BacktestPredictionRecord): number {
  const e = evaluate(distribution, record.actualResult!);
  return (e.brier1X2 + e.brierOver25 + e.brierBtts) / 3;
}

// Select C's shrinkage prior separately inside each competition using only that competition's training block.
const priorScoresByLeague: Record<string, Array<{ priorMatches: number; trainingCompositeBrier: number | null }>> = {};
const selectedPriorByLeague = new Map<string, number>();
for (const [league, partition] of partitionsByLeague) {
  const scores = priors.map(priorMatches => {
    const values = partition.training.map(record => compositeBrier(candidateC(record, priorMatches), record));
    return { priorMatches, trainingCompositeBrier: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null };
  }).filter(item => item.trainingCompositeBrier !== null);
  scores.sort((a, b) => (a.trainingCompositeBrier ?? Infinity) - (b.trainingCompositeBrier ?? Infinity));
  priorScoresByLeague[league] = scores;
  selectedPriorByLeague.set(league, scores[0]?.priorMatches ?? 12);
}

const orderedByLeague = new Map<string, BacktestPredictionRecord[]>();
for (const record of chronological) {
  const list = orderedByLeague.get(record.leagueSlug) ?? [];
  list.push(record);
  orderedByLeague.set(record.leagueSlug, list);
}

const rhoByRecord = new Map<string, { rho: number | null; sampleSize: number; lowScoreSampleSize: number }>();
const predictionByRecord = new Map<string, Record<string, Distribution>>();
let dixonColesApplied = 0;
for (const record of chronological) {
  const kickoff = new Date(record.matchDate).getTime();
  const priorRecords = (orderedByLeague.get(record.leagueSlug) ?? []).filter(candidate =>
    candidate.eventId !== record.eventId &&
    new Date(candidate.matchDate).getTime() + 6 * 60 * 60 * 1000 < kickoff
  );
  const a = buildDistribution(record.adjustedPoisson.lambdaHome, record.adjustedPoisson.lambdaAway);
  const trainingSamples: DixonColesTrainingSample[] = priorRecords
    .filter(candidate => candidate.actualResult && candidate.baselinePoisson)
    .map(candidate => ({
      lambdaHome: candidate.adjustedPoisson.lambdaHome,
      lambdaAway: candidate.adjustedPoisson.lambdaAway,
      homeGoals: candidate.actualResult!.homeGoals,
      awayGoals: candidate.actualResult!.awayGoals,
    }));
  const rhoEstimate = estimateDixonColesRho(
    trainingSamples, a.lambdaHome, a.lambdaAway
  );
  const rho = rhoEstimate?.rho ?? 0;
  if (rhoEstimate) dixonColesApplied += 1;
  rhoByRecord.set(record.id, {
    rho: rhoEstimate?.rho ?? null,
    sampleSize: rhoEstimate?.sampleSize ?? trainingSamples.length,
    lowScoreSampleSize: rhoEstimate?.lowScoreSampleSize ?? trainingSamples.filter(s => s.homeGoals <= 1 && s.awayGoals <= 1).length,
  });
  const b = buildDistribution(a.lambdaHome, a.lambdaAway, rho);
  const c = candidateC(record, selectedPriorByLeague.get(record.leagueSlug) ?? 12);
  const d = ensemble([a, b, c]);
  predictionByRecord.set(record.id, { A: a, B: b, C: c, D: d });
}

function summarize(model: 'A' | 'B' | 'C' | 'D', subset: BacktestPredictionRecord[]) {
  const rows = subset.map(record => {
    const prediction = predictionByRecord.get(record.id)?.[model];
    return prediction ? evaluate(prediction, record.actualResult!) : null;
  }).filter((row): row is NonNullable<typeof row> => row !== null);
  const avg = (key: keyof typeof rows[number]) => {
    const values = rows.map(row => row[key]).filter((v): v is number => typeof v === 'number');
    return values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(6)) : null;
  };
  const pct = (key: 'hit1X2' | 'hitOver25' | 'hitBtts' | 'exactTop1' | 'exactTop3' | 'exactTop5') =>
    rows.length ? Number((rows.filter(row => row[key]).length / rows.length * 100).toFixed(2)) : null;
  return {
    matches: rows.length,
    accuracy1X2Pct: pct('hit1X2'),
    over25AccuracyPct: pct('hitOver25'),
    bttsAccuracyPct: pct('hitBtts'),
    exactScoreTop1Pct: pct('exactTop1'),
    exactScoreTop3Pct: pct('exactTop3'),
    exactScoreTop5Pct: pct('exactTop5'),
    brier1X2: avg('brier1X2'),
    logLoss1X2: avg('logLoss1X2'),
    brierOver25: avg('brierOver25'),
    brierBtts: avg('brierBtts'),
    homeLambdaMAE: avg('lambdaHomeError'),
    awayLambdaMAE: avg('lambdaAwayError'),
  };
}

function macroSummary(model: 'A' | 'B' | 'C' | 'D', block: 'training' | 'validation' | 'finalTest') {
  const perLeague = [...partitionsByLeague.entries()].map(([league, partition]) => ({
    league,
    result: summarize(model, partition[block]),
  })).filter(item => item.result.matches > 0);
  const mean = (key: keyof ReturnType<typeof summarize>) => {
    const values = perLeague.map(item => item.result[key]).filter((value): value is number => typeof value === 'number');
    return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(6)) : null;
  };
  return {
    competitions: perLeague.length,
    matches: perLeague.reduce((sum, item) => sum + item.result.matches, 0),
    accuracy1X2Pct: mean('accuracy1X2Pct'),
    over25AccuracyPct: mean('over25AccuracyPct'),
    bttsAccuracyPct: mean('bttsAccuracyPct'),
    exactScoreTop1Pct: mean('exactScoreTop1Pct'),
    exactScoreTop3Pct: mean('exactScoreTop3Pct'),
    exactScoreTop5Pct: mean('exactScoreTop5Pct'),
    brier1X2: mean('brier1X2'),
    logLoss1X2: mean('logLoss1X2'),
    brierOver25: mean('brierOver25'),
    brierBtts: mean('brierBtts'),
    homeLambdaMAE: mean('homeLambdaMAE'),
    awayLambdaMAE: mean('awayLambdaMAE'),
  };
}
const validationResults = {
  A: macroSummary('A', 'validation'),
  B: macroSummary('B', 'validation'),
  C: macroSummary('C', 'validation'),
  D: macroSummary('D', 'validation'),
};
const finalTestResults = {
  A: macroSummary('A', 'finalTest'),
  B: macroSummary('B', 'finalTest'),
  C: macroSummary('C', 'finalTest'),
  D: macroSummary('D', 'finalTest'),
};
const validationScores = (['B', 'C', 'D'] as const).map(model => ({
  model,
  compositeBrier: [
    validationResults[model].brier1X2,
    validationResults[model].brierOver25,
    validationResults[model].brierBtts,
  ].every(value => typeof value === 'number')
    ? (validationResults[model].brier1X2! + validationResults[model].brierOver25! + validationResults[model].brierBtts!) / 3
    : Infinity,
}));
validationScores.sort((a, b) => a.compositeBrier - b.compositeBrier);
const validationWinner = validationScores[0]?.model ?? null;
const leagueBreakdown = [...partitionsByLeague.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([league, part]) => ({
  league,
  training: part.training.length,
  validation: part.validation.length,
  finalTest: part.finalTest.length,
}));
const output = {
  audit: 'Independent per-competition chronological A/B/C/D Poisson benchmark',
  frozenAt,
  leaguesRequested: leagues,
  leagueCaptureCounts: captureCounts,
  failures,
  snapshot: {
    responseCount: snapshot.size,
    summaryRequestCount: summaryRequests.size,
    summaryFetchFailures,
  },
  data: {
    uniqueCompletedFixtures: chronological.length,
    trainingCount: training.length,
    validationCount: validation.length,
    untouchedFinalTestCount: finalTest.length,
    perCompetitionBreakdown: leagueBreakdown,
    chronologicalSplit: 'Within each competition separately: oldest 60% training, next 20% validation, newest 20% untouched final test',
    preMatchRule: 'Each target forecast uses its stored pre-kickoff snapshot. Dixon-Coles rho uses only same-competition records completed at least six hours before target kickoff. No competition contributes training records to another competition.',
  },
  models: {
    A: 'Current Simou Kora production walk-forward adjustedPoisson distribution (unchanged)',
    B: 'A lambda + Dixon-Coles low-score correction, rho estimated only from earlier same-competition fixtures',
    C: 'Alternative sample-size shrinkage prior selected separately per competition using training block only',
    D: 'Equal-weight score-distribution ensemble of A, B and C',
  },
  selectedShrinkagePriorForCByCompetition: Object.fromEntries(selectedPriorByLeague),
  shrinkageTrainingScoresByCompetition: priorScoresByLeague,
  dixonColesAppliedFixtures: dixonColesApplied,
  validationResults,
  validationWinnerAmongNewModels: validationWinner,
  validationRanking: validationScores,
  untouchedFinalTestResults: finalTestResults,
  finalTestPerCompetition: Object.fromEntries([...partitionsByLeague.keys()].sort().map(league => {
    const rows = partitionsByLeague.get(league)!.finalTest;
    return [league, {
      A: summarize('A', rows),
      B: summarize('B', rows),
      C: summarize('C', rows),
      D: summarize('D', rows),
    }];
  })),
  aggregationRule: 'Overall metrics are macro averages: each competition has equal weight, regardless of match count. Per-competition results are provided separately. No pooled match-weighted leaderboard is used to select the winner.',
  note: 'Validation chooses the candidate only; finalTest is an untouched later chronological block and is the only block for the final confirmation. All metrics are also reported per competition. Historical injury news and official lineups are not reconstructed when ESPN did not provide reliable dated evidence. No model or production file is changed by this audit.',
};
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/expanded-poisson-abcd-results.json', JSON.stringify(output, null, 2));
const stream = createWriteStream('artifacts/expanded-poisson-frozen-snapshot.json', { encoding: 'utf8' });
stream.write('{"frozenAt":' + JSON.stringify(frozenAt) + ',"responses":{');
let first = true;
for (const [url, saved] of snapshot) {
  const chunk = (first ? '' : ',') + JSON.stringify(url) + ':' + JSON.stringify(saved);
  first = false;
  if (!stream.write(chunk)) await once(stream, 'drain');
}
stream.end('}}');
await once(stream, 'finish');
console.log('[ABCD_FINAL_RESULT]', JSON.stringify(output, null, 2));

if (chronological.length < 100) {
  throw new Error('Expanded benchmark underpowered: fewer than 100 unique completed fixtures.');
}
if (finalTest.length < 30) {
  throw new Error('Expanded benchmark underpowered: fewer than 30 untouched final-test fixtures.');
}
if (summaryFetchFailures > 0 || failures.some(f => f.phase === 'replay')) {
  throw new Error('Frozen replay incomplete: missing ESPN summaries or league replay failures.');
}
