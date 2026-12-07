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

function collectEventIds(value: unknown, ids: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectEventIds(item, ids);
    return;
  }
  const object = value as Record<string, unknown>;
  if (Array.isArray(object.events)) {
    for (const event of object.events) {
      if (event && typeof event === 'object' && 'id' in event) ids.add(String((event as { id: unknown }).id));
    }
  }
  for (const child of Object.values(object)) collectEventIds(child, ids);
}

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

// Freeze every ESPN event summary referenced by the captured schedules before replay.
const summaryRequests = new Set<string>();
for (const [url, saved] of snapshot) {
  const leagueMatch = url.match(/\/sports\/soccer\/([^/]+)\//);
  if (!leagueMatch) continue;
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(saved.bodyBase64, 'base64').toString('utf8')); } catch { continue; }
  const ids = new Set<string>();
  collectEventIds(parsed, ids);
  for (const id of ids) {
    summaryRequests.add(
      'https://site.api.espn.com/apis/site/v2/sports/soccer/' +
      leagueMatch[1] + '/summary?event=' + encodeURIComponent(id)
    );
  }
}
let summaryFetchFailures = 0;
for (const url of summaryRequests) {
  if (snapshot.has(url)) continue;
  let fetched = false;
  for (let attempt = 0; attempt < 3 && !fetched; attempt += 1) {
    try {
      const response = await globalThis.fetch(url);
      fetched = response.ok;
    } catch {
      // Retry below; failed transient responses are deliberately not frozen.
    }
    if (!fetched) await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
  }
  if (!fetched) summaryFetchFailures += 1;
}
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
const splitIndex = Math.max(1, Math.floor(chronological.length * 0.7));
const training = chronological.slice(0, splitIndex);
const holdout = chronological.slice(splitIndex);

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

// Select the alternative shrinkage prior using training fixtures only.
const priorScores = priors.map(priorMatches => {
  const scores = training.map(record => compositeBrier(candidateC(record, priorMatches), record));
  return { priorMatches, trainingCompositeBrier: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null };
}).filter(item => item.trainingCompositeBrier !== null);
priorScores.sort((a, b) => (a.trainingCompositeBrier ?? Infinity) - (b.trainingCompositeBrier ?? Infinity));
const selectedPrior = priorScores[0]?.priorMatches ?? 12;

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
      lambdaHome: candidate.baselinePoisson.lambdaHome,
      lambdaAway: candidate.baselinePoisson.lambdaAway,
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
  const c = candidateC(record, selectedPrior);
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

const holdoutResults = {
  A: summarize('A', holdout),
  B: summarize('B', holdout),
  C: summarize('C', holdout),
  D: summarize('D', holdout),
};
const leagueBreakdown = [...new Set(holdout.map(record => record.leagueSlug))].sort().map(league => ({
  league,
  matches: holdout.filter(record => record.leagueSlug === league).length,
}));
const output = {
  audit: 'Expanded chronological A/B/C/D Poisson model benchmark',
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
    holdoutCount: holdout.length,
    holdoutLeagueBreakdown: leagueBreakdown,
    chronologicalSplit: 'oldest 70% training, newest 30% holdout',
    preMatchRule: 'Each target forecast uses its stored pre-kickoff snapshot. Dixon-Coles rho uses only same-league records completed at least six hours before target kickoff.',
  },
  models: {
    A: 'Current Simou Kora production walk-forward adjustedPoisson distribution (unchanged)',
    B: 'A lambda + Dixon-Coles low-score correction, rho estimated only from earlier same-league fixtures',
    C: 'Alternative sample-size shrinkage prior selected from [0,4,8,12,16,24] using training set only',
    D: 'Equal-weight score-distribution ensemble of A, B and C',
  },
  selectedShrinkagePriorForC: selectedPrior,
  shrinkageTrainingScores: priorScores,
  dixonColesAppliedFixtures: dixonColesApplied,
  holdoutResults,
  note: 'All four models are evaluated on identical chronological holdout fixtures. A is the app backtest production forecast; historical injury news and official lineups are not reconstructed when ESPN did not provide reliable dated evidence. No model or production file is changed by this audit.',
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
if (holdout.length < 30) {
  throw new Error('Expanded benchmark underpowered: fewer than 30 chronological holdout fixtures.');
}
if (summaryFetchFailures > 0 || failures.some(f => f.phase === 'replay')) {
  throw new Error('Frozen replay incomplete: missing ESPN summaries or league replay failures.');
}
