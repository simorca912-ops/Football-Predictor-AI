import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';
import { holmAdjust, pairedBootstrapDifference } from '../src/shared/forecastEvaluation.ts';

type Fixture = {
  fixtureId: string; matchDate: string; kickoffUtc: string; league: string;
  lambdaHome: number; lambdaAway: number; actualHomeGoals: number; actualAwayGoals: number;
  sourceCohort: string; walkForwardAsOf: boolean; historyCutoffUtc: string;
};
type Cell = { home: number; away: number; probability: number };
type Score = { logLoss: number; brier: number; top1: boolean; top3: boolean; top5: boolean };

const INPUT = 'artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST = 'artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT = 'artifacts/exact-score-bivariate-poisson-933-report.json';
const TRAIN_N = 594;
const VALID_N = 339;
const MIN_LOCAL_TRAIN = 60;
const EPS = 1e-12;
const Q_STEPS = 950;

function abort(message: string): never { throw new Error('[BIVARIATE_POISSON_933_ABORTED] ' + message); }
function logFactorial(n: number): number {
  let result = 0;
  for (let i = 2; i <= n; i++) result += Math.log(i);
  return result;
}
function poissonLogPmf(k: number, lambda: number): number {
  if (lambda === 0) return k === 0 ? 0 : Number.NEGATIVE_INFINITY;
  if (k < 0) return Number.NEGATIVE_INFINITY;
  return -lambda + k * Math.log(lambda) - logFactorial(k);
}
function bivariatePmf(home: number, away: number, lambdaHome: number, lambdaAway: number, q: number): number {
  const shared = q * Math.min(lambdaHome, lambdaAway);
  const homeOnly = lambdaHome - shared;
  const awayOnly = lambdaAway - shared;
  let total = 0;
  for (let k = 0; k <= Math.min(home, away); k++) {
    const logP = poissonLogPmf(k, shared) +
      poissonLogPmf(home - k, homeOnly) +
      poissonLogPmf(away - k, awayOnly);
    total += Math.exp(logP);
  }
  return total;
}
function fitQ(rows: Fixture[]): { q: number; n: number; logLikelihood: number } {
  if (!rows.length) return { q: 0, n: 0, logLikelihood: 0 };
  let bestQ = 0, bestLL = Number.NEGATIVE_INFINITY;
  for (let i = 0; i <= Q_STEPS; i++) {
    const q = i / Q_STEPS * 0.95;
    let ll = 0;
    for (const r of rows) {
      const p = bivariatePmf(r.actualHomeGoals, r.actualAwayGoals, r.lambdaHome, r.lambdaAway, q);
      if (!Number.isFinite(p) || p <= 0) { ll = Number.NEGATIVE_INFINITY; break; }
      ll += Math.log(p);
    }
    if (ll > bestLL) { bestLL = ll; bestQ = q; }
  }
  return { q: Number(bestQ.toFixed(6)), n: rows.length, logLikelihood: bestLL };
}
function distribution(r: Fixture, q: number): Cell[] {
  const maxH = poissonTailSafeMaxGoals(r.lambdaHome);
  const maxA = poissonTailSafeMaxGoals(r.lambdaAway);
  const cells: Cell[] = [];
  let mass = 0;
  for (let h = 0; h <= maxH; h++) {
    for (let a = 0; a <= maxA; a++) {
      const p = bivariatePmf(h, a, r.lambdaHome, r.lambdaAway, q);
      if (!Number.isFinite(p) || p < 0) abort('Invalid probability for ' + r.fixtureId);
      cells.push({ home: h, away: a, probability: p });
      mass += p;
    }
  }
  if (!Number.isFinite(mass) || mass <= 0 || Math.abs(1 - mass) > 1e-8) {
    abort('Bivariate score matrix failed marginal tail-mass check for ' + r.fixtureId + ': ' + mass);
  }
  for (const c of cells) c.probability /= mass;
  return cells;
}
function score(r: Fixture, q: number): Score {
  const cells = distribution(r, q);
  const actualKey = r.actualHomeGoals + '-' + r.actualAwayGoals;
  const actual = cells.find(c => c.home + '-' + c.away === actualKey);
  const logLoss = -Math.log(Math.max(EPS, actual?.probability ?? 0));
  let brier = 0;
  for (const c of cells) {
    const y = c.home + '-' + c.away === actualKey ? 1 : 0;
    brier += (c.probability - y) ** 2;
  }
  const ranked = [...cells].sort((a, b) => b.probability - a.probability || a.home - b.home || a.away - b.away);
  const top = ranked.slice(0, 5).map(c => c.home + '-' + c.away);
  return { logLoss, brier, top1: top[0] === actualKey, top3: top.slice(0, 3).includes(actualKey), top5: top.includes(actualKey) };
}
function summarize(rows: Fixture[], qByLeague: Map<string, number>) {
  const base = rows.map(r => score(r, 0));
  const cand = rows.map(r => score(r, qByLeague.get(r.league) ?? 0));
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const baseLL = base.map(x => x.logLoss), candLL = cand.map(x => x.logLoss);
  const baseBrier = base.map(x => x.brier), candBrier = cand.map(x => x.brier);
  return {
    n: rows.length,
    poisson: {
      exactScoreLogLoss: avg(baseLL), multiclassBrier: avg(baseBrier),
      top1Pct: 100 * avg(base.map(x => Number(x.top1))),
      top3Pct: 100 * avg(base.map(x => Number(x.top3))),
      top5Pct: 100 * avg(base.map(x => Number(x.top5)))
    },
    candidate: {
      exactScoreLogLoss: avg(candLL), multiclassBrier: avg(candBrier),
      top1Pct: 100 * avg(cand.map(x => Number(x.top1))),
      top3Pct: 100 * avg(cand.map(x => Number(x.top3))),
      top5Pct: 100 * avg(cand.map(x => Number(x.top5)))
    },
    paired: {
      logLoss: pairedBootstrapDifference(baseLL, candLL, { replicates: 10000, seed: 20261211 }),
      brier: pairedBootstrapDifference(baseBrier, candBrier, { replicates: 10000, seed: 20261212 }),
      top1DeltaPct: 100 * avg(cand.map((x, i) => Number(x.top1) - Number(base[i].top1))),
      top3DeltaPct: 100 * avg(cand.map((x, i) => Number(x.top3) - Number(base[i].top3))),
      top5DeltaPct: 100 * avg(cand.map((x, i) => Number(x.top5) - Number(base[i].top5)))
    },
    raw: { baselineLogLoss: baseLL, candidateLogLoss: candLL }
  };
}
function clean(x: ReturnType<typeof summarize>) { const { raw: _raw, ...rest } = x; return rest; }

