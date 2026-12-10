import type { BacktestPredictionRecord, CorrectScorePrediction, DixonColesMarketModel, DixonColesMarketProbabilities } from './types.ts';
import { BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS, isEligibleCompletedPriorFixture } from './backtestAsOf.ts';
import { poissonTailSafeMaxGoals } from './poisson.ts';

export interface DixonColesTrainingSample {
  lambdaHome: number;
  lambdaAway: number;
  homeGoals: number;
  awayGoals: number;
}

export const DIXON_COLES_MIN_SAMPLE = 60;
export const DIXON_COLES_MIN_LOW_SCORE_SAMPLE = 20;

/**
 * Select only genuinely pre-kickoff, completed predictions from the same league.
 * A conservative completion buffer prevents a recently finished match from
 * entering training before its final result would reliably have been available.
 * Invalid timestamps and post-kickoff predictions fail closed.
 */
export function selectDixonColesTrainingSamples(
  records: readonly BacktestPredictionRecord[],
  leagueSlug: string,
  targetKickoffMs: number,
  bufferMs = BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS
): DixonColesTrainingSample[] {
  if (!Number.isFinite(targetKickoffMs) || !leagueSlug) return [];

  return records.flatMap((record) => {
    if (
      record.recordOrigin !== 'pre_kickoff_saved' ||
      record.status !== 'completed' ||
      !record.actualResult ||
      record.leagueSlug !== leagueSlug
    ) return [];

    const fixtureKickoffMs = Date.parse(record.matchDate);
    const predictedAtMs = Date.parse(record.predictedAt);
    const resultFetchedAtMs = Date.parse(record.actualResult.fetchedAt);
    if (
      !Number.isFinite(predictedAtMs) ||
      predictedAtMs >= fixtureKickoffMs ||
      !Number.isFinite(resultFetchedAtMs) ||
      resultFetchedAtMs > targetKickoffMs ||
      !isEligibleCompletedPriorFixture(
        fixtureKickoffMs,
        targetKickoffMs,
        true,
        '',
        bufferMs
      )
    ) return [];

    const sample = {
      lambdaHome: record.adjustedPoisson.lambdaHome,
      lambdaAway: record.adjustedPoisson.lambdaAway,
      homeGoals: record.actualResult.homeGoals,
      awayGoals: record.actualResult.awayGoals,
    };
    return validSample(sample) ? [sample] : [];
  });
}

/**
 * Offline-only selector for retrospective walk-forward research.
 *
 * Historical backfill records have an actualResult.fetchedAt timestamp from the
 * present-day backfill operation, not from the historical final whistle. Do not
 * use that timestamp to simulate historical availability. Instead, require the
 * record's own prediction to predate its fixture and conservatively model the
 * result as available six hours after that fixture's kickoff.
 *
 * This selector must never be used by live production inference. Live inference
 * continues to use selectDixonColesTrainingSamples and its observed result fetch time.
 */
export function selectHistoricalDixonColesTrainingSamples(
  records: readonly BacktestPredictionRecord[],
  leagueSlug: string,
  targetKickoffMs: number,
  targetEventId?: string,
  bufferMs = BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS
): DixonColesTrainingSample[] {
  if (!Number.isFinite(targetKickoffMs) || !leagueSlug) return [];

  return records.flatMap((record) => {
    if (
      record.recordOrigin !== 'historical_walk_forward' ||
      record.status !== 'completed' ||
      !record.actualResult ||
      record.leagueSlug !== leagueSlug ||
      (targetEventId !== undefined && record.eventId === targetEventId)
    ) return [];

    const fixtureKickoffMs = Date.parse(record.matchDate);
    const predictedAtMs = Date.parse(record.predictedAt);
    if (
      !Number.isFinite(fixtureKickoffMs) ||
      !Number.isFinite(predictedAtMs) ||
      predictedAtMs >= fixtureKickoffMs ||
      fixtureKickoffMs + bufferMs > targetKickoffMs
    ) return [];

    const sample = {
      lambdaHome: record.adjustedPoisson.lambdaHome,
      lambdaAway: record.adjustedPoisson.lambdaAway,
      homeGoals: record.actualResult.homeGoals,
      awayGoals: record.actualResult.awayGoals,
    };
    return validSample(sample) ? [sample] : [];
  });
}

