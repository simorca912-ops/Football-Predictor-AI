import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  BacktestPredictionRecord,
  BacktestRecordOrigin,
} from '../src/shared/types.ts';
import { getSupabaseStorageStatus, readSupabaseValue, writeSupabaseValue } from './supabaseStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'backtest-predictions.json');

export interface BacktestStoreState {
  lastSyncedAt: string | null;
  records: BacktestPredictionRecord[];
}

const BACKTEST_CLOUD_BUCKET = 'backtest';
const BACKTEST_CLOUD_KEY = 'prediction_records_v1';
let cloudPersistQueue: Promise<void> = Promise.resolve();

/** Persist the latest complete snapshot to Supabase without blocking local writes. */
export function persistBacktestStoreToCloud(): Promise<void> {
  if (!getSupabaseStorageStatus().configured) return Promise.resolve();
  const pending = cloudPersistQueue.then(async () => {
    await writeSupabaseValue(BACKTEST_CLOUD_BUCKET, BACKTEST_CLOUD_KEY, loadBacktestStore());
  });
  cloudPersistQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

/**
 * Restore cloud history before serving requests. Merge by canonical fixture ID,
 * preserving completed official results and the earliest genuine pre-kickoff snapshot.
 */
export async function restoreBacktestStoreFromCloud(): Promise<{ restored: number; merged: number; configured: boolean }> {
  if (!getSupabaseStorageStatus().configured) {
    return { restored: 0, merged: 0, configured: false };
  }

  const cloud = await readSupabaseValue<Partial<BacktestStoreState>>(BACKTEST_CLOUD_BUCKET, BACKTEST_CLOUD_KEY);
  const local = loadBacktestStore();
  const cloudRecords = Array.isArray(cloud?.records) ? cloud.records : [];
  const byId = new Map<string, BacktestPredictionRecord>();

  for (const record of [...cloudRecords, ...local.records]) {
    if (!record || typeof record.id !== 'string' || !record.id) continue;
    const existing = byId.get(record.id);
    if (!existing) {
      byId.set(record.id, record);
      continue;
    }
    if (record.status === 'completed' && existing.status !== 'completed') {
      byId.set(record.id, record);
      continue;
    }
    if (existing.status === 'completed' && record.status !== 'completed') continue;
    const existingTime = Date.parse(existing.predictedAt);
    const candidateTime = Date.parse(record.predictedAt);
    if (Number.isFinite(candidateTime) && (!Number.isFinite(existingTime) || candidateTime < existingTime)) {
      byId.set(record.id, record);
    }
  }

  const mergedRecords = Array.from(byId.values());
  const lastSyncedCandidates = [cloud?.lastSyncedAt, local.lastSyncedAt]
    .filter((value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)));
  const lastSyncedAt = lastSyncedCandidates.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  const mergedState = { lastSyncedAt, records: mergedRecords };
  saveBacktestStore(mergedState);
  await writeSupabaseValue(BACKTEST_CLOUD_BUCKET, BACKTEST_CLOUD_KEY, mergedState);

  return {
    restored: Math.max(0, cloudRecords.length - local.records.length),
    merged: mergedRecords.length,
    configured: true,
  };
}

export interface BacktestFilterOptions {
  league?: string;
  from?: string;
  to?: string;
  origin?: 'all' | BacktestRecordOrigin;
  onlyAdjusted?: boolean;
}

export function makeBacktestRecordId(leagueSlug: string, eventId: string): string {
  return `${leagueSlug}::${eventId}`;
}

export function loadBacktestStore(): BacktestStoreState {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return { lastSyncedAt: null, records: [] };
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BacktestStoreState>;
    const rawList = Array.isArray(parsed.records) ? parsed.records : [];

    // Enforce deduplication by canonical id on load
    const dedup = new Map<string, BacktestPredictionRecord>();
    for (const r of rawList) {
      if (r && typeof r.id === 'string') {
        dedup.set(r.id, r);
      }
    }

    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
      records: Array.from(dedup.values()),
    };
  } catch {
    return { lastSyncedAt: null, records: [] };
  }
}

