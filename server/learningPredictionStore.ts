import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoissonPrediction } from '../src/shared/types.ts';
import type { SelfLearningShadowPrediction } from './selfLearningShadowEngine.ts';
import { getSupabaseStorageStatus, readSupabaseValue } from './supabaseStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORE_PATH = path.resolve(
  process.env.LEARNING_PREDICTIONS_STORE_PATH || path.join(__dirname, '..', 'data', 'learning-predictions.json')
);
const CLOUD_BUCKET = 'learning_predictions';

function cloudPredictionKey(record: LearningPredictionRecord): string {
  const cohortPrefix = record.researchShadow?.captureSource === 'scheduled_worker' ? 'scheduled_worker:' : '';
  return `v1:${cohortPrefix}${encodeURIComponent(record.leagueSlug)}:${encodeURIComponent(record.eventId)}`;
}

export interface LearningPredictionRecord {
  schemaVersion: 1;
  id: string;
  leagueSlug: string;
  eventId: string;
  kickoffAt: string;
  predictedAt: string;
  homeTeamId: string;
  homeTeamName: string;
  awayTeamId: string;
  awayTeamName: string;
  source: 'poisson_raw_pre_learning';
  status: 'pending';
  actualResult: null;
  baselinePoisson: PoissonPrediction;
  rawAdjustedPoisson: PoissonPrediction;
  researchShadow?: SelfLearningShadowPrediction;
  markets: {
    homeWin: number;
    draw: number;
    awayWin: number;
    over25: number;
    under25: number;
    bttsYes: number;
    bttsNo: number;
  };
}

export interface LearningPredictionStoreState {
  schemaVersion: 1;
  records: LearningPredictionRecord[];
}

export function isValidLearningPrediction(record: LearningPredictionRecord): boolean {
  if (!record || typeof record !== 'object' || !record.baselinePoisson || !record.rawAdjustedPoisson || !record.markets) return false;
  const kickoff = Date.parse(record.kickoffAt);
  const probabilities = [
    record.baselinePoisson.homeWinProb,
    record.baselinePoisson.drawProb,
    record.baselinePoisson.awayWinProb,
    record.baselinePoisson.over25Prob,
    record.baselinePoisson.bttsYesProb,
    record.rawAdjustedPoisson.homeWinProb,
    record.rawAdjustedPoisson.drawProb,
    record.rawAdjustedPoisson.awayWinProb,
    record.rawAdjustedPoisson.over25Prob,
    record.rawAdjustedPoisson.bttsYesProb,
    record.markets.homeWin,
    record.markets.draw,
    record.markets.awayWin,
    record.markets.over25,
    record.markets.under25,
    record.markets.bttsYes,
    record.markets.bttsNo,
  ];
  const shadow = record.researchShadow;
  const shadowValid = !shadow || Boolean(
    shadow.schemaVersion === 1 &&
    shadow.version === 'self-learning-shadow-live-v1' &&
    (shadow.captureSource === undefined || shadow.captureSource === 'interactive' || shadow.captureSource === 'scheduled_worker') &&
    Boolean(shadow.cMarkets && shadow.dMarkets && shadow.corrections && shadow.dCalibrationHistory) &&
    shadow.kickoffAt === record.kickoffAt &&
    Number.isFinite(Date.parse(shadow.predictedAt)) &&
    Date.parse(shadow.predictedAt) < kickoff &&
    Number.isFinite(shadow.lambdaB?.home) && shadow.lambdaB.home > 0 &&
    Number.isFinite(shadow.lambdaB?.away) && shadow.lambdaB.away > 0 &&
    Number.isFinite(shadow.lambdaC?.home) && shadow.lambdaC.home > 0 &&
    Number.isFinite(shadow.lambdaC?.away) && shadow.lambdaC.away > 0 &&
    [...Object.values(shadow.cMarkets ?? {}), ...Object.values(shadow.dMarkets ?? {})]
      .every((value) => Number.isFinite(value) && value >= 0 && value <= 100) &&
    Math.abs(shadow.cMarkets.homeWin + shadow.cMarkets.draw + shadow.cMarkets.awayWin - 100) < 0.05 &&
    Math.abs(shadow.dMarkets.homeWin + shadow.dMarkets.draw + shadow.dMarkets.awayWin - 100) < 0.05
  );
  return Boolean(
    record.id &&
    record.leagueSlug &&
    record.eventId &&
    Number.isFinite(kickoff) &&
    record.predictedAt &&
    Number.isFinite(Date.parse(record.predictedAt)) &&
    Date.parse(record.predictedAt) < kickoff &&
    probabilities.every((value) => Number.isFinite(value) && value >= 0 && value <= 100) &&
    shadowValid
  );
}