export function dixonColesTau(homeGoals: number, awayGoals: number, lambdaHome: number, lambdaAway: number, rho: number): number {
  if (homeGoals === 0 && awayGoals === 0) return 1 - lambdaHome * lambdaAway * rho;
  if (homeGoals === 0 && awayGoals === 1) return 1 + lambdaHome * rho;
  if (homeGoals === 1 && awayGoals === 0) return 1 + lambdaAway * rho;
  if (homeGoals === 1 && awayGoals === 1) return 1 - rho;
  return 1;
}

function validSample(sample: DixonColesTrainingSample): boolean {
  return Number.isFinite(sample.lambdaHome) && sample.lambdaHome > 0 &&
    Number.isFinite(sample.lambdaAway) && sample.lambdaAway > 0 &&
    Number.isInteger(sample.homeGoals) && sample.homeGoals >= 0 &&
    Number.isInteger(sample.awayGoals) && sample.awayGoals >= 0;
}

export function estimateDixonColesRho(
  input: DixonColesTrainingSample[],
  currentLambdaHome: number,
  currentLambdaAway: number,
  minSample = DIXON_COLES_MIN_SAMPLE
): { rho: number; sampleSize: number; lowScoreSampleSize: number } | null {
  if (!Number.isFinite(currentLambdaHome) || currentLambdaHome <= 0 ||
      !Number.isFinite(currentLambdaAway) || currentLambdaAway <= 0) return null;

  const samples = input.filter(validSample);
  const lowScoreSamples = samples.filter(s => s.homeGoals <= 1 && s.awayGoals <= 1);
  if (samples.length < minSample || lowScoreSamples.length < DIXON_COLES_MIN_LOW_SCORE_SAMPLE) return null;

  const maxHome = Math.max(currentLambdaHome, ...samples.map(s => s.lambdaHome));
  const maxAway = Math.max(currentLambdaAway, ...samples.map(s => s.lambdaAway));
  const maxProduct = Math.max(currentLambdaHome * currentLambdaAway, ...samples.map(s => s.lambdaHome * s.lambdaAway));
  const minRho = Math.max(-0.15, -0.95 / maxHome, -0.95 / maxAway);
  const maxRho = Math.min(0.15, 0.95 / maxProduct);
  if (!(minRho < maxRho)) return null;

  let bestRho = 0;
  let bestLogLikelihood = Number.NEGATIVE_INFINITY;
  const steps = 1200;
  for (let i = 0; i <= steps; i += 1) {
    const rho = minRho + ((maxRho - minRho) * i) / steps;
    let logLikelihood = 0;
    let valid = true;
    for (const sample of lowScoreSamples) {
      const tau = dixonColesTau(sample.homeGoals, sample.awayGoals, sample.lambdaHome, sample.lambdaAway, rho);
      if (!Number.isFinite(tau) || tau <= 0) {
        valid = false;
        break;
      }
      logLikelihood += Math.log(tau);
    }
    if (valid && logLikelihood > bestLogLikelihood) {
      bestLogLikelihood = logLikelihood;
      bestRho = rho;
    }
  }

  // Shrink noisy league estimates toward the independent-Poisson baseline.
  const shrinkage = samples.length / (samples.length + 100);
  const rho = Number((bestRho * shrinkage).toFixed(5));
  if (!Number.isFinite(rho) || Math.abs(rho) < 0.0005) return null;
  return { rho, sampleSize: samples.length, lowScoreSampleSize: lowScoreSamples.length };
}

function poissonPmf(goals: number, lambda: number): number {
  if (lambda === 0) return goals === 0 ? 1 : 0;
  let factorial = 1;
  for (let i = 2; i <= goals; i += 1) factorial *= i;
  return Math.exp(-lambda) * Math.pow(lambda, goals) / factorial;
}

interface DixonColesScoreCell {
  homeGoals: number;
  awayGoals: number;
  probability: number;
}

