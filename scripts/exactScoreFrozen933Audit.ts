import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { estimateDixonColesRho, dixonColesTau, type DixonColesTrainingSample } from '../src/shared/dixonColes.ts';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';
import { holmAdjust, pairedBootstrapDifference } from '../src/shared/forecastEvaluation.ts';

type Fixture = {
  fixtureId: string; matchDate: string; kickoffUtc: string; league: string;
  lambdaHome: number; lambdaAway: number; actualHomeGoals: number; actualAwayGoals: number;
  sourceCohort: string; walkForwardAsOf: boolean; historyCutoffUtc: string;
};
type ScoreCell = { home: number; away: number; probability: number };
type Scored = { logLoss: number; brier: number; top1: boolean; top3: boolean; top5: boolean };

const INPUT = 'artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST = 'artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT = 'artifacts/exact-score-frozen-933-report.json';
const EXPECTED_ROWS = 933;
const TRAIN_ROWS = 594;
const TEST_ROWS = 339;
const EPS = 1e-12;

function fail(message: string): never { throw new Error('[EXACT_SCORE_933_ABORTED] ' + message); }
function trainingSample(r: Fixture): DixonColesTrainingSample {
  return { lambdaHome: r.lambdaHome, lambdaAway: r.lambdaAway, homeGoals: r.actualHomeGoals, awayGoals: r.actualAwayGoals };
}
function estimate(samples: Fixture[]) {
  const xs = samples.map(trainingSample);
  if (!xs.length) return null;
  const meanHome = xs.reduce((s, x) => s + x.lambdaHome, 0) / xs.length;
  const meanAway = xs.reduce((s, x) => s + x.lambdaAway, 0) / xs.length;
  return estimateDixonColesRho(xs, meanHome, meanAway);
}
function distribution(r: Fixture, rho: number): ScoreCell[] {
  const max = Math.max(18, poissonTailSafeMaxGoals(r.lambdaHome), poissonTailSafeMaxGoals(r.lambdaAway));
  const cells: ScoreCell[] = [];
  let total = 0;
  for (let h = 0; h <= max; h++) {
    for (let a = 0; a <= max; a++) {
      const tau = rho === 0 ? 1 : dixonColesTau(h, a, r.lambdaHome, r.lambdaAway, rho);
      const probability = poissonPmf(h, r.lambdaHome) * poissonPmf(a, r.lambdaAway) * tau;
      if (!Number.isFinite(probability) || probability < 0) fail('Invalid score probability: ' + r.fixtureId);
      cells.push({ home: h, away: a, probability });
      total += probability;
    }
  }
  if (!Number.isFinite(total) || total <= 0) fail('Invalid score mass: ' + r.fixtureId);
  for (const cell of cells) cell.probability /= total;
  return cells;
}
function scoreFixture(r: Fixture, rho: number): Scored {
  const cells = distribution(r, rho);
  const actual = cells.find(c => c.home === r.actualHomeGoals && c.away === r.actualAwayGoals);
  const actualP = Math.max(EPS, actual?.probability ?? EPS);
  const logLoss = -Math.log(actualP);
  let brier = 0;
  for (const c of cells) {
    const y = c.home === r.actualHomeGoals && c.away === r.actualAwayGoals ? 1 : 0;
    brier += (c.probability - y) ** 2;
  }
  const ranked = [...cells].sort((a, b) => b.probability - a.probability || a.home - b.home || a.away - b.away);
  const actualKey = r.actualHomeGoals + '-' + r.actualAwayGoals;
  const top = ranked.slice(0, 5).map(c => c.home + '-' + c.away);
  return {
    logLoss, brier,
    top1: top[0] === actualKey,
    top3: top.slice(0, 3).includes(actualKey),
    top5: top.includes(actualKey)
  };
}
function summarize(rows: Fixture[], rhos: Map<string, number>) {
  const baseline: Scored[] = [];
  const candidate: Scored[] = [];
  for (const r of rows) {
    baseline.push(scoreFixture(r, 0));
    candidate.push(scoreFixture(r, rhos.get(r.league) ?? 0));
  }
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
  const baseLL = avg(baseline.map(x => x.logLoss));
  const candLL = avg(candidate.map(x => x.logLoss));
  return {
    n: rows.length,
    poisson: {
      exactScoreLogLoss: Number(baseLL.toFixed(8)),
      multiclassBrier: Number(avg(baseline.map(x => x.brier)).toFixed(8)),
      top1Pct: Number((100 * avg(baseline.map(x => Number(x.top1)))).toFixed(3)),
      top3Pct: Number((100 * avg(baseline.map(x => Number(x.top3)))).toFixed(3)),
      top5Pct: Number((100 * avg(baseline.map(x => Number(x.top5)))).toFixed(3))
    },
    candidate: {
      exactScoreLogLoss: Number(candLL.toFixed(8)),
      multiclassBrier: Number(avg(candidate.map(x => x.brier)).toFixed(8)),
      top1Pct: Number((100 * avg(candidate.map(x => Number(x.top1)))).toFixed(3)),
      top3Pct: Number((100 * avg(candidate.map(x => Number(x.top3)))).toFixed(3)),
      top5Pct: Number((100 * avg(candidate.map(x => Number(x.top5)))).toFixed(3))
    },
    paired: {
      logLoss: pairedBootstrapDifference(baseline.map(x => x.logLoss), candidate.map(x => x.logLoss), { replicates: 10000, seed: 20261208 }),
      brier: pairedBootstrapDifference(baseline.map(x => x.brier), candidate.map(x => x.brier), { replicates: 10000, seed: 20261209 }),
      top1DeltaPct: Number((100 * avg(candidate.map((x, i) => Number(x.top1) - Number(baseline[i].top1)))).toFixed(3)),
      top3DeltaPct: Number((100 * avg(candidate.map((x, i) => Number(x.top3) - Number(baseline[i].top3)))).toFixed(3)),
      top5DeltaPct: Number((100 * avg(candidate.map((x, i) => Number(x.top5) - Number(baseline[i].top5)))).toFixed(3))
    },
    raw: { baselineLogLoss: baseline.map(x => x.logLoss), candidateLogLoss: candidate.map(x => x.logLoss) }
  };
}

