import { buildUnifiedPoissonMatrix } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord, PoissonPrediction } from '../src/shared/types.ts';

const MIN_COMPLETED_RECORDS = 40;
const MIN_VALIDATION_RECORDS = 12;
const MAX_FACTOR_DEVIATION = 0.10;
const SHRINKAGE_PRIOR = 30;

export interface PoissonLearningProfile {
  active: boolean;
  version: 1;
  sampleSize: number;
  trainingSize: number;
  validationSize: number;
  homeFactor: number;
  awayFactor: number;
  baselineValidationMae: number | null;
  calibratedValidationMae: number | null;
  note: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getTrainingFactor(
  records: BacktestPredictionRecord[],
  side: 'home' | 'away'
): number {
  if (records.length === 0) return 1;
  const goalsKey = side === 'home' ? 'homeGoals' : 'awayGoals';
  const lambdaKey = side === 'home' ? 'lambdaHome' : 'lambdaAway';
  const valid = records.filter((record) => {
    const actual = record.actualResult?.[goalsKey];
    const raw = record.rawAdjustedPoisson ?? record.adjustedPoisson;
    const predicted = raw[lambdaKey];
    return Number.isFinite(actual) && Number.isFinite(predicted) && predicted > 0;
  });
  if (valid.length === 0) return 1;

  const meanActual = valid.reduce((sum, record) => sum + record.actualResult![goalsKey], 0) / valid.length;
  const meanPredicted = valid.reduce((sum, record) => {
    const raw = record.rawAdjustedPoisson ?? record.adjustedPoisson;
    return sum + raw[lambdaKey];
  }, 0) / valid.length;
  const observedRatio = meanPredicted > 0 ? meanActual / meanPredicted : 1;
  const reliability = valid.length / (valid.length + SHRINKAGE_PRIOR);
  return Number(clamp(1 + (clamp(observedRatio, 0.85, 1.15) - 1) * reliability,
    1 - MAX_FACTOR_DEVIATION, 1 + MAX_FACTOR_DEVIATION).toFixed(4));
}

function sideMae(records: BacktestPredictionRecord[], side: 'home' | 'away', factor = 1): number {
  if (records.length === 0) return 0;
  const goalsKey = side === 'home' ? 'homeGoals' : 'awayGoals';
  const lambdaKey = side === 'home' ? 'lambdaHome' : 'lambdaAway';
  return records.reduce((sum, record) => {
    const raw = record.rawAdjustedPoisson ?? record.adjustedPoisson;
    return sum + Math.abs(raw[lambdaKey] * factor - record.actualResult![goalsKey]);
  }, 0) / records.length;
}

/**
 * Learns only from completed, genuine pre-kickoff predictions. It first checks
 * a chronological holdout; no factor is enabled unless the holdout improves.
 */
export function buildPoissonLearningProfile(
  records: BacktestPredictionRecord[]
): PoissonLearningProfile {
  const completed = records
    .filter((record) =>
      record.recordOrigin === 'pre_kickoff_saved' &&
      record.status === 'completed' &&
      record.actualResult !== null &&
      Number.isFinite(record.actualResult.homeGoals) &&
      Number.isFinite(record.actualResult.awayGoals) &&
      Number.isFinite((record.rawAdjustedPoisson ?? record.adjustedPoisson).lambdaHome) &&
      Number.isFinite((record.rawAdjustedPoisson ?? record.adjustedPoisson).lambdaAway)
    )
    .sort((a, b) => new Date(a.predictedAt).getTime() - new Date(b.predictedAt).getTime());

  const inactive = (note: string): PoissonLearningProfile => ({
    active: false,
    version: 1,
    sampleSize: completed.length,
    trainingSize: 0,
    validationSize: 0,
    homeFactor: 1,
    awayFactor: 1,
    baselineValidationMae: null,
    calibratedValidationMae: null,
    note,
  });

  if (completed.length < MIN_COMPLETED_RECORDS) {
    return inactive(`التعلم متوقف احترازياً: خاص على الأقل ${MIN_COMPLETED_RECORDS} مباراة مكتملة بتوقعات حقيقية قبل الانطلاق؛ المتوفر حالياً ${completed.length}.`);
  }

  const splitIndex = Math.floor(completed.length * 0.7);
  const training = completed.slice(0, splitIndex);
  const validation = completed.slice(splitIndex);
  if (training.length < 24 || validation.length < MIN_VALIDATION_RECORDS) {
    return inactive('عينة التدريب أو الاختبار المستقل غير كافية لتفعيل التصحيح.');
  }

  const trainHomeFactor = getTrainingFactor(training, 'home');
  const trainAwayFactor = getTrainingFactor(training, 'away');
  const baselineHomeMae = sideMae(validation, 'home');
  const baselineAwayMae = sideMae(validation, 'away');
  const candidateHomeMae = sideMae(validation, 'home', trainHomeFactor);
  const candidateAwayMae = sideMae(validation, 'away', trainAwayFactor);
  const baselineMae = (baselineHomeMae + baselineAwayMae) / 2;
  const candidateMae = (candidateHomeMae + candidateAwayMae) / 2;
  const improvesOverall = baselineMae > 0 && candidateMae <= baselineMae * 0.985;
  const avoidsSideRegression =
    candidateHomeMae <= Math.max(0.01, baselineHomeMae * 1.05) &&
    candidateAwayMae <= Math.max(0.01, baselineAwayMae * 1.05);

  if (!improvesOverall || !avoidsSideRegression) {
    return {
      active: false,
      version: 1,
      sampleSize: completed.length,
      trainingSize: training.length,
      validationSize: validation.length,
      homeFactor: 1,
      awayFactor: 1,
      baselineValidationMae: Number(baselineMae.toFixed(4)),
      calibratedValidationMae: Number(candidateMae.toFixed(4)),
      note: 'تم رصد أخطاء، لكن التصحيح المقترح لم يثبت تحسناً كافياً على مباريات الاختبار المستقلة؛ بقي محرك Poisson الأصلي دون تغيير.',
    };
  }

  // After passing the holdout gate, refit on all available completed records for production use.
  const homeFactor = getTrainingFactor(completed, 'home');
  const awayFactor = getTrainingFactor(completed, 'away');
  return {
    active: true,
    version: 1,
    sampleSize: completed.length,
    trainingSize: training.length,
    validationSize: validation.length,
    homeFactor,
    awayFactor,
    baselineValidationMae: Number(baselineMae.toFixed(4)),
    calibratedValidationMae: Number(candidateMae.toFixed(4)),
    note: `تم تفعيل تصحيح Poisson بعد نجاح الاختبار المستقل: معامل الأهداف المتوقعة للمضيف ×${homeFactor.toFixed(3)} وللضيف ×${awayFactor.toFixed(3)}. تحسن متوسط خطأ الأهداف في الاختبار من ${baselineMae.toFixed(3)} إلى ${candidateMae.toFixed(3)}.`,
  };
}

export function applyPoissonLearningProfile(
  prediction: PoissonPrediction,
  profile: PoissonLearningProfile
): PoissonPrediction {
  if (!profile.active) return prediction;
  const lambdaHome = Number(clamp(prediction.lambdaHome * profile.homeFactor, 0.25, 4.2).toFixed(2));
  const lambdaAway = Number(clamp(prediction.lambdaAway * profile.awayFactor, 0.25, 4.2).toFixed(2));
  const { markets, topCorrectScores } = buildUnifiedPoissonMatrix(lambdaHome, lambdaAway, 14);
  return {
    ...prediction,
    lambdaHome,
    lambdaAway,
    homeWinProb: markets.homeWinProb,
    drawProb: markets.drawProb,
    awayWinProb: markets.awayWinProb,
    over15Prob: markets.over15Prob,
    over25Prob: markets.over25Prob,
    under35Prob: markets.under35Prob,
    bttsYesProb: markets.bttsYesProb,
    bttsNoProb: markets.bttsNoProb,
    topCorrectScores,
    unifiedMarkets: markets,
  };
}
