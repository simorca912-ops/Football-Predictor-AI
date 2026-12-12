/**
 * Research-only exact-score probability utilities.
 *
 * This module is deliberately not imported by production prediction paths.
 * It creates a finite score grid with an explicit overflow bucket so the
 * returned categorical distribution retains total probability mass.
 */
export interface ScorelineProbability {
  homeGoals: number;
  awayGoals: number;
  probability: number;
}

export interface ScorelineDistribution {
  scores: ScorelineProbability[];
  maxHomeGoals: number;
  maxAwayGoals: number;
  overflowProbability: number;
  totalProbability: number;
}

export interface ExactScoreMetrics {
  brier: number;
  logLoss: number;
  top1: boolean;
  top3: boolean;
  top5: boolean;
  actualProbability: number;
  overflowObserved: boolean;
}

export type ExactScoreCandidate = 'A' | 'B' | 'C' | 'D';

export interface ExactScoreLambdaArchive {
  baselinePoisson?: { lambdaHome: number; lambdaAway: number };
  rawAdjustedPoisson?: { lambdaHome: number; lambdaAway: number };
  researchShadow?: { lambdaC?: { home: number; away: number } };
}

/**
 * Resolve only the lambdas explicitly archived for a candidate.
 * D currently shares C's scoreline distribution because D calibrates markets only.
 * Missing values fail closed; market probabilities are never inverted to guess lambdas.
 */
export function resolveExactScoreLambdas(
  archive: ExactScoreLambdaArchive,
  candidate: ExactScoreCandidate,
): { home: number; away: number } {
  const source = candidate === 'A'
    ? archive.baselinePoisson
    : candidate === 'B'
      ? archive.rawAdjustedPoisson
      : archive.researchShadow?.lambdaC;
  const home = candidate === 'A' || candidate === 'B'
    ? (source as { lambdaHome: number; lambdaAway: number } | undefined)?.lambdaHome
    : (source as { home: number; away: number } | undefined)?.home;
  const away = candidate === 'A' || candidate === 'B'
    ? (source as { lambdaHome: number; lambdaAway: number } | undefined)?.lambdaAway
    : (source as { home: number; away: number } | undefined)?.away;
  if (!Number.isFinite(home) || !Number.isFinite(away) ||
      (home as number) <= 0 || (away as number) <= 0 ||
      (home as number) > 50 || (away as number) > 50) {
    throw new Error(`Missing or invalid archived exact-score lambdas for candidate ${candidate}.`);
  }
  return { home: home as number, away: away as number };
}

function poissonProbabilities(lambda: number, tailTolerance: number): number[] {
  if (!Number.isFinite(lambda) || lambda < 0 || lambda > 50) {
    throw new Error('Expected goals must be finite and between 0 and 50.');
  }
  if (!Number.isFinite(tailTolerance) || tailTolerance <= 0 || tailTolerance >= 0.01) {
    throw new Error('Tail tolerance must be greater than 0 and less than 0.01.');
  }
  const values = [Math.exp(-lambda)];
  let cumulative = values[0];
  for (let goals = 1; 1 - cumulative > tailTolerance; goals++) {
    if (goals > 200) throw new Error('Could not bound Poisson tail within 200 goals.');
    values.push(values[goals - 1] * lambda / goals);
    cumulative += values[goals];
  }
  return values;
}

export function buildExactScoreDistribution(
  lambdaHome: number,
  lambdaAway: number,
  tailTolerance = 1e-10,
): ScorelineDistribution {
  const home = poissonProbabilities(lambdaHome, tailTolerance);
  const away = poissonProbabilities(lambdaAway, tailTolerance);
  const scores: ScorelineProbability[] = [];
  let gridMass = 0;
  for (let h = 0; h < home.length; h++) {
    for (let a = 0; a < away.length; a++) {
      const probability = home[h] * away[a];
      scores.push({ homeGoals: h, awayGoals: a, probability });
      gridMass += probability;
    }
  }
  const overflowProbability = Math.max(0, 1 - gridMass);
  return {
    scores,
    maxHomeGoals: home.length - 1,
    maxAwayGoals: away.length - 1,
    overflowProbability,
    totalProbability: gridMass + overflowProbability,
  };
}

export function evaluateExactScoreDistribution(
  distribution: ScorelineDistribution,
  actualHomeGoals: number,
  actualAwayGoals: number,
): ExactScoreMetrics {
  if (!Number.isInteger(actualHomeGoals) || actualHomeGoals < 0 ||
      !Number.isInteger(actualAwayGoals) || actualAwayGoals < 0) {
    throw new Error('Actual score must contain non-negative integers.');
  }
  const actual = distribution.scores.find((item) =>
    item.homeGoals === actualHomeGoals && item.awayGoals === actualAwayGoals);
  const overflowObserved = !actual;
  const actualProbability = actual?.probability ?? distribution.overflowProbability;
  let brier = 0;
  for (const item of distribution.scores) {
    const target = item.homeGoals === actualHomeGoals && item.awayGoals === actualAwayGoals ? 1 : 0;
    brier += (item.probability - target) ** 2;
  }
  const overflowTarget = overflowObserved ? 1 : 0;
  brier += (distribution.overflowProbability - overflowTarget) ** 2;
  const ranked = [...distribution.scores].sort((a, b) => b.probability - a.probability);
  const rank = ranked.findIndex((item) =>
    item.homeGoals === actualHomeGoals && item.awayGoals === actualAwayGoals);
  return {
    brier,
    logLoss: -Math.log(Math.max(1e-15, actualProbability)),
    top1: rank >= 0 && rank < 1,
    top3: rank >= 0 && rank < 3,
    top5: rank >= 0 && rank < 5,
    actualProbability,
    overflowObserved,
  };
}

/**
 * Scoreline calibration candidate E is intentionally not implemented here.
 * It must be trained walk-forward from archived pre-kickoff distributions,
 * with date-grouped holdouts and minimum sample gates before it is evaluated.
 */