async function main() {
  const raw = await readFile(INPUT, 'utf8');
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const rows = JSON.parse(raw) as Fixture[];
  const sha = createHash('sha256').update(raw).digest('hex');
  if (rows.length !== 933 || manifest.fixtureCount !== 933 || manifest.inputSha256 !== sha) abort('Frozen 933 input or manifest hash mismatch.');
  const ids = new Set<string>();
  for (const r of rows) {
    if (!r.fixtureId || ids.has(r.fixtureId)) abort('Duplicate or missing fixture ID.');
    ids.add(r.fixtureId);
    if (r.sourceCohort !== 'exploratory-933' || r.walkForwardAsOf !== true) abort('Non-walk-forward row found.');
    if (r.matchDate >= manifest.holdoutStartDate || Date.parse(r.historyCutoffUtc) >= Date.parse(r.kickoffUtc)) abort('Hold-out or post-kickoff information detected.');
    if (![r.lambdaHome, r.lambdaAway].every(x => Number.isFinite(x) && x > 0)) abort('Invalid expected-goal input.');
    if (![r.actualHomeGoals, r.actualAwayGoals].every(x => Number.isInteger(x) && x >= 0)) abort('Invalid final score.');
  }
  const sorted = [...rows].sort((a,b) => a.matchDate.localeCompare(b.matchDate) || a.kickoffUtc.localeCompare(b.kickoffUtc) || a.fixtureId.localeCompare(b.fixtureId));
  const train = sorted.slice(0, TRAIN_N), valid = sorted.slice(TRAIN_N);
  if (train.length !== TRAIN_N || valid.length !== VALID_N || train.at(-1)!.matchDate >= valid[0].matchDate) abort('Frozen chronological 594/339 split changed.');
  const globalFit = fitQ(train);
  const byLeague = new Map<string, Fixture[]>();
  for (const r of train) byLeague.set(r.league, [...(byLeague.get(r.league) ?? []), r]);
  const localFit: Record<string, unknown> = {};
  const localQ = new Map<string, number>();
  const pooledQ = new Map<string, number>();
  for (const league of new Set(valid.map(r => r.league))) {
    const sample = byLeague.get(league) ?? [];
    const useLocal = sample.length >= MIN_LOCAL_TRAIN;
    const fit = useLocal ? fitQ(sample) : globalFit;
    localQ.set(league, fit.q);
    pooledQ.set(league, globalFit.q);
    localFit[league] = {
      trainingRows: sample.length, q: fit.q, fittedLocally: useLocal,
      fallback: useLocal ? null : 'Insufficient league training sample; pooled training-only q used'
    };
  }
  const localOverall = summarize(valid, localQ);
  const pooledOverall = summarize(valid, pooledQ);
  const localP: number[] = [], pooledP: number[] = [];
  const perLeague: Record<string, unknown> = {};
  const leagues = [...new Set(valid.map(r => r.league))].sort();
  for (const [i, league] of leagues.entries()) {
    const subset = valid.filter(r => r.league === league);
    const local = summarize(subset, new Map([[league, localQ.get(league) ?? 0]]));
    const pooled = summarize(subset, new Map([[league, globalFit.q]]));
    const lp = pairedBootstrapDifference(local.raw.baselineLogLoss, local.raw.candidateLogLoss, { replicates: 10000, seed: 20261220 + i });
    const pp = pairedBootstrapDifference(pooled.raw.baselineLogLoss, pooled.raw.candidateLogLoss, { replicates: 10000, seed: 20261240 + i });
    localP.push(lp.pValue); pooledP.push(pp.pValue);
    perLeague[league] = { n: subset.length, trainingFit: localFit[league], local: { ...clean(local), pairedLogLoss: lp }, pooled: { ...clean(pooled), pairedLogLoss: pp } };
  }
  const localHolm = holmAdjust(localP), pooledHolm = holmAdjust(pooledP);
  leagues.forEach((league, i) => {
    (perLeague[league] as any).local.pairedLogLoss.holmAdjustedP = localHolm[i];
    (perLeague[league] as any).pooled.pairedLogLoss.holmAdjustedP = pooledHolm[i];
  });
  const overallHolm = holmAdjust([localOverall.paired.logLoss.pValue, pooledOverall.paired.logLoss.pValue]);
  const report = {
    status: 'BIVARIATE_POISSON_FROZEN_933_COMPLETE',
    protocol: 'Exact-score-only bivariate Poisson with a shared latent goal component. q fitted by training likelihood on the fixed 594 training fixtures only; validation is the untouched final 339 chronological fixtures. The marginal expected goals lambdaHome/lambdaAway are preserved. No hold-out rows read.',
    input: { path: INPUT, sha256: sha, fixtureCount: rows.length, firstMatchDate: sorted[0].matchDate, lastMatchDate: sorted.at(-1)!.matchDate },
    split: { tuningRows: train.length, validationRows: valid.length, tuningFirstDate: train[0].matchDate, tuningLastDate: train.at(-1)!.matchDate, validationFirstDate: valid[0].matchDate, validationLastDate: valid.at(-1)!.matchDate, uniqueFixtureIds: ids.size, droppedRows: 0 },
    calibration: { pooledTrainingFit: globalFit, leagueFits: localFit, qGrid: { min: 0, max: 0.95, steps: Q_STEPS } },
    overall: {
      leagueSpecific: { ...clean(localOverall), pairedLogLoss: localOverall.paired.logLoss, pairedBrier: localOverall.paired.brier, holmAdjustedLogLossP: overallHolm[0] },
      pooled: { ...clean(pooledOverall), pairedLogLoss: pooledOverall.paired.logLoss, pairedBrier: pooledOverall.paired.brier, holmAdjustedLogLossP: overallHolm[1] }
    },
    perLeague,
    conclusions: {
      localLogLossImproved: localOverall.candidate.exactScoreLogLoss < localOverall.poisson.exactScoreLogLoss,
      pooledLogLossImproved: pooledOverall.candidate.exactScoreLogLoss < pooledOverall.poisson.exactScoreLogLoss,
      localStatisticallySupported: overallHolm[0] < 0.05 && localOverall.paired.logLoss.confidence95[0] > 0,
      pooledStatisticallySupported: overallHolm[1] < 0.05 && pooledOverall.paired.logLoss.confidence95[0] > 0,
      productionChanged: false, holdoutOpened: false
    }
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(report, null, 2));
  console.log('[BIVARIATE_POISSON_933_FINAL]', JSON.stringify(report, null, 2));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
