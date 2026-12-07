import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BettingSlipReport } from '../src/shared/types.ts';
import { ANALYSIS_DATA_MIGRATIONS, CURRENT_ANALYSIS_DATA_VERSION, migrateAnalysisData } from '../src/shared/analysisDataMigrations.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'betting-slip-reports.json');
const STORE_VERSION = 5;
const TIME_ZONE = 'Africa/Casablanca';

interface StoredReport {
  expiresAt: number;
  report: BettingSlipReport;
  analysisDataVersion?: number;
}

interface StoreState {
  version: number;
  reports: Record<string, StoredReport>;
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
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return next.toISOString().slice(0, 10);
}

/** Returns the exact start of the next calendar day in Morocco, including DST changes. */
export function getMoroccoDayExpiry(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Invalid betting slip date');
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
    if (!fs.existsSync(storePath)) return { version: STORE_VERSION, reports: {} };
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<StoreState>;
    if (parsed.version !== STORE_VERSION || !parsed.reports || typeof parsed.reports !== 'object') {
      return { version: STORE_VERSION, reports: {} };
    }
    return { version: STORE_VERSION, reports: parsed.reports };
  } catch {
    return { version: STORE_VERSION, reports: {} };
  }
}

function writeState(state: StoreState, storePath: string): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tempPath = `${storePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tempPath, storePath);
}

export function loadBettingSlipReport(
  date: string,
  now = Date.now(),
  storePath = STORE_PATH
): BettingSlipReport | null {
  const state = readState(storePath);
  const entry = state.reports[date];
  if (!entry || !entry.report || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= now) {
    if (entry) {
      delete state.reports[date];
      writeState(state, storePath);
    }
    return null;
  }
  const migrated = migrateAnalysisData(
    { version: entry.analysisDataVersion ?? 0, value: entry.report },
    CURRENT_ANALYSIS_DATA_VERSION,
    ANALYSIS_DATA_MIGRATIONS
  );
  if (migrated.version !== (entry.analysisDataVersion ?? 0)) {
    entry.report = migrated.value as BettingSlipReport;
    entry.analysisDataVersion = migrated.version;
    writeState(state, storePath);
  }
  return migrated.value as BettingSlipReport;
}

/** Removes all betting slips whose Morocco-local day has ended. */
export function clearExpiredBettingSlipReports(
  now = Date.now(),
  storePath = STORE_PATH
): void {
  const state = readState(storePath);
  const currentDate = dateInMorocco(now);
  let changed = false;
  for (const [storedDate, entry] of Object.entries(state.reports)) {
    if (
      storedDate !== currentDate ||
      !entry ||
      !Number.isFinite(entry.expiresAt) ||
      entry.expiresAt <= now
    ) {
      delete state.reports[storedDate];
      changed = true;
    }
  }
  if (changed) writeState(state, storePath);
}

export function migrateBettingSlipsForDate(date: string, storePath = STORE_PATH): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Invalid date for betting slip migration');
  }
  const state = readState(storePath);
  const entry = state.reports[date];
  if (!entry || (entry.analysisDataVersion ?? 0) >= CURRENT_ANALYSIS_DATA_VERSION) return 0;
  const migrated = migrateAnalysisData(
    { version: entry.analysisDataVersion ?? 0, value: entry.report },
    CURRENT_ANALYSIS_DATA_VERSION,
    ANALYSIS_DATA_MIGRATIONS
  );
  entry.report = migrated.value as BettingSlipReport;
  entry.analysisDataVersion = migrated.version;
  writeState(state, storePath);
  return 1;
}

export function saveBettingSlipReport(
  report: BettingSlipReport,
  now = Date.now(),
  storePath = STORE_PATH
): void {
  const date = report.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Cannot save a betting slip without a valid report date');
  }
  const state = readState(storePath);
  for (const [storedDate, entry] of Object.entries(state.reports)) {
    if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= now) {
      delete state.reports[storedDate];
    }
  }
  state.reports[date] = {
    expiresAt: getMoroccoDayExpiry(date),
    report,
    analysisDataVersion: CURRENT_ANALYSIS_DATA_VERSION,
  };
  writeState(state, storePath);
}
