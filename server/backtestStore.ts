import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  BacktestPredictionRecord,
  BacktestRecordOrigin,
} from '../src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'backtest-predictions.json');

export interface BacktestStoreState {
  lastSyncedAt: string | null;
  records: BacktestPredictionRecord[];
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
    // Preserve original predictedAt timestamp while refreshing pre-kickoff Poisson probabilities if updated before kickoff
    state.records[idx] = {
      ...candidate,
      predictedAt: existing.predictedAt,
      recordOrigin: 'pre_kickoff_saved',
    };
    saveBacktestStore(state);
    return { saved: true, alreadyTracked: true };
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