function buildDixonColesScoreGrid(
  lambdaHome: number,
  lambdaAway: number,
  rho: number,
  maxGoals = 18
): { cells: DixonColesScoreCell[]; totalMass: number } | null {
  if (!Number.isFinite(lambdaHome) || lambdaHome <= 0 ||
      !Number.isFinite(lambdaAway) || lambdaAway <= 0 ||
      !Number.isFinite(rho) || Math.abs(rho) > 0.15 ||
      !Number.isInteger(maxGoals) || maxGoals < 0) return null;
  // Keep the legacy grid argument as a minimum and expand to the negligible-tail
  // threshold so the enhanced market panel has no fixed full-time score ceiling.
  const effectiveMaxGoals = Math.max(
    maxGoals,
    poissonTailSafeMaxGoals(lambdaHome),
    poissonTailSafeMaxGoals(lambdaAway)
  );
  const tauChecks = [
    dixonColesTau(0, 0, lambdaHome, lambdaAway, rho),
    dixonColesTau(0, 1, lambdaHome, lambdaAway, rho),
    dixonColesTau(1, 0, lambdaHome, lambdaAway, rho),
    dixonColesTau(1, 1, lambdaHome, lambdaAway, rho),
  ];
  if (tauChecks.some(tau => !Number.isFinite(tau) || tau <= 0)) return null;

  const cells: DixonColesScoreCell[] = [];
  let totalMass = 0;
  for (let homeGoals = 0; homeGoals <= effectiveMaxGoals; homeGoals += 1) {
    const homeP = poissonPmf(homeGoals, lambdaHome);
    for (let awayGoals = 0; awayGoals <= effectiveMaxGoals; awayGoals += 1) {
      const probability = homeP * poissonPmf(awayGoals, lambdaAway) *
        dixonColesTau(homeGoals, awayGoals, lambdaHome, lambdaAway, rho);
      if (!Number.isFinite(probability) || probability < 0) return null;
      totalMass += probability;
      cells.push({ homeGoals, awayGoals, probability });
    }
  }
  if (!Number.isFinite(totalMass) || totalMass <= 0) return null;

  return { cells, totalMass };
}

export function calculateDixonColesMarketProbabilities(
  lambdaHome: number,
  lambdaAway: number,
  rho: number
): DixonColesMarketProbabilities | null {
  const grid = buildDixonColesScoreGrid(lambdaHome, lambdaAway, rho);
  if (!grid) return null;
  const sums = {
    home: 0, draw: 0, away: 0,
    o15: 0, o25: 0, o35: 0,
    btts: 0, homeScore: 0, awayScore: 0,
    homeOver15: 0, awayOver15: 0,
    homeOver25Win: 0, homeUnder25Win: 0, homeUnder35Win: 0,
    awayOver25Win: 0, awayUnder25Win: 0, awayUnder35Win: 0,
  };

  for (const cell of grid.cells) {
    const { homeGoals, awayGoals, probability } = cell;
    const totalGoals = homeGoals + awayGoals;
    if (homeGoals > awayGoals) sums.home += probability;
    else if (homeGoals === awayGoals) sums.draw += probability;
    else sums.away += probability;
    if (totalGoals >= 2) sums.o15 += probability;
    if (totalGoals >= 3) sums.o25 += probability;
    if (totalGoals >= 4) sums.o35 += probability;
    if (homeGoals > 0 && awayGoals > 0) sums.btts += probability;
    if (homeGoals > 0) sums.homeScore += probability;
    if (awayGoals > 0) sums.awayScore += probability;
    if (homeGoals >= 2) sums.homeOver15 += probability;
    if (awayGoals >= 2) sums.awayOver15 += probability;
    if (homeGoals > awayGoals && totalGoals >= 3) sums.homeOver25Win += probability;
    if (homeGoals > awayGoals && totalGoals <= 2) sums.homeUnder25Win += probability;
    if (homeGoals > awayGoals && totalGoals <= 3) sums.homeUnder35Win += probability;
    if (awayGoals > homeGoals && totalGoals >= 3) sums.awayOver25Win += probability;
    if (awayGoals > homeGoals && totalGoals <= 2) sums.awayUnder25Win += probability;
    if (awayGoals > homeGoals && totalGoals <= 3) sums.awayUnder35Win += probability;
  }

  const pct = (value: number) => Number(((value / grid.totalMass) * 100).toFixed(1));
  const home = pct(sums.home);
  const draw = pct(sums.draw);
  const away = Number(Math.max(0, 100 - home - draw).toFixed(1));
  const o15 = pct(sums.o15);
  const o25 = pct(sums.o25);
  const o35 = pct(sums.o35);
  const btts = pct(sums.btts);
  const homeScore = pct(sums.homeScore);
  const awayScore = pct(sums.awayScore);
  const homeOver15 = pct(sums.homeOver15);
  const awayOver15 = pct(sums.awayOver15);

  return {
    home, draw, away,
    o15, u15: Number((100 - o15).toFixed(1)),
    o25, u25: Number((100 - o25).toFixed(1)),
    o35, u35: Number((100 - o35).toFixed(1)),
    btts, noBtts: Number((100 - btts).toFixed(1)),
    homeScore, awayScore,
    homeOver15, homeUnder15: Number((100 - homeOver15).toFixed(1)),
    awayOver15, awayUnder15: Number((100 - awayOver15).toFixed(1)),
    hwO25: pct(sums.homeOver25Win),
    hwU25: pct(sums.homeUnder25Win),
    hwU35: pct(sums.homeUnder35Win),
    awO25: pct(sums.awayOver25Win),
    awU25: pct(sums.awayUnder25Win),
    awU35: pct(sums.awayUnder35Win),
  };
}

