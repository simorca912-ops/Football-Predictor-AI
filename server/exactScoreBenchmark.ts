import {
  buildExactScoreDistribution,
  evaluateExactScoreDistribution,
  type ExactScoreCandidate,
  type ExactScoreMetrics,
} from './exactScoreStudy.ts';

export interface ExactScorePredictionRow {
  id: string;
  leagueSlug: string;
  eventId: string;
  kickoffAt: string;
  predictedAt: string;
  baselinePoisson: { lambdaHome: number; lambdaAway: number };
  rawAdjustedPoisson: { lambdaHome: number; lambdaAway: number };
  researchShadow?: {
    kickoffAt: string;
    predictedAt: string;
    lambdaB: { home: number; away: number };
    lambdaC: { home: number; away: number };
  };
}

export interface ExactScoreResultRow {
  id: string;
  leagueSlug: string;
  eventId: string;
  kickoffAt: string;
  status: string;
  homeScore: number | null;
  awayScore: number | null;
  completedAt: string | null;
}

export interface ExactScoreCandidateSummary {
  candidate: ExactScoreCandidate;
  sampleCount: number;
  brierMean: number;
  logLossMean: number;
  top1Rate: number;
  top3Rate: number;
  top5Rate: number;
  overflowObservedRate: number;
}

export interface ExactScoreBenchmarkReport {
  pairedFixtureCount: number;
  excludedPredictionCount: number;
  excludedResultCount: number;
  candidates: Record<ExactScoreCandidate, ExactScoreCandidateSummary>;
  dIsIdenticalToC: true;
}

function validLambda(home: number, away: number): boolean {
  return Number.isFinite(home) && Number.isFinite(away) &&
    home > 0 && away > 0 && home <= 50 && away <= 50;
}

function validShadowSnapshot(row: ExactScorePredictionRow): boolean {
  const shadow = row.researchShadow;
  const kickoff = Date.parse(row.kickoffAt);
  const shadowPrediction = shadow ? Date.parse(shadow.predictedAt) : NaN;
  return Boolean(shadow &&
    shadow.kickoffAt === row.kickoffAt &&
    Number.isFinite(kickoff) &&
    Number.isFinite(shadowPrediction) &&
    shadowPrediction < kickoff);
}

function candidateLambdas(
  row: ExactScorePredictionRow,
  candidate: ExactScoreCandidate,
): { home: number; away: number } | null {
  if (candidate === 'A') {
    return validLambda(row.baselinePoisson.lambdaHome, row.baselinePoisson.lambdaAway)
      ? { home: row.baselinePoisson.lambdaHome, away: row.baselinePoisson.lambdaAway } : null;
  }
  const shadow = row.researchShadow;
  if (!validShadowSnapshot(row) || !shadow) return null;
  const lambda = candidate === 'B' ? shadow.lambdaB : shadow.lambdaC;
  return validLambda(lambda.home, lambda.away) ? lambda : null;
}

/**
 * Paired, fail-closed historical/prospective comparator.
 * A fixture is included only if every candidate can be scored from its own
 * immutable pre-kickoff lambdas and one identity-matched verified final result.
 */
export function compareExactScoreCandidates(
  predictions: ExactScorePredictionRow[],
  results: ExactScoreResultRow[],
): ExactScoreBenchmarkReport {
  const resultById = new Map<string, ExactScoreResultRow>();
  for (const result of results) {
    if (!resultById.has(result.id)) resultById.set(result.id, result);
  }

  const totals: Record<ExactScoreCandidate, {
    brier: number; logLoss: number; top1: number; top3: number; top5: number; overflow: number;
  }> = {
    A: { brier: 0, logLoss: 0, top1: 0, top3: 0, top5: 0, overflow: 0 },
    B: { brier: 0, logLoss: 0, top1: 0, top3: 0, top5: 0, overflow: 0 },
    C: { brier: 0, logLoss: 0, top1: 0, top3: 0, top5: 0, overflow: 0 },
    D: { brier: 0, logLoss: 0, top1: 0, top3: 0, top5: 0, overflow: 0 },
  };
  const candidates: ExactScoreCandidate[] = ['A', 'B', 'C', 'D'];
  let pairedFixtureCount = 0;
  let excludedPredictionCount = 0;
  const usedResultIds = new Set<string>();
  const seenPredictionIds = new Set<string>();

  for (const prediction of predictions) {
    if (seenPredictionIds.has(prediction.id)) {
      excludedPredictionCount++;
      continue;
    }
    seenPredictionIds.add(prediction.id);
    const kickoff = Date.parse(prediction.kickoffAt);
    const predictedAt = Date.parse(prediction.predictedAt);
    const result = resultById.get(prediction.id);
    const completedAt = result?.completedAt ? Date.parse(result.completedAt) : NaN;
    const identityMatches = Boolean(result &&
      result.id === prediction.id &&
      result.eventId === prediction.eventId &&
      result.leagueSlug === prediction.leagueSlug &&
      result.kickoffAt === prediction.kickoffAt);
    if (!identityMatches || result?.status !== 'completed' ||
        !Number.isInteger(result.homeScore) || !Number.isInteger(result.awayScore) ||
        (result.homeScore as number) < 0 || (result.awayScore as number) < 0 ||
        !Number.isFinite(kickoff) || !Number.isFinite(predictedAt) || predictedAt >= kickoff ||
        !Number.isFinite(completedAt) || completedAt < kickoff ||
        candidates.some((candidate) => !candidateLambdas(prediction, candidate))) {
      excludedPredictionCount++;
      continue;
    }

    const candidateMetrics = {} as Record<ExactScoreCandidate, ExactScoreMetrics>;
    for (const candidate of candidates) {
      const lambda = candidateLambdas(prediction, candidate)!;
      const distribution = buildExactScoreDistribution(lambda.home, lambda.away);
      candidateMetrics[candidate] = evaluateExactScoreDistribution(
        distribution, result!.homeScore as number, result!.awayScore as number,
      );
    }
    // D is currently a market-only calibration layer. Guard the architectural invariant.
    if (candidateMetrics.C.brier !== candidateMetrics.D.brier ||
        candidateMetrics.C.logLoss !== candidateMetrics.D.logLoss) {
      throw new Error('D exact-score distribution must remain identical to C until scoreline calibration exists.');
    }
    for (const candidate of candidates) {
      const metric = candidateMetrics[candidate];
      const total = totals[candidate];
      total.brier += metric.brier;
      total.logLoss += metric.logLoss;
      total.top1 += Number(metric.top1);
      total.top3 += Number(metric.top3);
      total.top5 += Number(metric.top5);
      total.overflow += Number(metric.overflowObserved);
    }
    pairedFixtureCount++;
    usedResultIds.add(result!.id);
  }

  const summaries = {} as Record<ExactScoreCandidate, ExactScoreCandidateSummary>;
  for (const candidate of candidates) {
    const total = totals[candidate];
    const n = pairedFixtureCount;
    summaries[candidate] = {
      candidate,
      sampleCount: n,
      brierMean: n ? total.brier / n : 0,
      logLossMean: n ? total.logLoss / n : 0,
      top1Rate: n ? total.top1 / n : 0,
      top3Rate: n ? total.top3 / n : 0,
      top5Rate: n ? total.top5 / n : 0,
      overflowObservedRate: n ? total.overflow / n : 0,
    };
  }

  return {
    pairedFixtureCount,
    excludedPredictionCount,
    excludedResultCount: results.filter((result) => !usedResultIds.has(result.id)).length,
    candidates: summaries,
    dIsIdenticalToC: true,
  };
}