export function saveBacktestStore(state: BacktestStoreState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const dedup = new Map<string, BacktestPredictionRecord>();
  for (const r of state.records) {
    dedup.set(r.id, r);
  }
  const cleanState: BacktestStoreState = {
    lastSyncedAt: state.lastSyncedAt,
    records: Array.from(dedup.values()).sort(
      (a, b) => new Date(b.matchDate).getTime() - new Date(a.matchDate).getTime()
    ),
  };

  const tmpPath = `${STORE_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(cleanState, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

/**
 * Strictly saves a prediction ONLY BEFORE kickoff, and prevents duplicate counting.
 */
export function upsertPreKickoffPrediction(
  candidate: BacktestPredictionRecord
): { saved: boolean; alreadyTracked: boolean } {
  const kickoffMs = new Date(candidate.matchDate).getTime();
  if (!Number.isFinite(kickoffMs) || kickoffMs <= Date.now()) {
    return { saved: false, alreadyTracked: false };
  }

  const state = loadBacktestStore();
  const idx = state.records.findIndex((r) => r.id === candidate.id);

  if (idx !== -1) {
    const existing = state.records[idx];
    // Never overwrite a completed record or downgrade pre_kickoff_saved
    if (existing.status === 'completed' || existing.actualResult !== null) {
      return { saved: false, alreadyTracked: true };
    }
    // The first genuine pre-kickoff snapshot is immutable. Daily homepage,
    // Over 2.5, and manual analysis may revisit the same fixture; never replace
    // the prediction that will later be scored against the official result.
    return { saved: false, alreadyTracked: true };
  }

  state.records.push(candidate);
  saveBacktestStore(state);
  return { saved: true, alreadyTracked: false };
}

/**
 * Inserts a real walk-forward historical backtest record ONLY if that match ID is not already tracked.
 * Never overwrites a real pre-kickoff prediction and never double-counts.
 */
export function insertHistoricalWalkForwardRecords(
  candidates: BacktestPredictionRecord[]
): number {
  if (candidates.length === 0) return 0;
  const state = loadBacktestStore();
  const existingIndexById = new Map(state.records.map((r, index) => [r.id, index]));

  let added = 0;
  let refreshed = 0;
  for (const candidate of candidates) {
    const existingIndex = existingIndexById.get(candidate.id);
    if (existingIndex !== undefined) {
      // Refresh old walk-forward snapshots with the corrected as-of methodology,
      // but never replace a genuine prediction saved before kickoff.
      if (state.records[existingIndex].recordOrigin === 'historical_walk_forward') {
        state.records[existingIndex] = candidate;
        refreshed++;
      }
      continue;
    }
    existingIndexById.set(candidate.id, state.records.length);
    state.records.push(candidate);
    added++;
  }

  if (added > 0 || refreshed > 0) {
    saveBacktestStore(state);
  }
  return added;
}

export function filterBacktestRecords(
  records: BacktestPredictionRecord[],
  filters: BacktestFilterOptions
): BacktestPredictionRecord[] {
  const fromMs =
    filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from)
      ? new Date(`${filters.from}T00:00:00.000Z`).getTime()
      : null;
  const toMs =
    filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to)
      ? new Date(`${filters.to}T23:59:59.999Z`).getTime()
      : null;

  return records.filter((r) => {
    if (filters.league && filters.league !== 'all' && r.leagueSlug !== filters.league) {
      return false;
    }
    if (filters.origin && filters.origin !== 'all' && r.recordOrigin !== filters.origin) {
      return false;
    }
    if (filters.onlyAdjusted && !r.hasAbsenceAdjustment) {
      return false;
    }
    const mMs = new Date(r.matchDate).getTime();
    if (fromMs !== null && Number.isFinite(mMs) && mMs < fromMs) {
      return false;
    }
    if (toMs !== null && Number.isFinite(mMs) && mMs > toMs) {
      return false;
    }
    return true;
  });
}
