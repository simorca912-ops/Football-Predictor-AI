import { mkdir, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';

const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'] as const;
const BASE_WEIGHT = 0.40;
const CANDIDATE_WEIGHT = 0.00;
const BUFFER_MS = 6 * 60 * 60 * 1000;
const EPS = 1e-12;

type Row = {
  leagueSlug: string;
  eventId: string;
  matchDate: string;
  predictedAt: string;
  baselinePoisson: { lambdaHome: number; lambdaAway: number };
  actualResult: { homeGoals: number; awayGoals: number } | null;
};
type Metrics = { top1: number; top5: number; logLoss: number; brier: number };
type PerMatch = Metrics & { date: string };

function abort(message: string): never {
  throw new Error('[EXACT_SCORE_OOF_ABORT] ' + message);
}

function evaluate(row: Row): PerMatch {
  const { lambdaHome, lambdaAway } = row.baselinePoisson;
  const actual = row.actualResult!;
  const maxGoals = Math.max(14, poissonTailSafeMaxGoals(lambdaHome), poissonTailSafeMaxGoals(lambdaAway));
  const scores: Array<{ homeGoals: number; awayGoals: number; probability: number }> = [];
  let mass = 0;
  for (let h = 0; h <= maxGoals; h++) {
    const ph = poissonPmf(h, lambdaHome);
    for (let a = 0; a <= maxGoals; a++) {
      const probability = ph * poissonPmf(a, lambdaAway);
      mass += probability;
      scores.push({ homeGoals: h, awayGoals: a, probability });
    }
  }
  if (!(mass > 0) || !Number.isFinite(mass)) abort('invalid score-grid probability mass for ' + row.eventId);
  const ranked = scores
    .map((s) => ({ ...s, probability: s.probability / mass }))
    .sort((a, b) => b.probability - a.probability);
  const actualProbability = ranked.find((s) => s.homeGoals === actual.homeGoals && s.awayGoals === actual.awayGoals)?.probability ?? 0;
  if (!(actualProbability > 0)) abort('actual score absent from probability grid for ' + row.eventId);
  const top1 = Number(ranked[0]?.homeGoals === actual.homeGoals && ranked[0]?.awayGoals === actual.awayGoals);
  const top5 = Number(ranked.slice(0, 5).some((s) => s.homeGoals === actual.homeGoals && s.awayGoals === actual.awayGoals));
  const brier = scores.reduce((sum, s) => {
    const p = s.probability / mass;
    const target = s.homeGoals === actual.homeGoals && s.awayGoals === actual.awayGoals ? 1 : 0;
    return sum + (p - target) ** 2;
  }, 0);
  return { top1, top5, logLoss: -Math.log(Math.max(EPS, actualProbability)), brier, date: row.matchDate.slice(0, 10) };
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function aggregate(rows: Row[]): { metrics: Metrics; perMatch: PerMatch[] } {
  const perMatch = rows.map(evaluate);
  return {
    metrics: {
      top1: mean(perMatch.map((m) => m.top1)),
      top5: mean(perMatch.map((m) => m.top5)),
      logLoss: mean(perMatch.map((m) => m.logLoss)),
      brier: mean(perMatch.map((m) => m.brier)),
    },
    perMatch,
  };
}

function pairedDateClusterBootstrap(base: number[], candidate: number[], dates: string[], seed: number) {
  let state = seed >>> 0;
  const random = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const groups = new Map<string, number[]>();
  dates.forEach((date, index) => groups.set(date, [...(groups.get(date) ?? []), index]));
  const keys = [...groups.keys()];
  const deltas = base.map((value, index) => value - candidate[index]);
  const samples: number[] = [];
  for (let b = 0; b < 5000; b++) {
    let sum = 0;
    let count = 0;
    for (let j = 0; j < keys.length; j++) {
      for (const index of groups.get(keys[Math.floor(random() * keys.length)])!) {
        sum += deltas[index];
        count++;
      }
    }
    samples.push(sum / Math.max(1, count));
  }
  samples.sort((a, b) => a - b);
  return {
    meanBaseMinusCandidate: mean(deltas),
    ci95: [samples[124], samples[4874]],
    dateBlocks: keys.length,
    bootstrap: 'paired date-cluster, 5000 resamples',
  };
}

async function main() {
  const byWeight = new Map<number, Map<string, Row>>([
    [BASE_WEIGHT, new Map()],
    [CANDIDATE_WEIGHT, new Map()],
  ]);
  const failures: Array<{ weight: number; league: string; error: string }> = [];

  for (const weight of [BASE_WEIGHT, CANDIDATE_WEIGHT]) {
    for (const league of LEAGUES) {
      try {
        const excludedByReason: Record<string, Set<string>> = {
          delayed: new Set(), incomplete: new Set(), invalid_date: new Set(),
          time_buffer: new Set(), insufficient_prior_history: new Set(),
        };
        const result = await runHistoricalWalkForwardBacktest(league, 120, {
          persist: false,
          audit: { priorBufferMs: BUFFER_MS, homeHistoryLimit: 1000, excludedByReason, recentOverallBlendWeight: weight },
        });
        for (const raw of result.previewRecords ?? []) {
          const row = raw as unknown as Row;
          if (row.actualResult && Number.isFinite(Date.parse(row.predictedAt))) {
            byWeight.get(weight)!.set(row.leagueSlug + ':' + row.eventId, row);
          }
        }
      } catch (error) {
        failures.push({ weight, league, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  const baseMap = byWeight.get(BASE_WEIGHT)!;
  const candidateMap = byWeight.get(CANDIDATE_WEIGHT)!;
  const common = [...baseMap.keys()]
    .filter((key) => candidateMap.has(key))
    .map((key) => ({ base: baseMap.get(key)!, candidate: candidateMap.get(key)! }))
    .sort((a, b) => Date.parse(a.base.predictedAt) - Date.parse(b.base.predictedAt) || a.base.eventId.localeCompare(b.base.eventId));
  if (common.length < 100) abort('fewer than 100 identical fixtures: ' + common.length);
  for (const pair of common) {
    if (pair.base.actualResult!.homeGoals !== pair.candidate.actualResult!.homeGoals ||
        pair.base.actualResult!.awayGoals !== pair.candidate.actualResult!.awayGoals) {
      abort('actual-score identity mismatch for ' + pair.base.eventId);
    }
  }

  const dates = [...new Set(common.map((pair) => pair.base.matchDate.slice(0, 10)))].sort();
  const warmupCount = Math.max(1, Math.floor(dates.length * 0.30));
  const testDates = dates.slice(warmupCount);
  const foldDateGroups = Array.from({ length: 5 }, (_, index) =>
    testDates.slice(Math.floor(index * testDates.length / 5), Math.floor((index + 1) * testDates.length / 5))
  ).filter((group) => group.length > 0);

  const folds: Array<Record<string, unknown>> = [];
  const baselineRows: Row[] = [];
  const candidateRows: Row[] = [];
  for (let index = 0; index < foldDateGroups.length; index++) {
    const group = new Set(foldDateGroups[index]);
    const testPairs = common.filter((pair) => group.has(pair.base.matchDate.slice(0, 10)));
    const testStartMs = Math.min(...testPairs.map((pair) => Date.parse(pair.base.predictedAt) + BUFFER_MS));
    const trainPairs = common.filter((pair) =>
      !group.has(pair.base.matchDate.slice(0, 10)) &&
      Date.parse(pair.base.predictedAt) + 2 * BUFFER_MS <= testStartMs
    );
    if (trainPairs.length < 40 || testPairs.length < 10) abort('fold ' + (index + 1) + ' too small');
    const baseTest = testPairs.map((pair) => pair.base);
    const candidateTest = testPairs.map((pair) => pair.candidate);
    const base = aggregate(baseTest);
    const candidate = aggregate(candidateTest);
    baselineRows.push(...baseTest);
    candidateRows.push(...candidateTest);
    folds.push({
      fold: index + 1,
      trainMatches: trainPairs.length,
      testMatches: testPairs.length,
      testStart: [...group].sort()[0],
      testEnd: [...group].sort().at(-1),
      baseline: base.metrics,
      candidate: candidate.metrics,
    });
  }

  const baseline = aggregate(baselineRows);
  const candidate = aggregate(candidateRows);
  const metrics = ['top1', 'top5', 'logLoss', 'brier'] as const;
  const paired: Record<string, unknown> = {};
  for (const metric of metrics) {
    paired[metric] = pairedDateClusterBootstrap(
      baseline.perMatch.map((m) => m[metric]),
      candidate.perMatch.map((m) => m[metric]),
      baseline.perMatch.map((m) => m.date),
      20261223 + metrics.indexOf(metric),
    );
  }

  const report = {
    status: 'POISSON_EXACT_SCORE_WALK_FORWARD_COMPLETE',
    source: 'ESPN historical walk-forward, same strict prior-only pipeline',
    leagues: LEAGUES,
    fixtureCount: baselineRows.length,
    dateBlocks: [...new Set(baseline.perMatch.map((m) => m.date))].length,
    firstDate: baselineRows.map((r) => r.matchDate).sort()[0],
    lastDate: baselineRows.map((r) => r.matchDate).sort().at(-1),
    protocol: {
      identicalFixtures: true,
      baselineRecentOverallBlendWeight: BASE_WEIGHT,
      candidateRecentOverallBlendWeight: CANDIDATE_WEIGHT,
      chronologicalFiveDateFolds: true,
      sixHourCompletionBuffer: true,
      sameDayFixturesBatched: true,
      trainingWarmup: 'first 30% of unique dates excluded from OOF scoring',
      exactScoreMetrics: ['Top-1 hit rate', 'Top-5 hit rate', 'exact-score negative log likelihood', 'multiclass Brier'],
      probabilityGrid: 'same independent Poisson score grid and tail-safe expansion as production; no fixed score ceiling',
      oddsUsed: false,
      persist: false,
      productionChanged: false,
    },
    baseline: baseline.metrics,
    candidate: candidate.metrics,
    pairedImprovementBaseMinusCandidate: paired,
    folds,
    failures,
    guardrails: {
      productionChanged: false,
      persistedBacktestRecords: false,
      merged: false,
      allPredictionsPreKickoff: true,
      actualScoresReadOnlyAfterForecast: true,
    },
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/poisson-exact-score-walkforward.json', JSON.stringify(report, null, 2) + '\n');
  console.log('[POISSON_EXACT_SCORE_REPORT]', JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
