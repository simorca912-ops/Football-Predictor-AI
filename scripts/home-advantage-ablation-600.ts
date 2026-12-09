import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';

const TARGET_MATCHES = 600;
const PER_LEAGUE_LIMIT = 20;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const LEAGUES = [
  'eng.1', 'eng.2', 'eng.3', 'eng.4', 'esp.1', 'esp.2', 'ita.1', 'ita.2',
  'ger.1', 'ger.2', 'fra.1', 'fra.2', 'ned.1', 'por.1', 'tur.1', 'sco.1',
  'bel.1', 'aut.1', 'sui.1', 'gre.1', 'usa.1', 'mex.1', 'bra.1', 'arg.1',
  'aus.1', 'jpn.1', 'kor.1', 'den.1', 'nor.1', 'swe.1', 'uefa.champions',
  'uefa.europa', 'uefa.europa.conf', 'ksa.1',
] as const;

type Outcome = '1' | 'X' | '2';
type Prediction = {
  lambdaHome: number;
  lambdaAway: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over25Prob: number;
  bttsYesProb: number;
};
type PairedRow = {
  fixtureId: string;
  eventId: string;
  leagueSlug: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  matchDate: string;
  predictionDate: string;
  actual: { homeGoals: number; awayGoals: number; outcome: Outcome; totalGoals: number; btts: boolean };
  A: Prediction;
  B: Prediction;
};

function stratifiedSelect<T extends { leagueSlug: string; matchDate: string; eventId: string }>(rows: T[], target: number): T[] {
  const byLeague = new Map<string, T[]>();
  for (const row of rows) {
    const group = byLeague.get(row.leagueSlug) ?? [];
    group.push(row);
    byLeague.set(row.leagueSlug, group);
  }
  const groups = [...byLeague.entries()].map(([league, items]) => ({
    league,
    items: items.slice().sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.eventId.localeCompare(b.eventId)),
    quota: Math.floor(target * items.length / rows.length),
    remainder: (target * items.length) % rows.length,
  }));
  let assigned = groups.reduce((sum, group) => sum + group.quota, 0);
  groups.sort((a, b) => b.remainder - a.remainder || a.league.localeCompare(b.league));
  for (let i = 0; assigned < target; i = (i + 1) % groups.length, assigned++) groups[i].quota++;
  const selected: T[] = [];
  for (const group of groups) {
    const n = group.items.length;
    for (let i = 0; i < group.quota; i++) {
      const index = Math.min(n - 1, Math.floor((i + 0.5) * n / group.quota));
      selected.push(group.items[index]);
    }
  }
  return selected.sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.eventId.localeCompare(b.eventId));
}

function safeProb(pct: number): number {
  return Math.max(1e-9, Math.min(1 - 1e-9, pct / 100));
}
function classProbabilities(p: Prediction): [number, number, number] {
  return [safeProb(p.homeWinProb), safeProb(p.drawProb), safeProb(p.awayWinProb)];
}
function actualIndex(outcome: Outcome): number {
  return outcome === '1' ? 0 : outcome === 'X' ? 1 : 2;
}
function argmax(values: number[]): number {
  return values.reduce((best, value, index) => value > values[best] ? index : best, 0);
}
function metricValues(row: PairedRow, side: 'A' | 'B'): Record<string, number> {
  const p = row[side];
  const probs = classProbabilities(p);
  const actual = actualIndex(row.actual.outcome);
  const oneHot = probs.map((_, index) => index === actual ? 1 : 0);
  const binary = (probability: number, outcome: boolean) => {
    const q = safeProb(probability);
    const y = outcome ? 1 : 0;
    return { brier: (q - y) ** 2, logLoss: -(y ? Math.log(q) : Math.log(1 - q)) };
  };
  const home = binary(p.homeWinProb, row.actual.outcome === '1');
  const draw = binary(p.drawProb, row.actual.outcome === 'X');
  const away = binary(p.awayWinProb, row.actual.outcome === '2');
  const over = binary(p.over25Prob, row.actual.totalGoals >= 3);
  const btts = binary(p.bttsYesProb, row.actual.btts);
  return {
    accuracy: argmax(probs) === actual ? 1 : 0,
    multiclassBrier: probs.reduce((sum, value, index) => sum + (value - oneHot[index]) ** 2, 0) / 3,
    multiclassLogLoss: -Math.log(probs[actual]),
    homeWinBrier: home.brier, homeWinLogLoss: home.logLoss,
    drawBrier: draw.brier, drawLogLoss: draw.logLoss,
    awayWinBrier: away.brier, awayWinLogLoss: away.logLoss,
    over25Brier: over.brier, over25LogLoss: over.logLoss,
    bttsBrier: btts.brier, bttsLogLoss: btts.logLoss,
  };
}
function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function bootstrapDifference(a: number[], b: number[], seed: number, samples = 10000) {
  const random = seededRandom(seed);
  const diffs = new Array<number>(samples);
  for (let iteration = 0; iteration < samples; iteration++) {
    let sumA = 0;
    let sumB = 0;
    for (let i = 0; i < a.length; i++) {
      const index = Math.floor(random() * a.length);
      sumA += a[index];
      sumB += b[index];
    }
    diffs[iteration] = sumB / a.length - sumA / a.length;
  }
  diffs.sort((x, y) => x - y);
  return {
    differenceBMinusA: Number((mean(b) - mean(a)).toFixed(6)),
    ci95: [Number(diffs[Math.floor(samples * 0.025)].toFixed(6)), Number(diffs[Math.floor(samples * 0.975)].toFixed(6))],
    bootstrapSamples: samples,
  };
}

