import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANALYSIS_DATA_MIGRATIONS, CURRENT_ANALYSIS_DATA_VERSION, migrateAnalysisData } from '../src/shared/analysisDataMigrations.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'match-analysis-reports.json');
const STORE_VERSION = 4;
const TIME_ZONE = 'Africa/Casablanca';

interface StoredAnalysis {
  expiresAt: number;
  savedAt: string;
  analysis: unknown;
  analysisDataVersion?: number;
}

interface StoreState {
  version: number;
  days: Record<string, Record<string, StoredAnalysis>>;
}

function dateInMorocco(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function nextCalendarDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

/** Exact start of the next Morocco-local calendar day, including DST changes. */
export function getMatchAnalysisExpiry(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Invalid match analysis date');
  }
  const nextDate = nextCalendarDate(date);
  let low = Date.parse(`${date}T00:00:00.000Z`) - 36 * 60 * 60 * 1000;
  let high = Date.parse(`${nextDate}T00:00:00.000Z`) + 36 * 60 * 60 * 1000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (dateInMorocco(middle) < nextDate) low = middle;
    else high = middle;
  }
  return high;
}

function readState(storePath: string): StoreState {
  try {
    if (!fs.existsSync(storePath)) return { version: STORE_VERSION, days: {} };
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<StoreState>;
    if (parsed.version !== STORE_VERSION || !parsed.days || typeof parsed.days !== 'object') {
      return { version: STORE_VERSION, days: {} };
    }
    return { version: STORE_VERSION, days: parsed.days };
  } catch {
    return { version: STORE_VERSION, days: {} };
  }
}

function writeState(state: StoreState, storePath: string): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tempPath = `${storePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tempPath, storePath);
}

/** Returns a saved full analysis for the given match and Morocco-local analysis day. */
export function loadMatchAnalysis(
  date: string,
  matchKey: string,
  now = Date.now(),
  storePath = STORE_PATH
): unknown | null {
  const state = readState(storePath);
  const day = state.days[date];
  const entry = day?.[matchKey];
  if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= now) {
    if (day && entry) {
      delete day[matchKey];
      if (Object.keys(day).length === 0) delete state.days[date];
      writeState(state, storePath);
    }
    return null;
  }
  const migrated = migrateAnalysisData(
    { version: entry.analysisDataVersion ?? 0, value: entry.analysis ?? null },
    CURRENT_ANALYSIS_DATA_VERSION,
    ANALYSIS_DATA_MIGRATIONS
  );
  if (migrated.version !== (entry.analysisDataVersion ?? 0)) {
    entry.analysis = migrated.value;
    entry.analysisDataVersion = migrated.version;
    writeState(state, storePath);
  }
  return migrated.value;
}

/**
 * Migrates every saved analysis for the current day once per data-version bump.
 * The existing payload is retained; registered migrations transform only fields
 * whose derivation is deterministic from already stored data.
 */
export function migrateMatchAnalysesForDate(
  date: string,
  storePath = STORE_PATH
): number {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) {
    throw new Error('Invalid date for match analysis migration');
  }
  const state = readState(storePath);
  const entries = state.days[date];
  if (!entries) return 0;
  let migratedCount = 0;
  for (const entry of Object.values(entries)) {
    const previousVersion = entry.analysisDataVersion ?? 0;
    if (previousVersion >= CURRENT_ANALYSIS_DATA_VERSION) continue;
    const migrated = migrateAnalysisData(
      { version: previousVersion, value: entry.analysis ?? null },
      CURRENT_ANALYSIS_DATA_VERSION,
      ANALYSIS_DATA_MIGRATIONS
    );
    entry.analysis = migrated.value;
    entry.analysisDataVersion = migrated.version;
    migratedCount += 1;
  }
  if (migratedCount > 0) writeState(state, storePath);
  return migratedCount;
}

/** Removes analyses from earlier Morocco days, including when the app rolls over at midnight. */
export function clearExpiredMatchAnalyses(now = Date.now(), storePath = STORE_PATH): void {
  const state = readState(storePath);
  const currentDate = dateInMorocco(now);
  let changed = false;
  for (const [storedDate, entries] of Object.entries(state.days)) {
    if (storedDate !== currentDate) {
      delete state.days[storedDate];
      changed = true;
      continue;
    }
    for (const [key, entry] of Object.entries(entries)) {
      if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= now) {
        delete entries[key];
        changed = true;
      }
    }
    if (Object.keys(entries).length === 0) {
      delete state.days[storedDate];
      changed = true;
    }
  }
  if (changed) writeState(state, storePath);
}

/** Saves the complete analysis and removes all expired / previous-day entries. */
export function saveMatchAnalysis(
  date: string,
  matchKey: string,
  analysis: unknown,
  now = Date.now(),
  storePath = STORE_PATH
): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !matchKey.trim()) {
    throw new Error('Cannot save match analysis without a valid date and match key');
  }
  const state = readState(storePath);
  for (const [storedDate, entries] of Object.entries(state.days)) {
    if (storedDate !== date) {
      delete state.days[storedDate];
      continue;
    }
    for (const [key, entry] of Object.entries(entries)) {
      if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= now) {
        delete entries[key];
      }
    }
    if (Object.keys(entries).length === 0) delete state.days[storedDate];
  }
  state.days[date] ??= {};
  state.days[date][matchKey] = {
    expiresAt: getMatchAnalysisExpiry(date),
    savedAt: new Date(now).toISOString(),
    analysis,
    analysisDataVersion: CURRENT_ANALYSIS_DATA_VERSION,
  };
  writeState(state, storePath);
}
