import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getSupabaseStorageStatus,
  listSupabaseValuesByKeyPattern,
  readSupabaseValue,
  writeSupabaseValue,
} from './supabaseStore.ts';
import type { MinuteFivePrediction } from './minuteFiveExperiment.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STORE_PATH = path.resolve(__dirname, '..', 'data', 'minute-five-experiment.json');
const BUCKET = 'minute_five_experiment';
const STORE_VERSION = 1;

export type MinuteFiveRecordStatus = 'captured' | 'settled' | 'unavailable' | 'missed_minute_five';

export interface MinuteFiveExperimentRecord {
  schemaVersion: 1;
  date: string;
  eventId: string;
  leagueSlug: string;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  kickoffAt: string;
  status: MinuteFiveRecordStatus;
  reason?: string;
  checkedAt: string;
  persistence: 'supabase' | 'local_only';
  prediction?: MinuteFivePrediction;
  minuteFiveSnapshot?: {
    minute: number;
    homeScore: number;
    awayScore: number;
    statusText: string;
    checkedAt: string;
  };
}

interface LocalStore {
  version: number;
  records: Record<string, MinuteFiveExperimentRecord>;
}

function recordKey(date: string, eventId: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,12}$/.test(eventId)) {
    throw new Error('Invalid date or event ID for minute-five storage');
  }
  return 'v' + STORE_VERSION + ':' + date + ':' + eventId;
}

function readLocal(storePath: string): LocalStore {
  try {
    if (!fs.existsSync(storePath)) return { version: STORE_VERSION, records: {} };
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<LocalStore>;
    if (parsed.version !== STORE_VERSION || !parsed.records || typeof parsed.records !== 'object') {
      return { version: STORE_VERSION, records: {} };
    }
    return { version: STORE_VERSION, records: parsed.records };
  } catch {
    return { version: STORE_VERSION, records: {} };
  }
}

function writeLocal(store: LocalStore, storePath: string): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tempPath = storePath + '.tmp.' + process.pid + '.' + Date.now();
  fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tempPath, storePath);
}

function localRecord(date: string, eventId: string, storePath: string): MinuteFiveExperimentRecord | null {
  return readLocal(storePath).records[recordKey(date, eventId)] ?? null;
}

export async function loadMinuteFiveRecord(
  date: string,
  eventId: string,
  storePath = DEFAULT_STORE_PATH,
  useCloud = true,
): Promise<MinuteFiveExperimentRecord | null> {
  const key = recordKey(date, eventId);
  if (useCloud && getSupabaseStorageStatus().configured) {
    try {
      const cloud = await readSupabaseValue<MinuteFiveExperimentRecord>(BUCKET, key);
      if (cloud) return cloud;
    } catch (error) {
      console.error('[Minute Five Store] Cloud read failed; using local copy:', error);
    }
  }
  return localRecord(date, eventId, storePath);
}

/** Persists each fixture independently. Captured picks are immutable; only captured -> settled is allowed. */
export async function saveMinuteFiveRecord(
  record: Omit<MinuteFiveExperimentRecord, 'persistence'> & { persistence?: MinuteFiveExperimentRecord['persistence'] },
  storePath = DEFAULT_STORE_PATH,
  useCloud = true,
): Promise<{ record: MinuteFiveExperimentRecord; cloudPersisted: boolean; skippedExisting: boolean }> {
  const key = recordKey(record.date, record.eventId);
  const store = readLocal(storePath);
  const configured = useCloud && getSupabaseStorageStatus().configured;
  let existing = store.records[key] ?? null;

  // Check the cloud ledger before every write so a process restart or a second
  // server instance cannot silently replace an already captured prediction.
  if (configured) {
    try {
      const cloudExisting = await readSupabaseValue<MinuteFiveExperimentRecord>(BUCKET, key);
      if (cloudExisting) existing = cloudExisting;
    } catch (error) {
      throw new Error('Cannot safely check the minute-five cloud ledger before writing: ' +
        (error instanceof Error ? error.message : String(error)));
    }
  }

  if (existing && (existing.status !== 'captured' || record.status !== 'settled')) {
    return { record: existing, cloudPersisted: existing.persistence === 'supabase', skippedExisting: true };
  }
  if (existing?.status === 'captured' && record.status === 'settled' &&
      (!record.prediction?.finalScore || !record.prediction.outcome)) {
    throw new Error('Minute-five settlement requires a final score and settled outcome');
  }
  const next: MinuteFiveExperimentRecord = {
    ...record,
    persistence: configured ? 'supabase' : 'local_only',
  };
  store.records[key] = next;
  writeLocal(store, storePath);

  if (!configured) return { record: next, cloudPersisted: false, skippedExisting: false };
  try {
    await writeSupabaseValue(BUCKET, key, next);
    return { record: next, cloudPersisted: true, skippedExisting: false };
  } catch (error) {
    console.error('[Minute Five Store] Cloud write failed; local copy retained:', error);
    const localOnly = { ...next, persistence: 'local_only' as const };
    store.records[key] = localOnly;
    writeLocal(store, storePath);
    return { record: localOnly, cloudPersisted: false, skippedExisting: false };
  }
}

export async function listAllMinuteFiveRecords(
  storePath = DEFAULT_STORE_PATH,
  useCloud = true,
): Promise<MinuteFiveExperimentRecord[]> {
  const merged = new Map<string, MinuteFiveExperimentRecord>();
  for (const record of Object.values(readLocal(storePath).records)) {
    merged.set(record.date + ':' + record.eventId, record);
  }
  if (useCloud && getSupabaseStorageStatus().configured) {
    try {
      const cloudRows = await listSupabaseValuesByKeyPattern<MinuteFiveExperimentRecord>(
        BUCKET,
        'v' + STORE_VERSION + ':*',
      );
      for (const row of cloudRows) {
        merged.set(row.value.date + ':' + row.value.eventId, row.value);
      }
    } catch (error) {
      console.error('[Minute Five Store] Full ledger listing failed; using local records:', error);
    }
  }
  return Array.from(merged.values()).sort((a, b) =>
    a.date.localeCompare(b.date) || a.eventId.localeCompare(b.eventId)
  );
}

export async function listMinuteFiveRecords(
  date: string,
  storePath = DEFAULT_STORE_PATH,
  useCloud = true,
): Promise<MinuteFiveExperimentRecord[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid date for minute-five listing');
  const merged = new Map<string, MinuteFiveExperimentRecord>();
  for (const [key, record] of Object.entries(readLocal(storePath).records)) {
    if (key.startsWith('v' + STORE_VERSION + ':' + date + ':')) merged.set(record.eventId, record);
  }
  if (useCloud && getSupabaseStorageStatus().configured) {
    try {
      const cloudRows = await listSupabaseValuesByKeyPattern<MinuteFiveExperimentRecord>(
        BUCKET,
        'v' + STORE_VERSION + ':' + date + ':*',
      );
      for (const row of cloudRows) merged.set(row.value.eventId, row.value);
    } catch (error) {
      console.error('[Minute Five Store] Cloud listing failed; using local records:', error);
    }
  }
  return Array.from(merged.values()).sort((a, b) => a.eventId.localeCompare(b.eventId));
}
