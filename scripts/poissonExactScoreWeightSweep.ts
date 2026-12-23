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
  const weights = [0.00, 0.05, 0.10, 0.15, 0.20, 0.25, 0.30, 0.35, 0.40];
  const baselineWeight = 0.40;
  const byWeight = new Map<number, Map<string, Row>>(weights.map((w) => [w, new Map()]));
  const failures: Array<{ weight: number; league: string; error: string }> = [];

  for (const weight of weights) {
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

  const commonKeys = [...byWeight.get(baselineWeight)!.keys()].filter((key) =>
    weights.every((weight) => byWeight.get(weight)!.has(key))
  );
  if (commonKeys.length < 100) abort('fewer than 100 fixtures common to every weight: ' + commonKeys.length);
  const rowsByWeight = new Map<number, Row[]>();
  for (const weight of weights) {
    rowsByWeight.set(weight, commonKeys.map((key) => byWeight.get(weight)!.get(key)!)
      .sort((a, b) => Date.parse(a.predictedAt) - Date.parse(b.predictedAt) || a.eventId.localeCompare(b.eventId)));
  }
  const baselineRows = rowsByWeight.get(baselineWeight)!;
  for (const weight of weights) {
    const rows = rowsByWeight.get(weight)!;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].actualResult!.homeGoals !== baselineRows[i].actualResult!.homeGoals ||
          rows[i].actualResult!.awayGoals !== baselineRows[i].actualResult!.awayGoals) {
        abort('actual-score identity mismatch at weight ' + weight + ', fixture ' + rows[i].eventId);
      }
    }
  }

  const dates = [...new Set(baselineRows.map((r) => r.matchDate.slice(0, 10)))].sort();
  const foldDateGroups = Array.from({ length: 5 }, (_, index) =>
    dates.slice(Math.floor(index * dates.length / 5), Math.floor((index + 1) * dates.length / 5))
  ).filter((group) => group.length > 0);

  const baseline = aggregate(baselineRows);
  const baselineByMetric = baseline.metrics;
  const results = weights.map((weight) => {
    const rows = rowsByWeight.get(weight)!;
    const candidate = aggregate(rows);
    const paired: Record<string, unknown> = {};
    for (const metric of ['top1', 'top5', 'logLoss', 'brier'] as const) {
      paired[metric] = pairedDateClusterBootstrap(
        baseline.perMatch.map((m) => m[metric]),
        candidate.perMatch.map((m) => m[metric]),
        baseline.perMatch.map((m) => m.date),
        20261223 + weights.indexOf(weight) * 11 + ['top1', 'top5', 'logLoss', 'brier'].indexOf(metric),
      );
    }
    return { weight, metrics: candidate.metrics, deltaVsOriginal: {
      top1: candidate.metrics.top1 - baselineByMetric.top1,
      top5: candidate.metrics.top5 - baselineByMetric.top5,
      logLoss: candidate.metrics.logLoss - baselineByMetric.logLoss,
      brier: candidate.metrics.brier - baselineByMetric.brier,
    }, pairedDateClusterBootstrapBaselineMinusCandidate: paired };
  });

  const folds = foldDateGroups.map((group, index) => {
    const ids = new Set(group);
    const foldRows = baselineRows.filter((r) => ids.has(r.matchDate.slice(0, 10)));
    const foldBase = aggregate(foldRows);
    const perWeight = weights.map((weight) => {
      const selected = rowsByWeight.get(weight)!.filter((r) => ids.has(r.matchDate.slice(0, 10)));
      return { weight, metrics: aggregate(selected).metrics };
    });
    return { fold: index + 1, testMatches: foldRows.length, startDate: group[0], endDate: group[group.length - 1],
      originalWeight: foldBase.metrics, allWeights: perWeight };
  });

  const report = {
    status: 'POISSON_EXACT_SCORE_WEIGHT_SWEEP_COMPLETE',
    source: 'ESPN historical walk-forward, strict prior-only reconstruction',
    leagues: LEAGUES,
    weights,
    originalProductionWeight: baselineWeight,
    fixtureCount: baselineRows.length,
    dateBlocks: dates.length,
    firstDate: baselineRows.map((r) => r.matchDate).sort()[0],
    lastDate: baselineRows.map((r) => r.matchDate).sort().at(-1),
    protocol: {
      identicalFixturesAcrossAllWeights: true,
      fiveChronologicalReportingFolds: true,
      sixHourCompletionBuffer: true,
      sameDayFixturesBatched: true,
      eachFixtureUsesOnlyPriorMatches: true,
      noOdds: true,
      persist: false,
      productionChanged: false,
      metrics: ['Exact Score Top-1', 'Top-5', 'negative log likelihood', 'multiclass Brier'],
      bootstrap: 'paired date-cluster, 5000 resamples, 95% percentile interval',
    },
    original: baseline.metrics,
    results,
    folds,
    failures,
    guardrails: { productionChanged: false, persistedBacktestRecords: false, merged: false },
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/poisson-exact-score-weight-sweep.json', JSON.stringify(report, null, 2) + '\\n');
  console.log('[POISSON_EXACT_SCORE_WEIGHT_SWEEP_REPORT]', JSON.stringify(report, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
