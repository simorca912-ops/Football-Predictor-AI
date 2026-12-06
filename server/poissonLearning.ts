import fs from 'fs';
import { getSupabaseStorageStatus, readSupabaseValue, writeSupabaseValue } from './supabaseStore.ts';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildUnifiedPoissonMatrix } from '../src/shared/poisson.ts';
import { evaluateSingleModel } from '../src/shared/backtestMetrics.ts';
import type { BacktestPredictionRecord, PoissonPrediction } from '../src/shared/types.ts';

const MIN_COMPLETED_RECORDS = 40;
const MIN_VALIDATION_RECORDS = 12;
const MAX_FACTOR_DEVIATION = 0.10;
const SHRINKAGE_PRIOR = 30;
const MAX_PROFILE_HISTORY = 20;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_STORE_PATH = path.resolve(__dirname, '..', 'data', 'poisson-learning-profiles.json');
const PROFILE_BUCKET = 'poisson_learning';
const PROFILE_KEY = 'validated_profiles_v1';

export interface PoissonLearningProfile {
  active: boolean;
  version: 1;
  profileVersion: number;
  createdAt: string | null;
  sampleSize: number;
  trainingSize: number;
  validationSize: number;
  homeFactor: number;
  awayFactor: number;
  baselineValidationMae: number | null;
  calibratedValidationMae: number | null;
  baselineMarkets: MarketValidationMetrics | null;
  calibratedMarkets: MarketValidationMetrics | null;
  note: string;
}
export interface MarketValidationMetrics {
  brier1X2: number;
  logLoss1X2: number;
  brierOver25: number;
  brierBtts: number;
}
interface ProfileStore {
  activeProfileVersion: number | null;
  rollbackLockedUntilSampleSize?: number | null;
  history: PoissonLearningProfile[];
}
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
function loadLocalProfileStore(): ProfileStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(PROFILE_STORE_PATH, 'utf8')) as Partial<ProfileStore>;
    return {
      activeProfileVersion: Number.isInteger(parsed.activeProfileVersion) ? parsed.activeProfileVersion! : null,
      rollbackLockedUntilSampleSize: Number.isFinite(parsed.rollbackLockedUntilSampleSize) ? Number(parsed.rollbackLockedUntilSampleSize) : null,
      history: Array.isArray(parsed.history) ? parsed.history.filter((p) => p && Number.isInteger(p.profileVersion)) : [],
    };
  } catch {
    return { activeProfileVersion: null, rollbackLockedUntilSampleSize: null, history: [] };
  }
}
function saveLocalProfileStore(store: ProfileStore): void {
  fs.mkdirSync(path.dirname(PROFILE_STORE_PATH), { recursive: true });
  const tmp = `${PROFILE_STORE_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({
    activeProfileVersion: store.activeProfileVersion,
    rollbackLockedUntilSampleSize: store.rollbackLockedUntilSampleSize ?? null,
    history: store.history.slice(-MAX_PROFILE_HISTORY),
  }, null, 2), 'utf8');
  fs.renameSync(tmp, PROFILE_STORE_PATH);
}
async function loadProfileStore(): Promise<ProfileStore> {
  if (getSupabaseStorageStatus().configured) {
    try {
      const cloud = await readSupabaseValue<ProfileStore>(PROFILE_BUCKET, PROFILE_KEY);
      if (cloud) return sanitizeProfileStore(cloud);
      const local = loadLocalProfileStore();
      if (local.history.length > 0) await writeSupabaseValue(PROFILE_BUCKET, PROFILE_KEY, local);
      return local;
    } catch (error) {
      console.error('[Poisson Learning] Supabase read/migration failed; using local snapshot without changing the active calibration:', error);
    }
  }
  return loadLocalProfileStore();
}
function sanitizeProfileStore(value: Partial<ProfileStore>): ProfileStore {
  return {
    activeProfileVersion: Number.isInteger(value.activeProfileVersion) ? value.activeProfileVersion! : null,
    rollbackLockedUntilSampleSize: Number.isFinite(value.rollbackLockedUntilSampleSize) ? Number(value.rollbackLockedUntilSampleSize) : null,
    history: Array.isArray(value.history) ? value.history.filter((p) => p && Number.isInteger(p.profileVersion) && p.active) : [],
  };
}
async function saveProfileStore(store: ProfileStore): Promise<void> {
  const durable: ProfileStore = { ...store, history: store.history.slice(-MAX_PROFILE_HISTORY) };
  if (getSupabaseStorageStatus().configured) {
    await writeSupabaseValue(PROFILE_BUCKET, PROFILE_KEY, durable);
  }
  saveLocalProfileStore(durable);
}

let profileStoreQueue: Promise<void> = Promise.resolve();
async function withProfileStoreLock<T>(operation: () => Promise<T>): Promise<T> {
  const pending = profileStoreQueue.then(operation, operation);
  profileStoreQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

async function getStoredActiveProfile(): Promise<PoissonLearningProfile | null> {
  const store = await loadProfileStore();
  return store.history.find((p) => p.profileVersion === store.activeProfileVersion && p.active) ?? null;
}
async function persistValidatedProfile(profile: PoissonLearningProfile): Promise<PoissonLearningProfile> {
  return withProfileStoreLock(async () => {
    const store = await loadProfileStore();
    const active = store.history.find((p) => p.profileVersion === store.activeProfileVersion && p.active) ?? null;
    if (active && store.rollbackLockedUntilSampleSize && profile.sampleSize < store.rollbackLockedUntilSampleSize) return active;
    if (store.rollbackLockedUntilSampleSize && profile.sampleSize >= store.rollbackLockedUntilSampleSize) store.rollbackLockedUntilSampleSize = null;
    if (active && active.homeFactor === profile.homeFactor && active.awayFactor === profile.awayFactor) return active;
    const nextVersion = Math.max(0, ...store.history.map((p) => p.profileVersion)) + 1;
    const versioned = { ...profile, profileVersion: nextVersion, createdAt: new Date().toISOString() };
    store.history.push(versioned);
    store.activeProfileVersion = nextVersion;
    try {
      await saveProfileStore(store);
      return versioned;
    } catch (error) {
      console.error('[Poisson Learning] Durable profile save failed; refusing to activate an unpersisted calibration:', error);
      return {
        ...profile,
        active: false,
        profileVersion: 0,
        homeFactor: 1,
        awayFactor: 1,
        note: 'تعذر حفظ إصدار التصحيح بشكل دائم في Supabase؛ بقي Poisson الأصلي فعالاً دون تغيير.',
      };
    }
  });
}
export async function rollbackPoissonLearningProfile(profileVersion: number): Promise<PoissonLearningProfile | null> {
  if (!Number.isInteger(profileVersion) || profileVersion < 1) return null;
  return withProfileStoreLock(async () => {
    const store = await loadProfileStore();
    const previousActive = store.history.find((p) => p.profileVersion === store.activeProfileVersion && p.active) ?? null;
    const target = store.history.find((p) => p.profileVersion === profileVersion && p.active);
    if (!target) return null;
    store.activeProfileVersion = target.profileVersion;
    store.rollbackLockedUntilSampleSize = (previousActive?.sampleSize ?? target.sampleSize) + 10;
    await saveProfileStore(store);
    return target;
  });
}
async function inactive(note: string, sampleSize: number): Promise<PoissonLearningProfile> {
  const previous = await getStoredActiveProfile();
  if (previous) {
    return { ...previous, sampleSize, note: `${note} كيبقى آخر إصدار مصادق عليه ${previous.profileVersion} فعالاً حتى يثبت بديل أفضل.` };
  }
  return {
    active: false, version: 1, profileVersion: 0, createdAt: null, sampleSize,
    trainingSize: 0, validationSize: 0, homeFactor: 1, awayFactor: 1,
    baselineValidationMae: null, calibratedValidationMae: null,
    baselineMarkets: null, calibratedMarkets: null, note,
  };
}
function getTrainingFactor(records: BacktestPredictionRecord[], side: 'home' | 'away'): number {
  if (records.length === 0) return 1;
  const goalsKey = side === 'home' ? 'homeGoals' : 'awayGoals';
  const lambdaKey = side === 'home' ? 'lambdaHome' : 'lambdaAway';
  const valid = records.filter((record) => {
    const actual = record.actualResult?.[goalsKey];
    const raw = record.rawAdjustedPoisson ?? record.adjustedPoisson;
    return Number.isFinite(actual) && Number.isFinite(raw[lambdaKey]) && raw[lambdaKey] > 0;
  });
  if (valid.length === 0) return 1;
  const meanActual = valid.reduce((sum, r) => sum + r.actualResult![goalsKey], 0) / valid.length;
  const meanPredicted = valid.reduce((sum, r) => sum + (r.rawAdjustedPoisson ?? r.adjustedPoisson)[lambdaKey], 0) / valid.length;
  const observedRatio = meanPredicted > 0 ? meanActual / meanPredicted : 1;
  const reliability = valid.length / (valid.length + SHRINKAGE_PRIOR);
  return Number(clamp(1 + (clamp(observedRatio, 0.85, 1.15) - 1) * reliability,
    1 - MAX_FACTOR_DEVIATION, 1 + MAX_FACTOR_DEVIATION).toFixed(4));
}
function sideMae(records: BacktestPredictionRecord[], side: 'home' | 'away', factor = 1): number {
  const goalsKey = side === 'home' ? 'homeGoals' : 'awayGoals';
  const lambdaKey = side === 'home' ? 'lambdaHome' : 'lambdaAway';
  return records.reduce((sum, r) => sum + Math.abs((r.rawAdjustedPoisson ?? r.adjustedPoisson)[lambdaKey] * factor - r.actualResult![goalsKey]), 0) / records.length;
}
function marketMetrics(records: BacktestPredictionRecord[], homeFactor: number, awayFactor: number): MarketValidationMetrics {
  const sums = { brier1X2: 0, logLoss1X2: 0, brierOver25: 0, brierBtts: 0 };
  for (const record of records) {
    const raw = record.rawAdjustedPoisson ?? record.adjustedPoisson;
    const poisson = applyPoissonLearningProfile(raw, {
      active: true, version: 1, profileVersion: 0, createdAt: null, sampleSize: records.length,
      trainingSize: 0, validationSize: 0, homeFactor, awayFactor,
      baselineValidationMae: null, calibratedValidationMae: null, baselineMarkets: null,
      calibratedMarkets: null, note: 'validation',
    });
    const evaluation = evaluateSingleModel(poisson, record.actualResult!);
    sums.brier1X2 += evaluation.brierScore1X2;
    sums.logLoss1X2 += evaluation.logLoss1X2;
    sums.brierOver25 += evaluation.brierOver25;
    sums.brierBtts += evaluation.brierBtts;
  }
  const count = records.length;
  return {
    brier1X2: Number((sums.brier1X2 / count).toFixed(5)),
    logLoss1X2: Number((sums.logLoss1X2 / count).toFixed(5)),
    brierOver25: Number((sums.brierOver25 / count).toFixed(5)),
    brierBtts: Number((sums.brierBtts / count).toFixed(5)),
  };
}
function marketsDoNotRegress(baseline: MarketValidationMetrics, candidate: MarketValidationMetrics): boolean {
  const tolerance = 1.01;
  return candidate.brier1X2 <= baseline.brier1X2 * tolerance + 0.0001 &&
    candidate.logLoss1X2 <= baseline.logLoss1X2 * tolerance + 0.0001 &&
    candidate.brierOver25 <= baseline.brierOver25 * tolerance + 0.0001 &&
    candidate.brierBtts <= baseline.brierBtts * tolerance + 0.0001;
}

/** Uses a chronological holdout. The exact factors tested on the holdout are the factors deployed. */
export async function buildPoissonLearningProfile(records: BacktestPredictionRecord[]): Promise<PoissonLearningProfile> {
  const completed = records.filter((record) =>
    record.recordOrigin === 'pre_kickoff_saved' && record.status === 'completed' &&
    record.actualResult !== null &&
    Number.isFinite(record.actualResult.homeGoals) && Number.isFinite(record.actualResult.awayGoals) &&
    Number.isFinite((record.rawAdjustedPoisson ?? record.adjustedPoisson).lambdaHome) &&
    Number.isFinite((record.rawAdjustedPoisson ?? record.adjustedPoisson).lambdaAway)
  ).sort((a, b) => new Date(a.predictedAt).getTime() - new Date(b.predictedAt).getTime());

  if (completed.length < MIN_COMPLETED_RECORDS) {
    return await inactive(`التعلم متوقف احترازياً: خاص على الأقل ${MIN_COMPLETED_RECORDS} مباراة مكتملة بتوقعات حقيقية قبل الانطلاق؛ المتوفر حالياً ${completed.length}.`, completed.length);
  }
  const splitIndex = Math.floor(completed.length * 0.7);
  const training = completed.slice(0, splitIndex);
  const validation = completed.slice(splitIndex);
  if (training.length < 24 || validation.length < MIN_VALIDATION_RECORDS) {
    return await inactive('عينة التدريب أو الاختبار المستقل غير كافية لتفعيل التصحيح.', completed.length);
  }

  const homeFactor = getTrainingFactor(training, 'home');
  const awayFactor = getTrainingFactor(training, 'away');
  const baselineHomeMae = sideMae(validation, 'home');
  const baselineAwayMae = sideMae(validation, 'away');
  const candidateHomeMae = sideMae(validation, 'home', homeFactor);
  const candidateAwayMae = sideMae(validation, 'away', awayFactor);
  const baselineMae = (baselineHomeMae + baselineAwayMae) / 2;
  const candidateMae = (candidateHomeMae + candidateAwayMae) / 2;
  const baselineMarkets = marketMetrics(validation, 1, 1);
  const calibratedMarkets = marketMetrics(validation, homeFactor, awayFactor);
  const improvesGoals = baselineMae > 0 && candidateMae <= baselineMae * 0.985;
  const improvesMarkets = marketsDoNotRegress(baselineMarkets, calibratedMarkets);

  if (!improvesGoals || !improvesMarkets) {
    return await inactive('التصحيح المقترح لم يحقق تحسناً كافياً في خطأ الأهداف مع الحفاظ على Brier Score وLog Loss لأسواق 1X2 وBTTS وOver 2.5؛ لم يتم تفعيل تصحيح جديد.', completed.length);
  }

  // Do not refit on the holdout: production uses exactly the coefficients that passed validation.
  const validated = await persistValidatedProfile({
    active: true, version: 1, profileVersion: 0, createdAt: null, sampleSize: completed.length,
    trainingSize: training.length, validationSize: validation.length, homeFactor, awayFactor,
    baselineValidationMae: Number(baselineMae.toFixed(4)),
    calibratedValidationMae: Number(candidateMae.toFixed(4)),
    baselineMarkets, calibratedMarkets,
    note: `تم اعتماد الإصدار بعد اختبار مستقل. MAE للأهداف: ${baselineMae.toFixed(3)} ← ${candidateMae.toFixed(3)}. تم التحقق كذلك من Brier وLog Loss للأسواق الأربعة. معاملات الاختبار نفسها هي المعتمدة.`,
  });
  return validated;
}

export function applyPoissonLearningProfile(prediction: PoissonPrediction, profile: PoissonLearningProfile): PoissonPrediction {
  if (!profile.active) return prediction;
  const lambdaHome = Number(clamp(prediction.lambdaHome * profile.homeFactor, 0.25, 4.2).toFixed(2));
  const lambdaAway = Number(clamp(prediction.lambdaAway * profile.awayFactor, 0.25, 4.2).toFixed(2));
  const { markets, topCorrectScores } = buildUnifiedPoissonMatrix(lambdaHome, lambdaAway, 14);
  return {
    ...prediction, lambdaHome, lambdaAway,
    homeWinProb: markets.homeWinProb, drawProb: markets.drawProb, awayWinProb: markets.awayWinProb,
    over15Prob: markets.over15Prob, over25Prob: markets.over25Prob, under35Prob: markets.under35Prob,
    bttsYesProb: markets.bttsYesProb, bttsNoProb: markets.bttsNoProb,
    topCorrectScores, unifiedMarkets: markets,
  };
}
