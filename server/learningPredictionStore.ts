import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoissonPrediction } from '../src/shared/types.ts';
import { getSupabaseStorageStatus, readSupabaseValue, writeSupabaseValue } from './supabaseStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORE_PATH = path.resolve(
  process.env.LEARNING_PREDICTIONS_STORE_PATH || path.join(__dirname, '..', 'data', 'learning-predictions.json')
);
const CLOUD_BUCKET = 'learning_predictions';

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
  return Boolean(
    record.id &&
    record.leagueSlug &&
    record.eventId &&
    Number.isFinite(kickoff) &&
    record.predictedAt &&
    Number.isFinite(Date.parse(record.predictedAt)) &&
    probabilities.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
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
    const key = `v1:${encodeURIComponent(record.leagueSlug)}:${encodeURIComponent(record.eventId)}`;
    const existing = await readSupabaseValue<LearningPredictionRecord>(CLOUD_BUCKET, key);
    if (existing && isValidLearningPrediction(existing)) {
      const state = loadLearningPredictionStore();
      const merged = mergeLearningPrediction(state.records, existing);
      if (merged.saved) saveLearningPredictionStore({ schemaVersion: 1, records: merged.records });
      return;
    }
    await writeSupabaseValue(CLOUD_BUCKET, key, record);
  } catch (error) {
    // The local immutable snapshot remains available; never replace cloud data after an uncertain read.
    console.error('[Learning Ledger] Cloud snapshot persistence failed; local snapshot retained:', error);
  } finally {
    cloudWritesInFlight.delete(record.id);
  }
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