/** Merge by fixture identity and preserve the earliest genuine pre-kickoff snapshot. */
export function mergeLearningPrediction(
  records: LearningPredictionRecord[],
  candidate: LearningPredictionRecord
): { records: LearningPredictionRecord[]; saved: boolean } {
  const index = records.findIndex((record) => record.id === candidate.id);
  if (index < 0) return { records: [...records, candidate], saved: true };

  const existing = records[index];
  const existingAt = Date.parse(existing.predictedAt);
  const candidateAt = Date.parse(candidate.predictedAt);
  if (Number.isFinite(candidateAt) && (!Number.isFinite(existingAt) || candidateAt < existingAt)) {
    const next = [...records];
    next[index] = candidate;
    return { records: next, saved: true };
  }
  return { records, saved: false };
}

export function loadLearningPredictionStore(): LearningPredictionStoreState {
  try {
    if (!fs.existsSync(STORE_PATH)) return { schemaVersion: 1, records: [] };
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<LearningPredictionStoreState>;
    const records = Array.isArray(parsed.records) ? parsed.records : [];
    const dedup = new Map<string, LearningPredictionRecord>();
    for (const record of records) {
      if (record && typeof record.id === 'string' && isValidLearningPrediction(record)) {
        const existing = dedup.get(record.id);
        if (!existing || Date.parse(record.predictedAt) < Date.parse(existing.predictedAt)) {
          dedup.set(record.id, record);
        }
      }
    }
    return { schemaVersion: 1, records: [...dedup.values()] };
  } catch {
    return { schemaVersion: 1, records: [] };
  }
}

function saveLearningPredictionStore(state: LearningPredictionStoreState): void {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const tmpPath = `${STORE_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

const cloudWritesInFlight = new Set<string>();

async function persistCloudFirstWrite(record: LearningPredictionRecord): Promise<void> {
  if (!getSupabaseStorageStatus().configured || cloudWritesInFlight.has(record.id)) return;
  cloudWritesInFlight.add(record.id);
  try {
    const key = cloudPredictionKey(record);
    const existing = await readSupabaseValue<LearningPredictionRecord>(CLOUD_BUCKET, key);
    if (!existing) {
      const url = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
      const secret = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
      const query = new URLSearchParams({ on_conflict: 'bucket,key' });
      const response = await fetch(`${url}/rest/v1/app_data?${query.toString()}`, {
        method: 'POST',
        headers: {
          apikey: secret,
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=ignore-duplicates,return=minimal',
        },
        body: JSON.stringify({
          bucket: CLOUD_BUCKET,
          key,
          value: record,
          updated_at: new Date().toISOString(),
        }),
      });
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 500);
        throw new Error(`Supabase immutable insert failed (${response.status}): ${detail}`);
      }
    }

    // The cloud's first successful insert is canonical across concurrent app instances.
    const canonical = await readSupabaseValue<LearningPredictionRecord>(CLOUD_BUCKET, key);
    if (canonical && isValidLearningPrediction(canonical)) {
      const state = loadLearningPredictionStore();
      const next = state.records.filter((item) => item.id !== record.id);
      next.push(canonical);
      saveLearningPredictionStore({ schemaVersion: 1, records: next });
    }
  } catch (error) {
    // The local snapshot remains available; a failed cloud write is never replaced by an upsert.
    console.error('[Learning Ledger] Immutable cloud snapshot persistence failed; local snapshot retained:', error);
  } finally {
    cloudWritesInFlight.delete(record.id);
  }
}


/** Ensure a captured forecast reached the immutable cloud ledger before a worker exits. */
export async function ensureLearningPredictionCloudPersisted(recordId: string): Promise<LearningPredictionRecord> {
  if (!getSupabaseStorageStatus().configured) throw new Error('Prospective collection requires configured Supabase storage.');
  const record = loadLearningPredictionStore().records.find((item) => item.id === recordId);
  if (!record || !isValidLearningPrediction(record)) throw new Error('Captured learning prediction is missing or invalid in the local ledger.');
  await persistCloudFirstWrite(record);
  const key = cloudPredictionKey(record);
  for (let attempt = 0; attempt < 100; attempt++) {
    const canonical = await readSupabaseValue<LearningPredictionRecord>(CLOUD_BUCKET, key);
    if (canonical && isValidLearningPrediction(canonical) && canonical.id === record.id) return canonical;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Captured learning prediction could not be verified in the immutable Supabase ledger after 20 seconds.');
}

/**
 * Captures the uncalibrated Poisson snapshots locally first, then persists a first-write-only
 * copy to the existing app_data table. This is independent of the legacy backtest store.
 */
export function captureLearningPrediction(record: LearningPredictionRecord): {
  saved: boolean;
  alreadyTracked: boolean;
} {
  if (!isValidLearningPrediction(record) || Date.parse(record.kickoffAt) <= Date.now()) {
    return { saved: false, alreadyTracked: false };
  }

  const state = loadLearningPredictionStore();
  const merged = mergeLearningPrediction(state.records, record);
  if (merged.saved) saveLearningPredictionStore({ schemaVersion: 1, records: merged.records });

  const stored = merged.records.find((item) => item.id === record.id);
  if (stored) void persistCloudFirstWrite(stored);

  return { saved: merged.saved, alreadyTracked: !merged.saved };
}