async function main() {
  const raw = await readFile(INPUT, 'utf8');
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const rows = JSON.parse(raw) as Fixture[];
  const inputHash = createHash('sha256').update(raw).digest('hex');
  if (rows.length !== EXPECTED_ROWS || manifest.fixtureCount !== EXPECTED_ROWS) fail('Frozen input must contain exactly 933 rows.');
  if (manifest.inputSha256 !== inputHash) fail('Frozen 933 input hash does not match committed manifest.');
  const ids = new Set<string>();
  for (const r of rows) {
    if (!r.fixtureId || ids.has(r.fixtureId)) fail('Missing or duplicate fixture ID.');
    ids.add(r.fixtureId);
    if (r.sourceCohort !== 'exploratory-933' || r.walkForwardAsOf !== true) fail('A row is not marked as walk-forward exploratory data: ' + r.fixtureId);
    if (r.matchDate >= '2026-12-08') fail('Hold-out date or later entered exploratory sample: ' + r.fixtureId);
    if (!Number.isFinite(Date.parse(r.historyCutoffUtc)) || Date.parse(r.historyCutoffUtc) >= Date.parse(r.kickoffUtc)) fail('Invalid pre-kickoff history cutoff: ' + r.fixtureId);
    if (!Number.isFinite(r.lambdaHome) || r.lambdaHome <= 0 || !Number.isFinite(r.lambdaAway) || r.lambdaAway <= 0) fail('Invalid Poisson lambda: ' + r.fixtureId);
    if (!Number.isInteger(r.actualHomeGoals) || r.actualHomeGoals < 0 || !Number.isInteger(r.actualAwayGoals) || r.actualAwayGoals < 0) fail('Invalid actual score: ' + r.fixtureId);
  }
  const sorted = [...rows].sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.kickoffUtc.localeCompare(b.kickoffUtc) || a.fixtureId.localeCompare(b.fixtureId));
  const train = sorted.slice(0, TRAIN_ROWS);
  const test = sorted.slice(TRAIN_ROWS);
  if (train.length !== TRAIN_ROWS || test.length !== TEST_ROWS) fail('Frozen split must remain 594 tuning / 339 validation.');
  if (train.at(-1)!.matchDate >= test[0].matchDate) fail('Chronological split overlaps or is not strictly ordered.');
  const trainingByLeague = new Map<string, Fixture[]>();
  for (const r of train) trainingByLeague.set(r.league, [...(trainingByLeague.get(r.league) ?? []), r]);
  const localRhos = new Map<string, number>();
  const localCalibration: Record<string, unknown> = {};
  for (const [league, samples] of trainingByLeague) {
    const fit = estimate(samples);
    localRhos.set(league, fit?.rho ?? 0);
    localCalibration[league] = {
      trainingRows: samples.length,
      lowScoreTrainingRows: samples.filter(r => r.actualHomeGoals <= 1 && r.actualAwayGoals <= 1).length,
      calibrated: Boolean(fit),
      rho: fit?.rho ?? 0,
      fallback: fit ? null : 'Safeguard: minimum 60 valid matches and 20 low-score matches not met'
    };
  }
  const pooledFit = estimate(train);
  if (!pooledFit) fail('Pooled Dixon-Coles calibration unavailable on the 594-row training partition.');
  const pooledRhos = new Map<string, number>();
  for (const league of new Set(test.map(r => r.league))) pooledRhos.set(league, pooledFit.rho);

  const localOverall = summarize(test, localRhos);
  const pooledOverall = summarize(test, pooledRhos);
  const clean = (x: ReturnType<typeof summarize>) => {
    const { raw: _raw, ...rest } = x;
    return rest;
  };
  const leagues = [...new Set(test.map(r => r.league))].sort();
  const perLeague: Record<string, unknown> = {};
  const localP: number[] = [], pooledP: number[] = [];
  const leagueEntries: Array<{ league: string; n: number; local: ReturnType<typeof summarize>; pooled: ReturnType<typeof summarize> }> = [];
  for (const league of leagues) {
    const subset = test.filter(r => r.league === league);
    const local = summarize(subset, new Map([[league, localRhos.get(league) ?? 0]]));
    const pooled = summarize(subset, new Map([[league, pooledFit.rho]]));
    const localTest = pairedBootstrapDifference(local.raw.baselineLogLoss, local.raw.candidateLogLoss, { replicates: 10000, seed: 20261210 + leagues.indexOf(league) });
    const pooledTest = pairedBootstrapDifference(pooled.raw.baselineLogLoss, pooled.raw.candidateLogLoss, { replicates: 10000, seed: 20261230 + leagues.indexOf(league) });
    localP.push(localTest.pValue); pooledP.push(pooledTest.pValue);
    perLeague[league] = {
      n: subset.length,
      trainingCalibration: localCalibration[league] ?? { trainingRows: 0, calibrated: false, rho: 0, fallback: 'No training rows for league' },
      localDixonColes: { ...clean(local), pairedLogLoss: localTest },
      pooledDixonColes: { ...clean(pooled), pairedLogLoss: pooledTest }
    };
    leagueEntries.push({ league, n: subset.length, local, pooled });
  }
  const localHolm = holmAdjust(localP), pooledHolm = holmAdjust(pooledP);
  for (let i = 0; i < leagues.length; i++) {
    (perLeague[leagues[i]] as any).localDixonColes.pairedLogLoss.holmAdjustedP = localHolm[i];
    (perLeague[leagues[i]] as any).pooledDixonColes.pairedLogLoss.holmAdjustedP = pooledHolm[i];
  }
  const overallHolm = holmAdjust([localOverall.paired.logLoss.pValue, pooledOverall.paired.logLoss.pValue]);
  const report = {
    status: 'FROZEN_933_EXACT_SCORE_VALIDATION_COMPLETE',
    generatedAt: new Date().toISOString(),
    protocol: 'Exact-score only; fixed chronological 594 training / 339 validation split; no hold-out rows; rho estimated on training only; all validation fixtures scored with the frozen current-app lambda values.',
    input: { path: INPUT, sha256: inputHash, fixtureCount: rows.length, firstMatchDate: sorted[0].matchDate, lastMatchDate: sorted.at(-1)!.matchDate },
    split: {
      tuningRows: train.length, validationRows: test.length,
      tuningFirstDate: train[0].matchDate, tuningLastDate: train.at(-1)!.matchDate,
      validationFirstDate: test[0].matchDate, validationLastDate: test.at(-1)!.matchDate,
      uniqueFixtureIds: ids.size, droppedRows: 0
    },
    calibration: { leagueSpecific: localCalibration, pooled: { ...pooledFit, trainingRows: train.length } },
    overall: {
      leagueSpecificDixonColes: { ...clean(localOverall), pairedLogLoss: localOverall.paired.logLoss, pairedBrier: localOverall.paired.brier, holmAdjustedLogLossP: overallHolm[0] },
      pooledDixonColes: { ...clean(pooledOverall), pairedLogLoss: pooledOverall.paired.logLoss, pairedBrier: pooledOverall.paired.brier, holmAdjustedLogLossP: overallHolm[1] }
    },
    perLeague,
    conclusions: {
      localDixonColesLogLossImproved: localOverall.candidate.exactScoreLogLoss < localOverall.poisson.exactScoreLogLoss,
      pooledDixonColesLogLossImproved: pooledOverall.candidate.exactScoreLogLoss < pooledOverall.poisson.exactScoreLogLoss,
      localDixonColesStatisticallySupportedAfterHolm: overallHolm[0] < 0.05 && localOverall.paired.logLoss.confidence95[0] > 0,
      pooledDixonColesStatisticallySupportedAfterHolm: overallHolm[1] < 0.05 && pooledOverall.paired.logLoss.confidence95[0] > 0,
      productionChanged: false,
      holdoutOpened: false
    }
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(report, null, 2));
  console.log('[EXACT_SCORE_FROZEN_933_FINAL]', JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