export function calculateDixonColesTopCorrectScores(
  lambdaHome: number,
  lambdaAway: number,
  rho: number,
  maxGoals = 18
): CorrectScorePrediction[] | null {
  const grid = buildDixonColesScoreGrid(lambdaHome, lambdaAway, rho, maxGoals);
  if (!grid) return null;
  return grid.cells
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 5)
    .map((cell) => ({
      homeGoals: cell.homeGoals,
      awayGoals: cell.awayGoals,
      probability: Number(((cell.probability / grid.totalMass) * 100).toFixed(1)),
    }));
}

export function buildDixonColesMarketModel(
  lambdaHome: number,
  lambdaAway: number,
  samples: DixonColesTrainingSample[]
): DixonColesMarketModel {
  const validSamples = samples.filter(validSample);
  const lowScoreSampleSize = validSamples.filter(s => s.homeGoals <= 1 && s.awayGoals <= 1).length;
  const estimate = estimateDixonColesRho(validSamples, lambdaHome, lambdaAway);
  if (!estimate) {
    return {
      available: false,
      rho: null,
      sampleSize: validSamples.length,
      lowScoreSampleSize,
      note: 'التصحيح التاريخي غير متاح: نحتاج 60 مباراة مكتملة على الأقل، منها 20 نتيجة منخفضة الأهداف صالحة للمعايرة. بقيت نسب Poisson الأصلية كما هي.',
      markets: null,
      topCorrectScores: null,
    };
  }

  const markets = calculateDixonColesMarketProbabilities(lambdaHome, lambdaAway, estimate.rho);
  if (!markets) {
    return {
      available: false,
      rho: null,
      sampleSize: estimate.sampleSize,
      lowScoreSampleSize: estimate.lowScoreSampleSize,
      note: 'تعذر تطبيع توزيع Dixon-Coles لهذه المباراة؛ لم تُعرض نسبة بديلة.',
      markets: null,
      topCorrectScores: null,
    };
  }
  const topCorrectScores = calculateDixonColesTopCorrectScores(lambdaHome, lambdaAway, estimate.rho);
  if (!topCorrectScores) {
    return {
      available: false,
      rho: null,
      sampleSize: estimate.sampleSize,
      lowScoreSampleSize: estimate.lowScoreSampleSize,
      note: 'تعذر حساب النتائج الدقيقة المصححة؛ بقيت نسب Poisson الأصلية مرجعاً.',
      markets: null,
      topCorrectScores: null,
    };
  }
  return {
    available: true,
    rho: estimate.rho,
    sampleSize: estimate.sampleSize,
    lowScoreSampleSize: estimate.lowScoreSampleSize,
    note: `تقدير Dixon-Coles مستقل من ${estimate.sampleSize} مباراة مكتملة في نفس الدوري، منها ${estimate.lowScoreSampleSize} نتيجة منخفضة الأهداف. يصحح 0-0 و1-0 و0-1 و1-1، وقد يغيّر احتمالات 1X2 وأسواق تسجيل الفريقين ومجموع الأهداف بسبب إعادة تطبيع توزيع النتائج، دون تغيير قيم λ.`,
    markets,
    topCorrectScores,
  };
}
