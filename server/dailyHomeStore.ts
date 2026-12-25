import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { DailyTop4Report } from '../src/shared/types.ts';
import { ANALYSIS_DATA_MIGRATIONS, CURRENT_ANALYSIS_DATA_VERSION, migrateDailyMatchCollection, type AnalysisDataMigration } from '../src/shared/analysisDataMigrations.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'daily-home-report.json');
const TIME_ZONE = 'Africa/Casablanca';

// Bump this whenever the daily analysis pipeline or provider fallback chain changes.
// Legacy plain-report snapshots are deliberately rejected and regenerated.
export const DAILY_HOME_SNAPSHOT_VERSION = 11;

interface StoredDailyHomeSnapshot {
  snapshotVersion: number;
  requestedDate: string;
  report: DailyTop4Report;
}

function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isWithinNearestFixtureWindow(requestedDate: string, reportDate: string): boolean {
  if (!isValidDateKey(requestedDate) || !isValidDateKey(reportDate) || reportDate < requestedDate) return false;
  const [year, month, day] = requestedDate.split('-').map(Number);
  const latestAllowed = new Date(Date.UTC(year, month - 1, day + 14)).toISOString().slice(0, 10);
  return reportDate <= latestAllowed;
}

export function isCurrentDailyHomeSnapshot(
  value: unknown,
  expectedDate: string
): value is StoredDailyHomeSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Partial<StoredDailyHomeSnapshot>;
  const report = snapshot.report;
  return (
    snapshot.snapshotVersion === DAILY_HOME_SNAPSHOT_VERSION &&
    snapshot.requestedDate === expectedDate &&
    Boolean(report) &&
    typeof report?.date === 'string' &&
    isWithinNearestFixtureWindow(expectedDate, report.date) &&
    Array.isArray(report.selectedMatches)
  );
}

export function getMoroccoDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) throw new Error('تعذر تحديد تاريخ المغرب الحالي');
  return `${year}-${month}-${day}`;
}

/**
 * The home feed intentionally keeps only one daily snapshot.
 * Snapshots created by an older analysis pipeline are deleted on read.
 */
export function loadDailyHomeReport(dateKey = getMoroccoDateKey()): DailyTop4Report | null {
  const today = getMoroccoDateKey();
  if (dateKey !== today || !fs.existsSync(STORE_PATH)) return null;

  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (!isCurrentDailyHomeSnapshot(parsed, today)) {
      console.info('[Daily Home Store] Discarding stale or incompatible daily snapshot', {
        date: today,
        expectedSnapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
      });
      // Remove yesterday's or incompatible snapshot immediately so only today's data remains.
      clearDailyHomeReport();
      return null;
    }
    const migratedReport = migrateDailyMatchCollection(
      parsed.report as unknown as { selectedMatches: Array<Record<string, unknown>> },
      CURRENT_ANALYSIS_DATA_VERSION,
      ANALYSIS_DATA_MIGRATIONS as readonly AnalysisDataMigration<Record<string, unknown>>[]
    ) as unknown as DailyTop4Report;
    const needsSave = parsed.report.selectedMatches.some(
      (match) => (match as typeof match & { analysisDataVersion?: number }).analysisDataVersion !== CURRENT_ANALYSIS_DATA_VERSION
    );
    if (needsSave) saveDailyHomeReport(migratedReport, today);
    return migratedReport;
  } catch {
    clearDailyHomeReport();
    return null;
  }
}

export function saveDailyHomeReport(report: DailyTop4Report, requestedDate = getMoroccoDateKey()): void {
  const today = getMoroccoDateKey();
  if (requestedDate !== today) {
    throw new Error(`Refusing to save a daily home snapshot for a non-current request date: ${requestedDate}; current Morocco date is ${today}`);
  }
  if (!isWithinNearestFixtureWindow(requestedDate, report.date)) {
    throw new Error(`Refusing to save an out-of-window daily home report: requested ${requestedDate}, report ${report.date}`);
  }

  const snapshot: StoredDailyHomeSnapshot = {
    snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
    requestedDate,
    report,
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tempPath = `${STORE_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tempPath, JSON.stringify(snapshot), 'utf8');
  fs.renameSync(tempPath, STORE_PATH);
}

export function clearDailyHomeReport(): void {
  try {
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  } catch (error) {
    console.error('[Daily Home Store] Failed to remove previous daily snapshot:', error);
  }
}