async function main() {
  const pairedPool: PairedRow[] = [];
  const leagueAudit: Array<{ league: string; aCount: number; bCount: number; pairedCount: number }> = [];

  for (const leagueSlug of LEAGUES) {
    console.log(`[A/B] ${leagueSlug}: running A (original) ...`);
    const auditA = Object.fromEntries(['delayed', 'incomplete', 'invalid_date', 'time_buffer', 'insufficient_prior_history'].map((key) => [key, new Set<string>()])) as Record<string, Set<string>>;
    const resultA = await runHistoricalWalkForwardBacktest(leagueSlug, PER_LEAGUE_LIMIT, {
      persist: false,
      homeAdvantageEnabled: true,
      audit: { priorBufferMs: SIX_HOURS_MS, homeHistoryLimit: 1000, excludedByReason: auditA },
    });
    console.log(`[A/B] ${leagueSlug}: running B (venue-results bonus disabled) ...`);
    const auditB = Object.fromEntries(['delayed', 'incomplete', 'invalid_date', 'time_buffer', 'insufficient_prior_history'].map((key) => [key, new Set<string>()])) as Record<string, Set<string>>;
    const resultB = await runHistoricalWalkForwardBacktest(leagueSlug, PER_LEAGUE_LIMIT, {
      persist: false,
      homeAdvantageEnabled: false,
      audit: { priorBufferMs: SIX_HOURS_MS, homeHistoryLimit: 1000, excludedByReason: auditB },
    });

    const rowsA = resultA.previewRecords ?? [];
    const rowsB = resultB.previewRecords ?? [];
    const mapB = new Map(rowsB.map((row) => [row.eventId, row]));
    const mapA = new Map(rowsA.map((row) => [row.eventId, row]));
    const idsA = [...mapA.keys()].sort();
    const idsB = [...mapB.keys()].sort();
    assert.deepEqual(idsA, idsB, `A/B fixture mismatch in ${leagueSlug}; refusing to compare different match cohorts.`);

    let pairedCount = 0;
    for (const recordA of rowsA) {
      const recordB = mapB.get(recordA.eventId);
      if (!recordB || !recordA.actualResult || !recordB.actualResult) continue;
      assert.equal(recordA.actualResult.outcome, recordB.actualResult.outcome, `actual result mismatch for ${recordA.eventId}`);
      assert.equal(recordA.matchDate, recordB.matchDate, `kickoff mismatch for ${recordA.eventId}`);
      assert.equal(recordA.predictedAt, recordB.predictedAt, `as-of cutoff mismatch for ${recordA.eventId}`);
      const a = recordA.baselinePoisson;
      const b = recordB.baselinePoisson;
      pairedPool.push({
        fixtureId: recordA.id,
        eventId: recordA.eventId,
        leagueSlug,
        leagueName: recordA.leagueNameEn,
        homeTeam: recordA.homeTeamNameEn,
        awayTeam: recordA.awayTeamNameEn,
        matchDate: recordA.matchDate,
        predictionDate: recordA.predictedAt,
        actual: {
          homeGoals: recordA.actualResult.homeGoals,
          awayGoals: recordA.actualResult.awayGoals,
          outcome: recordA.actualResult.outcome,
          totalGoals: recordA.actualResult.totalGoals,
          btts: recordA.actualResult.btts,
        },
        A: {
          lambdaHome: a.lambdaHome, lambdaAway: a.lambdaAway,
          homeWinProb: a.homeWinProb, drawProb: a.drawProb, awayWinProb: a.awayWinProb,
          over25Prob: a.over25Prob, bttsYesProb: a.bttsYesProb,
        },
        B: {
          lambdaHome: b.lambdaHome, lambdaAway: b.lambdaAway,
          homeWinProb: b.homeWinProb, drawProb: b.drawProb, awayWinProb: b.awayWinProb,
          over25Prob: b.over25Prob, bttsYesProb: b.bttsYesProb,
        },
      });
      pairedCount++;
    }
    leagueAudit.push({ league: leagueSlug, aCount: rowsA.length, bCount: rowsB.length, pairedCount });
  }

  if (pairedPool.length < TARGET_MATCHES) {
    throw new Error(`Insufficient paired fixtures: ${pairedPool.length}; expected at least ${TARGET_MATCHES}. No reduced-sample result will be reported.`);
  }
  const selected = stratifiedSelect(pairedPool, TARGET_MATCHES);
  assert.equal(selected.length, TARGET_MATCHES);
  assert.equal(new Set(selected.map((row) => row.eventId)).size, TARGET_MATCHES, 'duplicate fixture IDs in selected cohort');

  const metricKeys = Object.keys(metricValues(selected[0], 'A'));
  const metrics: Record<string, unknown> = {};
  for ( (constKey of metricKeys) ) {}
  for (let index = 0; index < metricKeys.length; index++) {
    const key = metricKeys[index];
    const valuesA = selected.map((row) => metricValues(row, 'A')[key]);
    const valuesB = selected.map((row) => metricValues(row, 'B')[key]);
    metrics[key] = {
      A: Number(mean(valuesA).toFixed(6)),
      B: Number(mean(valuesB).toFixed(6)),
      pairedBootstrap: bootstrapDifference(valuesA, valuesB, 20261209 + index),
    };
  }

  const changed = selected.filter((row) =>
    Math.abs(row.A.homeWinProb - row.B.homeWinProb) > 0.001 ||
    Math.abs(row.A.drawProb - row.B.drawProb) > 0.001 ||
    Math.abs(row.A.awayWinProb - row.B.awayWinProb) > 0.001
  );
  const topPickChanges = selected.filter((row) =>
    argmax(classProbabilities(row.A)) !== argmax(classProbabilities(row.B))
  ).length;
  const report = {
    metadata: {
      status: 'HOME_ADVANTAGE_ABLATION_600_COMPLETE',
      generatedAt: new Date().toISOString(),
      targetMatches: TARGET_MATCHES,
      pairedMatches: selected.length,
      source: 'ESPN historical schedules/results via strict walk-forward runner',
      predictionCutoffHours: 6,
      noProductionWrites: true,
      productionCodeDefaultUnchanged: true,
      cohortSelection: 'same A/B event IDs within each league, then same proportional-stratified 600-fixture selection',
      homeAdvantageDefinition: 'Only the bounded venue-results multipliers in computeTeamStrengths: seasonVenueRecordMultiplier (±2.5%) and unbeatenHomeBonus (+1% for an unbeaten home record). B sets these multipliers to 1. Venue-specific goals/xG inputs, league home/away scoring baselines, form, rank, shrinkage, and Poisson matrix remain unchanged.',
      sha256: createHash('sha256').update(JSON.stringify(selected)).digest('hex'),
      changed1X2ProbabilityMatches: changed.length,
      topPickChangedMatches: topPickChanges,
      leagueAudit,
    },
    metrics,
    matches: selected,
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/home-advantage-ablation-600.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ metadata: report.metadata, metrics: report.metrics }, null, 2));
}
main().catch((error) => {
  console.error('[A/B] FAILED:', error);
  process.exitCode = 1;
});
