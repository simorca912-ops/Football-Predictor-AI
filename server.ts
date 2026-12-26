import 'dotenv/config';
import express from 'express';
import { createApiRateLimiter, requireAdminApiToken } from './server/apiSecurity.ts';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SUPPORTED_LEAGUES } from './src/shared/arabicNames.ts';
import {
  analyzeMatchHtFtPrediction,
  analyzeMatchPrediction,
  generateBettingSlipReport,
  generateDailyTop4Report,
  getBacktestReport,
  getDailyMatchesByDate,
  findNearestFutureDateWithMatches,
  getMatchStatusByEventId,
  getLeagueTeamsAndFixtures,
  isValidLeagueSlug,
  isValidNumericId,
  runHistoricalWalkForwardBacktest,
  syncCompletedBacktestResults,
} from './server/footballData.ts';
import { verifyGeminiConnection } from './server/geminiAnalyst.ts';
import { verifyGroqConnection } from './server/groqAnalyst.ts';
import { verifyCloudflareConnection } from './server/cloudflareAnalyst.ts';
import { verifyOpenRouterConnection } from './server/openrouterAnalyst.ts';
import { poissonOver25ProbabilityPct } from './src/shared/poisson.ts';
import { getOver25TopFiveDataQualityReason } from './src/shared/over25TopFiveQuality.ts';
import { DAILY_HOME_SNAPSHOT_VERSION, getMoroccoDateKey, loadDailyHomeReport, saveDailyHomeReport, clearDailyHomeReport } from './server/dailyHomeStore.ts';
import { clearExpiredBettingSlipReports, loadBettingSlipReport, migrateBettingSlipsForDate, saveBettingSlipReport } from './server/bettingSlipStore.ts';
import { clearExpiredMatchAnalyses, loadMatchAnalysis, migrateMatchAnalysesForDate, saveMatchAnalysis } from './server/matchAnalysisStore.ts';
import { getSupabaseStorageStatus, readSupabaseValue, writeSupabaseValue, checkSupabaseStorageConnection, deleteExpiredSupabaseDailyData, listSupabaseValuesByKeyPattern } from './server/supabaseStore.ts';
import { ANALYSIS_DATA_MIGRATIONS, CURRENT_ANALYSIS_DATA_VERSION, migrateAnalysisData, migrateDailyMatchCollection, type AnalysisDataMigration } from './src/shared/analysisDataMigrations.ts';
import { runSingleFlight } from './server/requestDeduplication.ts';
import { fetchLiveMatchRadar } from './server/liveMatchRadar.ts';
import { invalidateFootballDataCache } from './server/footballData.ts';
import type { DailyTop4RefreshSummary, DailyTop4Report } from './src/shared/types.ts';
import { buildHistoricalPredictionResponse } from './src/shared/historicalPrediction.ts';
import { buildPoissonLearningProfile } from './server/poissonLearning.ts';
import { parseMarketScheduleRevisionLedger } from './src/shared/marketIntelligence.ts';
import { generateThreeMarketLivePredictions } from './server/threeMarketLive.ts';
import { loadBacktestStore, restoreBacktestStoreFromCloud } from './server/backtestStore.ts';
import { startHistorical600Export, getHistorical600Export, getHistorical600ExportResult } from './server/historical600Export.ts';

async function loadCloudFirst<T>(bucket: string, key: string, localRead: () => T | null): Promise<T | null> {
  if (getSupabaseStorageStatus().configured) {
    try {
      const cloudValue = await readSupabaseValue<T>(bucket, key);
      if (cloudValue !== null) return cloudValue;
    } catch (error) {
      console.error('[Supabase Storage] Read failed; using local fallback without deleting cloud data:', error);
    }
  }
  return localRead();
}

async function saveCloudAndLocal(bucket: string, key: string, value: unknown, localWrite: () => void): Promise<void> {
  localWrite();
  if (getSupabaseStorageStatus().configured) await writeSupabaseValue(bucket, key, value);
}

const activePredictionRequests = new Map<string, Promise<{ prediction: unknown; cacheStatus: 'persistent' | 'saved' | 'refreshed' }>>();

const MATCH_ANALYSIS_CACHE_VERSION = 6;
const BETTING_SLIP_CACHE_VERSION = 6;

async function loadDailyHome(date: string) {
  return loadCloudFirst('daily_home', `v${DAILY_HOME_SNAPSHOT_VERSION}:${date}`, () => loadDailyHomeReport(date));
}
async function saveDailyHome(report: Awaited<ReturnType<typeof generateDailyTop4Report>>) {
  await saveCloudAndLocal('daily_home', `v${DAILY_HOME_SNAPSHOT_VERSION}:${report.date}`, report, () => saveDailyHomeReport(report));
}
async function loadAnalysis(date: string, matchKey: string): Promise<unknown | null> {
  const versionedKey = `v${MATCH_ANALYSIS_CACHE_VERSION}:${date}:${matchKey}`;
  return loadCloudFirst('match_analysis', versionedKey, () => loadMatchAnalysis(date, `v${MATCH_ANALYSIS_CACHE_VERSION}:${matchKey}`));
}
async function saveAnalysis(date: string, matchKey: string, analysis: unknown): Promise<void> {
  const versionedKey = `v${MATCH_ANALYSIS_CACHE_VERSION}:${date}:${matchKey}`;
  await saveCloudAndLocal('match_analysis', versionedKey, analysis, () => saveMatchAnalysis(date, `v${MATCH_ANALYSIS_CACHE_VERSION}:${matchKey}`, analysis));
}
async function loadSlip(date: string) {
  return loadCloudFirst('betting_slips', `v${BETTING_SLIP_CACHE_VERSION}:${date}`, () => loadBettingSlipReport(date));
}
async function saveSlip(report: Awaited<ReturnType<typeof generateBettingSlipReport>>) {
  await saveCloudAndLocal('betting_slips', `v${BETTING_SLIP_CACHE_VERSION}:${report.date}`, report, () => saveBettingSlipReport(report));
}
let activeDailySlipPrecompute: { date: string; promise: Promise<Awaited<ReturnType<typeof generateBettingSlipReport>>> } | null = null;
let lastDailySlipPrecomputeStartedAt = 0;

async function precomputeDailyBettingSlip(date: string) {
  const stored = await loadSlip(date);
  if (stored && ((stored.selections?.length ?? 0) > 0 || (stored.selections2?.length ?? 0) > 0)) return stored;
  if (activeDailySlipPrecompute?.date === date) return activeDailySlipPrecompute.promise;

  lastDailySlipPrecomputeStartedAt = Date.now();
  const promise = (async () => {
    console.info('[Daily Betting Slip Precompute] Starting background preparation', { date });
    const report = await generateBettingSlipReport(date, true, true);
    await saveSlip(report);
    console.info('[Daily Betting Slip Precompute] Saved prepared daily slips', {
      date,
      firstSlipCount: report.selectedCount,
      secondSlipCount: report.selectedCount2,
    });
    return report;
  })();

  activeDailySlipPrecompute = { date, promise };
  try {
    return await promise;
  } finally {
    if (activeDailySlipPrecompute?.promise === promise) activeDailySlipPrecompute = null;
  }
}

let activeDailyHomePrecompute: { date: string; promise: Promise<Awaited<ReturnType<typeof generateDailyTop4Report>>> } | null = null;
let lastDailyHomePrecomputeStartedAt = 0;

function buildDailyHomeRefreshSummary(
  previous: DailyTop4Report | null,
  current: DailyTop4Report
): DailyTop4RefreshSummary {
  const previousMatches = previous?.selectedMatches ?? [];
  const previousById = new Map(previousMatches.map((match) => [match.eventId, match]));
  const currentIds = new Set(current.selectedMatches.map((match) => match.eventId));
  const changedMatches: DailyTop4RefreshSummary['changedMatches'] = [];
  const recommendationChanges: NonNullable<DailyTop4RefreshSummary['recommendationChanges']> = [];
  let unchangedCount = 0;
  let enteredTop15Count = 0;
  let leftTop15Count = 0;

  for (const match of current.selectedMatches) {
    const oldMatch = previousById.get(match.eventId);
    if (!oldMatch) {
      enteredTop15Count += 1;
      changedMatches.push({
        eventId: match.eventId,
        matchTitleAr: match.matchTitleAr,
        changes: ['دخلت المباراة ضمن أفضل 15 بعد إعادة الفحص'],
      });
      continue;
    }

    recommendationChanges.push({
      eventId: match.eventId,
      previousMarketLabel: oldMatch.selectedMarketLabel ?? 'غير متاح',
      previousPoissonProbPct: oldMatch.poissonProbPct,
      marketChanged: oldMatch.selectedMarketKey !== match.selectedMarketKey,
      probabilityChanged: oldMatch.poissonProbPct === null || match.poissonProbPct === null
        ? oldMatch.poissonProbPct !== match.poissonProbPct
        : Math.abs(oldMatch.poissonProbPct - match.poissonProbPct) >= 0.1,
    });

    const changes: string[] = [];
    if (oldMatch.rank !== match.rank) changes.push(`تغير الترتيب من ${oldMatch.rank} إلى ${match.rank}`);
    if (oldMatch.selectedMarketKey !== match.selectedMarketKey) {
      changes.push(`تغير الاختيار من «${oldMatch.selectedMarketLabel ?? 'غير متاح'}» إلى «${match.selectedMarketLabel ?? 'غير متاح'}»`);
    }
    if (oldMatch.poissonProbPct === null || match.poissonProbPct === null) {
      if (oldMatch.poissonProbPct !== match.poissonProbPct) changes.push('تغير توفر احتمال Poisson بين التحديثين');
    } else if (Math.abs(oldMatch.poissonProbPct - match.poissonProbPct) >= 0.1) {
      changes.push(`تغيرت نسبة بواسون من ${oldMatch.poissonProbPct.toFixed(1)}% إلى ${match.poissonProbPct.toFixed(1)}%`);
    }

    if (!oldMatch.poissonAudit || !match.poissonAudit) {
      if (Boolean(oldMatch.poissonAudit) !== Boolean(match.poissonAudit)) {
        changes.push('تغير توفر مصفوفة Poisson بين التحديثين');
      }
    } else {
      const poissonProbabilityLabels = [
        ['homeWinProb', 'فوز المحلي'],
        ['drawProb', 'التعادل'],
        ['awayWinProb', 'فوز الضيف'],
        ['over15Prob', 'أكثر من 1.5 هدف'],
        ['over25Prob', 'أكثر من 2.5 هدف'],
        ['under25Prob', 'أقل من 2.5 هدف'],
        ['under35Prob', 'أقل من 3.5 هدف'],
        ['bttsYesProb', 'الفريقان يسجلان'],
        ['bttsNoProb', 'الفريقان لا يسجلان'],
        ['homeScore1PlusProb', 'المحلي يسجل هدفاً على الأقل'],
        ['awayScore1PlusProb', 'الضيف يسجل هدفاً على الأقل'],
      ] as const;
      for (const [key, label] of poissonProbabilityLabels) {
        const before = oldMatch.poissonAudit[key];
        const after = match.poissonAudit[key];
        if (Math.abs(before - after) >= 0.1) {
          changes.push(`احتمال ${label}: ${before.toFixed(1)}% ← ${after.toFixed(1)}%`);
        }
      }
      if (Math.abs(oldMatch.poissonAudit.expectedTotalGoalsMatrix - match.poissonAudit.expectedTotalGoalsMatrix) >= 0.01) {
        changes.push(`مجموع الأهداف المتوقع: ${oldMatch.poissonAudit.expectedTotalGoalsMatrix.toFixed(2)} ← ${match.poissonAudit.expectedTotalGoalsMatrix.toFixed(2)}`);
      }
    }
    if (oldMatch.lambdaHome === null || match.lambdaHome === null) {
      if (oldMatch.lambdaHome !== match.lambdaHome) changes.push('تغير توفر λ للفريق المضيف');
    } else if (Math.abs(oldMatch.lambdaHome - match.lambdaHome) >= 0.01) {
      changes.push(`الأهداف المتوقعة للمحلي: ${oldMatch.lambdaHome.toFixed(2)} ← ${match.lambdaHome.toFixed(2)}`);
    }
    if (oldMatch.lambdaAway === null || match.lambdaAway === null) {
      if (oldMatch.lambdaAway !== match.lambdaAway) changes.push('تغير توفر λ للفريق الضيف');
    } else if (Math.abs(oldMatch.lambdaAway - match.lambdaAway) >= 0.01) {
      changes.push(`الأهداف المتوقعة للضيف: ${oldMatch.lambdaAway.toFixed(2)} ← ${match.lambdaAway.toFixed(2)}`);
    }
    if (oldMatch.injuryAndLineupSummary.hasOfficialLineups !== match.injuryAndLineupSummary.hasOfficialLineups) {
      changes.push(match.injuryAndLineupSummary.hasOfficialLineups ? 'ظهرت التشكيلة الرسمية' : 'لم تعد التشكيلة الرسمية متاحة في آخر فحص');
    }
    if (oldMatch.injuryAndLineupSummary.confirmedOutCount !== match.injuryAndLineupSummary.confirmedOutCount) {
      changes.push(`تغير عدد الغيابات المؤكدة من ${oldMatch.injuryAndLineupSummary.confirmedOutCount} إلى ${match.injuryAndLineupSummary.confirmedOutCount}`);
    }
    if (
      JSON.stringify(oldMatch.injuryAndLineupSummary.homeAbsences) !== JSON.stringify(match.injuryAndLineupSummary.homeAbsences) ||
      JSON.stringify(oldMatch.injuryAndLineupSummary.awayAbsences) !== JSON.stringify(match.injuryAndLineupSummary.awayAbsences) ||
      JSON.stringify(oldMatch.injuryAndLineupSummary.keyAbsencesNotes) !== JSON.stringify(match.injuryAndLineupSummary.keyAbsencesNotes) ||
      oldMatch.injuryAndLineupSummary.lineupStatus !== match.injuryAndLineupSummary.lineupStatus
    ) {
      changes.push('تبدلت معلومات الغيابات أو حالة التشكيلة');
    }

    if (changes.length > 0) changedMatches.push({ eventId: match.eventId, matchTitleAr: match.matchTitleAr, changes });
    else unchangedCount += 1;
  }

  for (const oldMatch of previousMatches) {
    if (currentIds.has(oldMatch.eventId)) continue;
    leftTop15Count += 1;
    const statusChanged = current.finishedOrLiveMatches.some((match) => match.eventId === oldMatch.eventId);
    changedMatches.push({
      eventId: oldMatch.eventId,
      matchTitleAr: oldMatch.matchTitleAr,
      changes: [statusChanged
        ? 'لم تعد مباراة قادمة، لأنها بدأت أو انتهت حسب حالة المصدر'
        : 'خرجت من أفضل 15 بعد إعادة الترتيب'],
    });
  }

  return {
    checkedAt: current.generatedAt,
    firstRefresh: !previous,
    changedMatches,
    recommendationChanges,
    unchangedCount,
    enteredTop15Count,
    leftTop15Count,
  };
}

async function precomputeDailyHomeReport(date: string, forceRefresh = false) {
  if (activeDailyHomePrecompute?.date === date) {
    if (!forceRefresh) return activeDailyHomePrecompute.promise;
    // Wait for an in-flight preparation, then deliberately rebuild it from current providers.
    await activeDailyHomePrecompute.promise.catch(() => null);
  }
  if (!forceRefresh) {
    const stored = await loadDailyHome(date);
    if (stored) return stored;
  }

  const previousReport = forceRefresh ? await loadDailyHome(date) : null;
  lastDailyHomePrecomputeStartedAt = Date.now();
  const promise = (async () => {
    console.info('[Daily Home Precompute] Starting background preparation', { date, forceRefresh });
    if (forceRefresh) invalidateFootballDataCache();
    const generatedReport = await generateDailyTop4Report(date, true);
    const report = forceRefresh
      ? { ...generatedReport, refreshSummary: buildDailyHomeRefreshSummary(previousReport, generatedReport) }
      : generatedReport;

    // Store only the shortlist. Full match analysis is generated when the user opens a fixture.
    await saveDailyHome(report);
    console.info('[Daily Home Precompute] Saved prepared daily report', {
      date,
      selectedCount: report.selectedCount,
      inspectedCount: report.deeplyInspectedCount,
    });
    return report;
  })();

  activeDailyHomePrecompute = { date, promise };
  try {
    return await promise;
  } finally {
    if (activeDailyHomePrecompute?.promise === promise) {
      activeDailyHomePrecompute = null;
    }
  }
}

async function readPreparedDailyHomeReport(date: string) {
  const stored = await loadDailyHome(date);
  if (stored) return stored;
  if (activeDailyHomePrecompute?.date === date) {
    return activeDailyHomePrecompute.promise;
  }
  return null;
}

async function migrateSupabaseDailyAnalysisData(date: string): Promise<number> {
  if (!getSupabaseStorageStatus().configured) return 0;
  const scopes = [
    { bucket: 'daily_home', pattern: `*:${date}` },
    { bucket: 'betting_slips', pattern: `*:${date}` },
    { bucket: 'match_analysis', pattern: `*:${date}:*` },
  ] as const;
  let migratedCount = 0;

  for (const scope of scopes) {
    const rows = await listSupabaseValuesByKeyPattern<unknown>(scope.bucket, scope.pattern);
    for (const row of rows) {
      if (!row.value || typeof row.value !== 'object' || Array.isArray(row.value)) continue;
      const payload = row.value as Record<string, unknown>;
      const previousVersion = typeof payload.analysisDataVersion === 'number'
        ? payload.analysisDataVersion
        : 0;
      if (previousVersion >= CURRENT_ANALYSIS_DATA_VERSION) continue;

      const migrated = migrateAnalysisData(
        { version: previousVersion, value: payload },
        CURRENT_ANALYSIS_DATA_VERSION,
        ANALYSIS_DATA_MIGRATIONS as readonly AnalysisDataMigration<Record<string, unknown>>[]
      );
      let nextPayload: Record<string, unknown> = {
        ...migrated.value,
        analysisDataVersion: migrated.version,
      };

      if (scope.bucket === 'daily_home' && Array.isArray(nextPayload.selectedMatches)) {
        nextPayload = migrateDailyMatchCollection(
          nextPayload as Record<string, unknown> & { selectedMatches: Array<Record<string, unknown>> },
          CURRENT_ANALYSIS_DATA_VERSION,
          ANALYSIS_DATA_MIGRATIONS as readonly AnalysisDataMigration<Record<string, unknown>>[]
        );
      }

      if (scope.bucket === 'betting_slips') {
        for (const field of ['selections', 'selections2'] as const) {
          const selections = nextPayload[field];
          if (!Array.isArray(selections)) continue;
          nextPayload[field] = selections.map((selection) => {
            if (!selection || typeof selection !== 'object' || Array.isArray(selection)) return selection;
            const item = selection as Record<string, unknown>;
            const itemVersion = typeof item.analysisDataVersion === 'number' ? item.analysisDataVersion : 0;
            const itemMigration = migrateAnalysisData(
              { version: itemVersion, value: item },
              CURRENT_ANALYSIS_DATA_VERSION,
              ANALYSIS_DATA_MIGRATIONS as readonly AnalysisDataMigration<Record<string, unknown>>[]
            );
            return { ...itemMigration.value, analysisDataVersion: itemMigration.version };
          });
        }
      }

      await writeSupabaseValue(scope.bucket, row.key, nextPayload);
      migratedCount += 1;
    }
  }
  return migratedCount;
}

async function cleanupDailyStorage(currentDate: string): Promise<void> {
  // Keep only today's local analysis cache and today's cloud rows.
  clearExpiredMatchAnalyses();
  clearExpiredBettingSlipReports();
  // A local homepage snapshot is a single-file store, so discard it only when it belongs to another day.
  const localHome = loadDailyHomeReport(currentDate);
  if (!localHome) clearDailyHomeReport();
  if (!getSupabaseStorageStatus().configured) return;
  try {
    await deleteExpiredSupabaseDailyData(currentDate);
    console.info('[Daily Storage Cleanup] Removed previous-day Supabase data', { currentDate });
  } catch (error) {
    console.error('[Daily Storage Cleanup] Supabase cleanup failed; refusing to mark the new day initialized:', error);
    throw error;
  }
}

type DailyInitializationResult = {
  report: Awaited<ReturnType<typeof precomputeDailyHomeReport>>;
  slips: Awaited<ReturnType<typeof precomputeDailyBettingSlip>> | null;
};

let lastDailyInitializationDate: string | null = null;
let activeDailyInitialization: { date: string; promise: Promise<DailyInitializationResult> } | null = null;

/**
 * Keep the normal current-day feed as the first choice. Only when ESPN
 * successfully responds with no fixtures do we scan upcoming dates and
 * prepare the first date that actually contains fixtures.
 */
async function precomputeDailyHomeReportWithNearestFixtures(date: string, forceRefresh = false) {
  try {
    return await precomputeDailyHomeReport(date, forceRefresh);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes('ما لقيناش مباريات فمصدر البيانات')) throw error;

    const nearest = await findNearestFutureDateWithMatches(date, 14);
    if (!nearest) throw error;

    const report = await precomputeDailyHomeReport(nearest.date, forceRefresh);
    console.info('[Daily Home Precompute] Current date is empty; showing nearest fixture date', {
      requestedDate: date,
      displayedDate: nearest.date,
      fixtureCount: nearest.data.matches.length + nearest.data.unverifiedItems.length,
    });
    return report;
  }
}

/**
 * Idempotent daily entry point. The first request after Morocco's date changes
 * removes prior-day data, then prepares and persists today's homepage and slips.
 * Repeated opens on the same date only read the saved reports.
 */
async function initializeDailyData(date = getMoroccoDateKey()) {
  if (date !== getMoroccoDateKey()) {
    throw new Error('Daily initialization only accepts the current Morocco date');
  }
  if (activeDailyInitialization?.date === date) return activeDailyInitialization.promise;
  if (lastDailyInitializationDate === date) {
    const [home, slips] = await Promise.all([
      precomputeDailyHomeReportWithNearestFixtures(date),
      precomputeDailyBettingSlip(date).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes('ما لقيناش مباريات فمصدر البيانات')) return null;
        throw error;
      }),
    ]);
    return { report: home, slips };
  }

  const promise = (async () => {
    await cleanupDailyStorage(date);
    const migratedCloudRecords = await migrateSupabaseDailyAnalysisData(date);
    const migratedMatchAnalyses = migrateMatchAnalysesForDate(date);
    const migratedBettingSlips = migrateBettingSlipsForDate(date);
    if (migratedCloudRecords > 0 || migratedMatchAnalyses > 0 || migratedBettingSlips > 0) {
      console.info('[Analysis Data Migration] Migrated saved same-day analysis data', {
        date,
        cloudRecords: migratedCloudRecords,
        matchAnalyses: migratedMatchAnalyses,
        bettingSlips: migratedBettingSlips,
      });
    }
    const [home, slips] = await Promise.all([
      precomputeDailyHomeReportWithNearestFixtures(date),
      precomputeDailyBettingSlip(date).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes('ما لقيناش مباريات فمصدر البيانات')) return null;
        throw error;
      }),
    ]);
    lastDailyInitializationDate = date;
    return { report: home, slips };
  })();
  activeDailyInitialization = { date, promise };
  try {
    return await promise;
  } finally {
    if (activeDailyInitialization?.promise === promise) activeDailyInitialization = null;
  }
}

function startDailyHomeBackgroundScheduler() {
  let observedDate = getMoroccoDateKey();
  let lastBacktestSyncStartedAt = 0;
  let activeBacktestSync: Promise<unknown> | null = null;
  void initializeDailyData(observedDate)
    .catch((error) => {
      console.error('[Daily Precompute] Startup preparation failed:', error);
    });

  const dailyRolloverTimer = setInterval(() => {
    const currentDate = getMoroccoDateKey();
    if (currentDate !== observedDate) {
      observedDate = currentDate;
      lastDailyHomePrecomputeStartedAt = 0;
      void initializeDailyData(currentDate)
        .catch((error) => {
          console.error('[Daily Precompute] Daily rollover preparation failed:', error);
        });
      return;
    }

    // Automatically collect official final scores for saved predictions after kickoff.
    // Retry incomplete ESPN responses at a bounded interval without using AI providers.
    const hasDueBacktestRecords = loadBacktestStore().records.some((record) => {
      if (record.status !== 'pending' && record.status !== 'incomplete') return false;
      const kickoffMs = Date.parse(record.matchDate);
      return Number.isFinite(kickoffMs) && kickoffMs <= Date.now();
    });
    if (
      hasDueBacktestRecords &&
      !activeBacktestSync &&
      Date.now() - lastBacktestSyncStartedAt >= 10 * 60 * 1000
    ) {
      lastBacktestSyncStartedAt = Date.now();
      activeBacktestSync = syncCompletedBacktestResults()
        .then((result) => {
          console.info('[Backtest Auto Sync] Official results checked', result);
          return result;
        })
        .catch((error) => {
          console.error('[Backtest Auto Sync] Scheduled result sync failed:', error);
          return null;
        })
        .finally(() => {
          activeBacktestSync = null;
        });
    }

    // Retry transient upstream failures in the background, never because a user opened the page.
    if (
      !activeDailySlipPrecompute &&
      Date.now() - lastDailySlipPrecomputeStartedAt >= 10 * 60 * 1000
    ) {
      void precomputeDailyBettingSlip(currentDate).catch((error) => {
        console.error('[Daily Betting Slip Precompute] Scheduled retry failed:', error);
      });
    }

    if (
      !activeDailyHomePrecompute &&
      Date.now() - lastDailyHomePrecomputeStartedAt >= 10 * 60 * 1000
    ) {
      void loadDailyHome(currentDate).then((saved) => {
        if (!saved && !activeDailyHomePrecompute) return precomputeDailyHomeReport(currentDate);
        return null;
      }).catch((error) => {
        console.error('[Daily Home Precompute] Scheduled retry failed:', error);
      });
    }
  }, 30_000);
  dailyRolloverTimer.unref?.();
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATE_FILTER_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseBacktestFilters(query: Record<string, unknown>) {
  const rawLeague = typeof query.league === 'string' ? query.league.trim() : 'all';
  const league = rawLeague === 'all' || isValidLeagueSlug(rawLeague) ? rawLeague : 'all';

  const rawFrom = typeof query.from === 'string' ? query.from.trim() : '';
  const from = DATE_FILTER_REGEX.test(rawFrom) ? rawFrom : undefined;

  const rawTo = typeof query.to === 'string' ? query.to.trim() : '';
  const to = DATE_FILTER_REGEX.test(rawTo) ? rawTo : undefined;

  const rawOrigin = typeof query.origin === 'string' ? query.origin.trim() : 'all';
  const origin: 'all' | 'pre_kickoff_saved' | 'historical_walk_forward' =
    rawOrigin === 'pre_kickoff_saved' || rawOrigin === 'historical_walk_forward'
      ? rawOrigin
      : 'all';

  const onlyAdjusted = query.onlyAdjusted === 'true';

  return { league, from, to, origin, onlyAdjusted };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Apply request throttling before parsing JSON bodies to limit parser abuse as well.
  // Keep request payloads small; prediction inputs are IDs and compact options only.
  // Baseline protection for every API route plus tighter limits for expensive operations.
  const apiRateLimit = createApiRateLimiter({ windowMs: 60_000, maxRequests: 180 });
  const predictionRateLimit = createApiRateLimiter({ windowMs: 60_000, maxRequests: 12 });
  const analysisBatchRateLimit = createApiRateLimiter({ windowMs: 5 * 60_000, maxRequests: 6 });
  const topFivePollingRateLimit = createApiRateLimiter({ windowMs: 5 * 60_000, maxRequests: 60 });
  const statusProbeRateLimit = createApiRateLimiter({ windowMs: 60_000, maxRequests: 10 });
  const matchesRateLimit = createApiRateLimiter({ windowMs: 60_000, maxRequests: 30 });
  const backtestRateLimit = createApiRateLimiter({ windowMs: 5 * 60_000, maxRequests: 4 });
  const adminRateLimit = createApiRateLimiter({ windowMs: 5 * 60_000, maxRequests: 3 });
  const historical600StartRateLimit = createApiRateLimiter({ windowMs: 60 * 60_000, maxRequests: 1 });
  const historical600PollRateLimit = createApiRateLimiter({ windowMs: 60_000, maxRequests: 45 });
  app.use('/api', apiRateLimit);
  app.use(express.json({ limit: '100kb' }));

  // The legacy prospective ledger belongs to an older selector and must never be
  // presented as output from the independent market engine merged in PR #176.
  // Until a genuine live connector exists, return no forecasts and fail closed
  // when the permanent schedule-revision ledger cannot be verified.
  app.get('/api/market-intelligence/prospective', topFivePollingRateLimit, async (_req, res) => {
    const readScheduleRevisionEventIds = async (): Promise<string[]> => {
      const branch = 'research/best-market-intelligence-shadow-20261223';
      const filePath = 'research/prospective-ledger/schedule-revisions.jsonl';
      const urls = [
        `https://api.github.com/repos/simorca912-ops/Football-Predictor-AI/contents/${filePath}?ref=${encodeURIComponent(branch)}`,
        `https://raw.githubusercontent.com/simorca912-ops/Football-Predictor-AI/${branch}/${filePath}`,
      ];
      let lastError: Error | null = null;
      for (const url of urls) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const response = await fetch(url, {
              cache: 'no-store',
              headers: { Accept: url.includes('api.github.com') ? 'application/vnd.github.raw' : 'text/plain' },
              signal: AbortSignal.timeout(8_000),
            });
            if (!response.ok) {
              if (response.status === 404) throw new Error('Schedule revision ledger was not found');
              if (response.status === 429 || response.status >= 500) {
                lastError = new Error(`Schedule revision source returned HTTP ${response.status}`);
                continue;
              }
              throw new Error(`Schedule revision source returned HTTP ${response.status}`);
            }
            const body = await response.text();
            if (body.length > 12_000_000) throw new Error('Schedule revision ledger exceeds the safe response limit');
            return parseMarketScheduleRevisionLedger(body);
          } catch (error) {
            lastError = error instanceof Error ? error : new Error('Schedule revision ledger is unavailable');
          }
        }
      }
      throw lastError ?? new Error('Schedule revision ledger is unavailable');
    };

    res.setHeader('Cache-Control', 'no-store');
    try {
      const excludedEventIds = await readScheduleRevisionEventIds();
      res.json({
        schema_version: 'independent-market-feed-v2',
        source: 'independent-engine-live-connector-pending',
        status: 'awaiting_live_engine_connector',
        forecasts: [],
        excludedEventIds,
        forecastCount: 0,
        permanentlyExcludedCount: excludedEventIds.length,
        scheduleRevisionLedgerAvailable: true,
      });
    } catch (error) {
      console.error('[Independent market feed] Schedule revision ledger unavailable; hiding fixtures until verified:', error);
      res.json({
        schema_version: 'independent-market-feed-v2',
        source: 'independent-engine-live-connector-pending',
        status: 'schedule_revision_ledger_unavailable',
        forecasts: [],
        excludedEventIds: [],
        forecastCount: 0,
        permanentlyExcludedCount: 0,
        scheduleRevisionLedgerAvailable: false,
      });
    }
  });

  // Live inference for the three markets retained after the 10k selector evaluation.
  // This route uses a separate score-history implementation and never imports production Poisson.
  app.post('/api/market-intelligence/predict', topFivePollingRateLimit, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const forecasts = await generateThreeMarketLivePredictions(req.body?.fixtures);
      res.json({
        schema_version: 'three-market-live-v1',
        source: 'espn-completed-score-history',
        model_version: 'selector-three-market-v1',
        odds_used: false,
        generated_at: new Date().toISOString(),
        forecasts,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Independent market inference failed';
      const invalidRequest = message.startsWith('Invalid live market fixture request') || message.startsWith('Duplicate event IDs');
      console.error('[Three-market selector] Live inference failed:', error);
      res.status(invalidRequest ? 400 : 502).json({
        error: invalidRequest ? message : 'تعذر جلب سجل النتائج السابق من ESPN لتوليد توقع مستقل',
        source: 'espn-completed-score-history',
      });
    }
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // One-time, read-only historical 600-match export page. Keep this page open while the server collects data.
  app.get('/historical-backtest-export', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تصدير الاختبار التاريخي</title>
<style>body{font-family:system-ui,sans-serif;background:#101820;color:#f4f6f8;margin:0;padding:24px;display:grid;min-height:90vh;place-items:center}.panel{max-width:560px;width:100%;background:#1c2933;border:1px solid #3b4a55;border-radius:18px;padding:24px;box-sizing:border-box}h1{font-size:22px}p{line-height:1.8;color:#d4dde3}progress{width:100%;height:16px}small{color:#aebbc4}#status{font-weight:700;margin:16px 0}</style></head>
<body><main class="panel"><h1>تجهيز ملف 600 مباراة تاريخية</h1><p>جمع من ESPN، بتوقعات Walk-forward قبل المباراة بست ساعات. العملية للقراءة فقط، وما كتبدل حتى سجل أو محرك فالتطبيق.</p>
<div id="status">كنبدأو العملية...</div><progress id="bar" max="1" value="0"></progress><p id="detail">ضروري تخلي هاد الصفحة مفتوحة حتى يجهز الملف. إلا تسدات الصفحة أو تعاود تشغيل الخادم، العملية كتضيع وخصك تعاودها من الصفر.</p><small>يمكن أن تستغرق العملية وقتاً بسبب جلب جداول الفرق من ESPN.</small></main>
<script>
(async function(){
 const status=document.getElementById('status'), detail=document.getElementById('detail'), bar=document.getElementById('bar');
 function showError(message){status.textContent='تعذر إكمال التصدير';detail.textContent=message;}
 try{
  const started=await fetch('/api/backtest/historical-600/start',{method:'POST'});
  const startBody=await started.json();
  if(!started.ok) throw new Error(startBody.error||'تعذر بدء العملية');
  const job=startBody.job;
  async function poll(){
   const response=await fetch('/api/backtest/historical-600/status?jobId='+encodeURIComponent(job.id),{cache:'no-store'});
   if(response.status===404){showError('العملية ما بقاتش موجودة. غالباً الخادم تعاود تشغيلو أو الحالة المؤقتة ضاعت. ما كاينش Resume؛ رجع شغّل التصدير من جديد وخلي الصفحة مفتوحة.');return;}
   const body=await response.json();
   if(!response.ok) throw new Error(body.error||'تعذر قراءة حالة العملية');
   const j=body.job;
   bar.value=j.totalLeagues?j.completedLeagues/j.totalLeagues:0;
   status.textContent='تقدم '+j.completedLeagues+' من '+j.totalLeagues+' دورياً';
   detail.textContent='الدوري الحالي: '+(j.currentLeague||'اكتمل')+' | مباريات صالحة مجمعة: '+j.candidateMatches+' | مستبعدة: '+j.excludedMatches;
   if(j.status==='running'){setTimeout(poll,2500);return;}
   if(j.status==='ready'){
    status.textContent='اكتمل الملف: '+j.confirmedMatches+' مباراة مؤكدة';
    detail.textContent='غادي يبدأ تحميل JSON، ومن بعد نرجعوك للرئيسية.';
    const a=document.createElement('a');a.href='/api/backtest/historical-600/download?jobId='+encodeURIComponent(j.id);a.download='espn-historical-600-walk-forward.json';document.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){location.replace('/');},7000);return;
   }
   if(j.status==='insufficient_data'){showError('توفرت '+j.confirmedMatches+' مباراة فقط من أصل 600. ما نقصناش العينة وما أنشأناش ملفاً على أنه مكتمل. يمكنك إعادة المحاولة بعد انتهاء مهلة الحماية.');return;}
   showError(j.error||'وقع خطأ غير معروف.');
  }
  await poll();
 }catch(error){showError(error instanceof Error?error.message:String(error));}
})();
</script></body></html>`);
  });

  app.post('/api/backtest/historical-600/start', historical600StartRateLimit, (_req, res) => {
    const job = startHistorical600Export();
    res.status(job.status === 'running' ? 202 : 200).json({ job });
  });
  app.get('/api/backtest/historical-600/status', historical600PollRateLimit, (req, res) => {
    const jobId = typeof req.query.jobId === 'string' ? req.query.jobId : '';
    const job = getHistorical600Export(jobId);
    if (!job) { res.status(404).json({ error: 'عملية التصدير غير موجودة أو انتهت صلاحيتها.' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ job });
  });
  app.get('/api/backtest/historical-600/download', historical600PollRateLimit, (req, res) => {
    const jobId = typeof req.query.jobId === 'string' ? req.query.jobId : '';
    const job = getHistorical600Export(jobId);
    const result = getHistorical600ExportResult(jobId);
    if (!job || job.status !== 'ready' || !result) {
      res.status(409).json({ error: 'ملف 600 مباراة غير جاهز أو أن عدد المباريات المؤكدة أقل من المطلوب.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="espn-historical-600-walk-forward.json"');
    res.send(JSON.stringify(result, null, 2));
  });

  // Storage connectivity check. Never returns keys or secret values.
  app.get('/api/storage-status', statusProbeRateLimit, async (_req, res) => {
    res.json(await checkSupabaseStorageConnection());
  });

  // Server-side Gemini API connectivity check (never exposes GEMINI_KEY / GEMINI_API_KEY)
  app.get('/api/gemini-status', statusProbeRateLimit, async (req, res) => {
    const bypassCache = req.query.refresh === 'true';
    const status = await verifyGeminiConnection({ bypassCache });
    res.json(status);
  });

  // Server-side Groq API connectivity check (never exposes GROQ_API_KEY)
  app.get('/api/groq-status', statusProbeRateLimit, async (req, res) => {
    const bypassCache = req.query.refresh === 'true';
    const status = await verifyGroqConnection({ bypassCache });
    res.json(status);
  });

  // Server-side Cloudflare Workers AI connectivity check (never exposes CLOUDFLARE_API_TOKEN)
  app.get('/api/cloudflare-status', statusProbeRateLimit, async (req, res) => {
    const bypassCache = req.query.refresh === 'true';
    const status = await verifyCloudflareConnection({ bypassCache });
    res.json(status);
  });

  // Server-side OpenRouter Free fallback connectivity check (never exposes OPENROUTER_API_KEY)
  app.get('/api/openrouter-status', statusProbeRateLimit, async (_req, res) => {
    res.json(await verifyOpenRouterConnection());
  });

  // List supported leagues
  app.get('/api/leagues', (_req, res) => {
    res.json({ leagues: SUPPORTED_LEAGUES });
  });

  // Fetch all global matches & auto-discovered competitions for a given date (YYYY-MM-DD)
  app.get('/api/matches', matchesRateLimit, async (req, res) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }

    try {
      if (req.query.refresh === '1') invalidateFootballDataCache();
      const data = await getDailyMatchesByDate(rawDate || undefined);
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر الاتصال بمصدر المباريات';
      console.error('[GET /api/matches] Failed:', { date: rawDate || 'today', message: msg, err });
      res.status(500).json({ error: `فشل جلب مباريات اليوم: ${msg}` });
    }
  });

  // Daily Over 2.5 shortlist: use verified match data and the mathematical Poisson total-goals distribution.
  const over25TopFiveJobs = new Map<string, {
    status: 'running' | 'ready' | 'error';
    progress: number;
    total: number;
    error?: string;
  }>();

  app.get('/api/over25-top-five', topFivePollingRateLimit, async (req, res) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }

    const date = rawDate || getMoroccoDateKey();
    const storeKey = `goals:over25-top-five:${date}`;
    const saved = await loadAnalysis(date, storeKey) as
      | { date: string; thresholdPct: number; totalMatches: number; rankedMatches: Array<{ match: import('./src/shared/types.ts').DailyMatchItem; probabilityPct: number; expectedTotalGoals: number }> }
      | null;
    if (saved) {
      res.setHeader('X-Over25-Top-Five-Cache', 'persistent');
      res.json({ status: 'ready', ...saved });
      return;
    }

    if (req.query.retry === 'true') over25TopFiveJobs.delete(date);
    const currentJob = over25TopFiveJobs.get(date);
    if (currentJob?.status === 'running') {
      res.json({ status: 'running', progress: currentJob.progress, total: currentJob.total });
      return;
    }
    if (currentJob?.status === 'error') {
      res.status(503).json({ error: currentJob.error || 'تعذر ترتيب مباريات +2.5، حاول إعادة المحاولة.' });
      return;
    }

    const job = { status: 'running' as const, progress: 0, total: 0 };
    over25TopFiveJobs.set(date, job);

    void (async () => {
      try {
        const daily = await getDailyMatchesByDate(date);
        const candidates = daily.matches.filter((match) =>
          match.statusState === 'pre' &&
          match.verifiedTeamsData &&
          isValidNumericId(match.eventId) &&
          isValidLeagueSlug(match.competitionSlug) &&
          isValidNumericId(match.homeTeamId) &&
          isValidNumericId(match.awayTeamId) &&
          match.homeTeamId !== match.awayTeamId
        );
        job.total = candidates.length;

        const ranked: Array<{ match: typeof candidates[number]; probabilityPct: number; expectedTotalGoals: number; prediction: Awaited<ReturnType<typeof analyzeMatchPrediction>> }> = [];
        const batchSize = 3;
        for (let start = 0; start < candidates.length; start += batchSize) {
          const batch = candidates.slice(start, start + batchSize);
          const results = await Promise.all(batch.map(async (match) => {
            try {
              const prediction = await analyzeMatchPrediction(
                match.competitionSlug,
                match.homeTeamId,
                match.awayTeamId,
                {
                  knownUpcomingMatchId: match.eventId,
                  knownUpcomingMatchDate: match.date,
                  skipAiAnalysis: true,
                }
              );
              // This shortlist is stricter than general match analysis: require complete
              // recent/season goal evidence and a data-derived league baseline.
              const qualityReason = getOver25TopFiveDataQualityReason({
                home: prediction.home,
                away: prediction.away,
                poisson: prediction.poisson,
              });
              if (qualityReason) {
                console.info('[Over 2.5 Top Five] Skipped fixture with insufficient data quality', {
                  eventId: match.eventId,
                  reason: qualityReason,
                });
                return null;
              }
              const lambdaTotal = prediction.poisson.lambdaHome + prediction.poisson.lambdaAway;
              if (!Number.isFinite(lambdaTotal) || lambdaTotal <= 0) return null;
              const probabilityPct = poissonOver25ProbabilityPct(
                prediction.poisson.lambdaHome,
                prediction.poisson.lambdaAway
              );
              if (probabilityPct <= 80) return null;
              return {
                match,
                probabilityPct,
                expectedTotalGoals: Number(lambdaTotal.toFixed(2)),
                prediction,
              };
            } catch (error) {
              console.warn('[Over 2.5 Top Five] Skipped fixture with unavailable analysis', {
                eventId: match.eventId,
                error: error instanceof Error ? error.message : String(error),
              });
              return null;
            }
          }));
          ranked.push(...results.filter((item): item is NonNullable<typeof item> => item !== null));
          job.progress = Math.min(start + batch.length, candidates.length);
        }

        ranked.sort((a, b) => b.probabilityPct - a.probabilityPct);
        const selected = ranked.slice(0, 5);
        const rankedMatches = selected.map(({ match, probabilityPct, expectedTotalGoals }) => ({
          match,
          probabilityPct,
          expectedTotalGoals,
        }));

        // Persist only the five-match shortlist. Opening a fixture runs its full analysis on demand.
        const report = { date, thresholdPct: 80, totalMatches: candidates.length, rankedMatches };
        await saveAnalysis(date, storeKey, report);
        over25TopFiveJobs.set(date, { status: 'ready', progress: job.progress, total: job.progress });
      } catch (error) {
        console.error('[Over 2.5 Top Five] Daily ranking failed:', error);
        over25TopFiveJobs.set(date, {
          status: 'error',
          progress: job.progress,
          total: job.total,
          error: error instanceof Error ? error.message : 'تعذر ترتيب مباريات +2.5',
        });
      }
    })();

    res.json({ status: 'running', progress: 0, total: 0 });
  });


  // Daily three-market Poisson rankings. Keep the original Poisson engine as the sole probability source.
  const threeMarketRankingJobs = new Map<string, {
    status: 'running' | 'ready' | 'error';
    progress: number;
    total: number;
    report?: { date: string; totalMatches: number; analyzedMatches: number; markets: {
      over25: Array<{ match: import('./src/shared/types.ts').DailyMatchItem; probabilityPct: number; expectedTotalGoals: number }>;
      btts: Array<{ match: import('./src/shared/types.ts').DailyMatchItem; probabilityPct: number }>;
      winner: Array<{ match: import('./src/shared/types.ts').DailyMatchItem; probabilityPct: number; winner: 'home' | 'away'; winnerName: string }>;
    }};
    error?: string;
  }>();

  app.get('/api/daily-poisson-markets', topFivePollingRateLimit, async (req, res) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }
    const date = rawDate || getMoroccoDateKey();
    const storeKey = `markets:three-poisson:v2:${date}`;
    const saved = await loadAnalysis(date, storeKey) as
      | { date: string; totalMatches: number; analyzedMatches: number; markets: { over25: Array<any>; btts: Array<any>; winner: Array<any> } }
      | null;
    if (saved) {
      res.setHeader('X-Daily-Poisson-Markets-Cache', 'persistent');
      res.json({ status: 'ready', ...saved });
      return;
    }
    if (req.query.retry === 'true') threeMarketRankingJobs.delete(date);
    const current = threeMarketRankingJobs.get(date);
    if (current?.status === 'running') {
      res.json({ status: 'running', progress: current.progress, total: current.total });
      return;
    }
    if (current?.status === 'ready' && current.report) {
      res.json({ status: 'ready', ...current.report });
      return;
    }
    if (current?.status === 'error') {
      res.status(503).json({ error: current.error || 'تعذر تجهيز قوائم الأسواق الثلاثة.' });
      return;
    }

    const job = { status: 'running' as const, progress: 0, total: 0 };
    threeMarketRankingJobs.set(date, job);
    void (async () => {
      try {
        const daily = await getDailyMatchesByDate(date);
        // No kickoff-time window: include every verified fixture on the selected Morocco date.
        // Finished/live fixtures use the isolated prior-only historical preview below, never
        // current match data or the genuine pre-kickoff prediction ledger.
        const candidates = daily.matches.filter((match) =>
          match.verifiedTeamsData &&
          isValidNumericId(match.eventId) && isValidLeagueSlug(match.competitionSlug) &&
          isValidNumericId(match.homeTeamId) && isValidNumericId(match.awayTeamId) &&
          match.homeTeamId !== match.awayTeamId
        );
        job.total = candidates.length;
        const over25: Array<{ match: typeof candidates[number]; probabilityPct: number; expectedTotalGoals: number }> = [];
        const btts: Array<{ match: typeof candidates[number]; probabilityPct: number }> = [];
        const winner: Array<{ match: typeof candidates[number]; probabilityPct: number; winner: 'home' | 'away'; winnerName: string }> = [];
        const batchSize = 3;
        let analyzedMatches = 0;
        for (let start = 0; start < candidates.length; start += batchSize) {
          const batch = candidates.slice(start, start + batchSize);
          await Promise.all(batch.map(async (match) => {
            try {
              let prediction: any;
              if (match.statusState === 'post' || match.statusState === 'in') {
                const historical = await runHistoricalWalkForwardBacktest(match.competitionSlug, 1, {
                  targetEventId: match.eventId,
                  persist: false,
                });
                if (!historical.previewRecord) return;
                prediction = buildHistoricalPredictionResponse(historical.previewRecord);
                if (!prediction) return;
              } else {
                const cached = await loadAnalysis(date, `prediction:event:${match.eventId}`) as any;
                prediction = cached ?? await analyzeMatchPrediction(
                  match.competitionSlug, match.homeTeamId, match.awayTeamId,
                  { knownUpcomingMatchId: match.eventId, knownUpcomingMatchDate: match.date, skipAiAnalysis: true }
                );
                if (!prediction) return;
                if (!cached) await saveAnalysis(date, `prediction:event:${match.eventId}`, prediction);
              }
              const qualityReason = getOver25TopFiveDataQualityReason({
                home: prediction?.home, away: prediction?.away, poisson: prediction?.poisson,
              });
              const p = prediction?.poisson;
              if (qualityReason || !p ||
                  ![p.lambdaHome, p.lambdaAway, p.homeWinProb, p.awayWinProb, p.over25Prob, p.bttsYesProb]
                    .every((v: unknown) => typeof v === 'number' && Number.isFinite(v))) return;
              const totalGoals = p.lambdaHome + p.lambdaAway;
              const overPct = Math.max(0, Math.min(100, p.over25Prob));
              const bttsPct = Math.max(0, Math.min(100, p.bttsYesProb));
              const homePct = Math.max(0, Math.min(100, p.homeWinProb));
              const awayPct = Math.max(0, Math.min(100, p.awayWinProb));
              over25.push({ match, probabilityPct: overPct, expectedTotalGoals: Number(totalGoals.toFixed(2)) });
              btts.push({ match, probabilityPct: bttsPct });
              const isHome = homePct >= awayPct;
              winner.push({
                match, probabilityPct: isHome ? homePct : awayPct,
                winner: isHome ? 'home' : 'away',
                winnerName: isHome ? match.homeTeamNameAr : match.awayTeamNameAr,
              });
              analyzedMatches += 1;
            } catch (error) {
              console.warn('[Daily Poisson Markets] Skipped fixture with unavailable/invalid data', {
                eventId: match.eventId, error: error instanceof Error ? error.message : String(error),
              });
            }
          }));
          job.progress = Math.min(start + batch.length, candidates.length);
        }
        over25.sort((a,b) => b.probabilityPct - a.probabilityPct);
        btts.sort((a,b) => b.probabilityPct - a.probabilityPct);
        winner.sort((a,b) => b.probabilityPct - a.probabilityPct);
        const report = {
          date, totalMatches: candidates.length, analyzedMatches,
          markets: { over25, btts, winner },
        };
        await saveAnalysis(date, storeKey, report);
        threeMarketRankingJobs.set(date, { status: 'ready', progress: job.progress, total: job.total, report });
      } catch (error) {
        console.error('[Daily Poisson Markets] Ranking failed:', error);
        threeMarketRankingJobs.set(date, {
          status: 'error', progress: job.progress, total: job.total,
          error: error instanceof Error ? error.message : 'تعذر تجهيز قوائم الأسواق الثلاثة',
        });
      }
    })();
    res.json({ status: 'running', progress: 0, total: 0 });
  });

  // Daily HT/FT shortlist: rank all eligible fixtures with verified two-half Poisson data,
  // then expose only the five strongest candidates and precompute their full analyses.
  const htFtTopFiveJobs = new Map<string, {
    status: 'running' | 'ready' | 'error';
    progress: number;
    total: number;
    error?: string;
  }>();

  app.get('/api/htft-top-five', topFivePollingRateLimit, async (req, res) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }

    const date = rawDate || getMoroccoDateKey();
    const storeKey = `htft:top-five:${date}`;
    const saved = await loadAnalysis(date, storeKey) as
      | { date: string; totalMatches: number; rankedMatches: Array<{ eventId: string; topCode: string; probabilityPct: number }> }
      | null;
    if (saved) {
      res.setHeader('X-HTFT-Top-Five-Cache', 'persistent');
      res.json({ status: 'ready', ...saved });
      return;
    }

    const currentJob = htFtTopFiveJobs.get(date);
    if (currentJob?.status === 'running') {
      res.json({ status: 'running', progress: currentJob.progress, total: currentJob.total });
      return;
    }
    if (currentJob?.status === 'error') {
      res.status(503).json({ error: currentJob.error || 'تعذر ترتيب المباريات، حاول التحديث من جديد.' });
      return;
    }

    const job = { status: 'running' as const, progress: 0, total: 0 };
    htFtTopFiveJobs.set(date, job);

    void (async () => {
      try {
        const daily = await getDailyMatchesByDate(date);
        const candidates = daily.matches.filter((match) =>
          match.statusState === 'pre' &&
          match.verifiedTeamsData &&
          isValidNumericId(match.eventId) &&
          isValidLeagueSlug(match.competitionSlug) &&
          isValidNumericId(match.homeTeamId) &&
          isValidNumericId(match.awayTeamId) &&
          match.homeTeamId !== match.awayTeamId
        );
        job.total = candidates.length;

        const ranked: Array<{ eventId: string; topCode: string; probabilityPct: number }> = [];
        const batchSize = 4;
        for (let start = 0; start < candidates.length; start += batchSize) {
          const batch = candidates.slice(start, start + batchSize);
          const results = await Promise.all(batch.map(async (match) => {
            try {
              const analysis = await analyzeMatchHtFtPrediction(
                match.competitionSlug,
                match.homeTeamId,
                match.awayTeamId,
                {
                  knownUpcomingMatchId: match.eventId,
                  knownUpcomingMatchDate: match.date,
                  skipAiAnalysis: true,
                }
              );
              const homeCoverage = analysis.home.halfTimeStats?.matchesWithHalfData ?? 0;
              const awayCoverage = analysis.away.halfTimeStats?.matchesWithHalfData ?? 0;
              if (homeCoverage < 3 || awayCoverage < 3) return null;
              const best = [...analysis.htFtMatrix.combinations].sort(
                (a, b) => b.probabilityPct - a.probabilityPct
              )[0];
              if (!best || !Number.isFinite(best.probabilityPct)) return null;
              return {
                eventId: match.eventId,
                topCode: best.code,
                probabilityPct: best.probabilityPct,
              };
            } catch (error) {
              console.warn('[HT/FT Top Five] Skipped fixture with unavailable analysis', {
                eventId: match.eventId,
                error: error instanceof Error ? error.message : String(error),
              });
              return null;
            }
          }));
          ranked.push(...results.filter((item): item is NonNullable<typeof item> => item !== null));
          job.progress = Math.min(start + batch.length, candidates.length);
        }

        ranked.sort((a, b) => b.probabilityPct - a.probabilityPct);
        const rankedMatches = ranked.slice(0, 5);
        job.total = candidates.length + rankedMatches.length;

        // Prepare and persist the complete AI-backed analyses for the selected five.
        // The normal HT/FT endpoint will then serve these saved results without rerunning providers.
        for (const selected of rankedMatches) {
          const match = candidates.find((item) => item.eventId === selected.eventId);
          if (!match) continue;
          const existing = await loadAnalysis(date, `htft:event:${match.eventId}`);
          if (!existing) {
            const fullAnalysis = await analyzeMatchHtFtPrediction(
              match.competitionSlug,
              match.homeTeamId,
              match.awayTeamId,
              {
                knownUpcomingMatchId: match.eventId,
                knownUpcomingMatchDate: match.date,
              }
            );
            await saveAnalysis(date, `htft:event:${match.eventId}`, fullAnalysis);
          }
          job.progress += 1;
        }

        const report = {
          date,
          totalMatches: candidates.length,
          rankedMatches,
        };
        await saveAnalysis(date, storeKey, report);
        htFtTopFiveJobs.set(date, { status: 'ready', progress: job.total, total: job.total });
      } catch (error) {
        console.error('[HT/FT Top Five] Daily ranking failed:', error);
        htFtTopFiveJobs.set(date, {
          status: 'error',
          progress: job.progress,
          total: job.total,
          error: error instanceof Error ? error.message : 'تعذر ترتيب مباريات الشوط الأول والنتيجة النهائية',
        });
      }
    })();

    res.json({ status: 'running', progress: 0, total: 0 });
  });

  // First app entry after Morocco's date changes initializes the new daily dataset exactly once.
  app.get('/api/daily/initialize', analysisBatchRateLimit, async (req, res) => {
    const requestedDate = getMoroccoDateKey();
    try {
      const initialized = await initializeDailyData(requestedDate);
      res.setHeader('X-Daily-Initialization', 'ready');
      res.json(initialized.report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تجهيز بيانات اليوم';
      console.error('[GET /api/daily/initialize] Failed:', { date: requestedDate, message: msg, err });
      res.status(500).json({ error: `تعذر تجهيز مباريات وتحليلات اليوم: ${msg}` });
    }
  });

  // Read-only endpoint: the daily report is generated in the background and persisted once per Morocco day.
  app.get('/api/daily-top4', async (req, res) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }

    const requestedDate = rawDate || getMoroccoDateKey();
    if (requestedDate !== getMoroccoDateKey()) {
      res.status(404).json({ error: 'الصفحة الرئيسية تعرض التحليل المحفوظ لليوم الحالي فقط.' });
      return;
    }

    try {
      const report = await readPreparedDailyHomeReport(requestedDate);
      if (!report) {
        res.status(503).json({ error: 'التحليل اليومي قيد التجهيز في الخلفية. حاول تحديث القائمة بعد قليل.' });
        return;
      }
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة التحليل اليومي المحفوظ';
      console.error('[GET /api/daily-top4] Read failed:', { date: requestedDate, message: msg, err });
      res.status(500).json({ error: `تعذر قراءة بيانات الصفحة الرئيسية: ${msg}` });
    }
  });

  // Explicit refresh: rebuild today's 15-match homepage report and all prepared predictions
  // using the current analysis pipeline, then replace the persisted daily snapshot.
  app.post('/api/daily-top4/refresh', analysisBatchRateLimit, async (req, res) => {
    const rawDate = typeof req.body?.date === 'string' ? req.body.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }

    const requestedDate = rawDate || getMoroccoDateKey();
    if (requestedDate !== getMoroccoDateKey()) {
      res.status(400).json({ error: 'يمكن تحديث قائمة مباريات اليوم الحالي فقط.' });
      return;
    }

    try {
      const report = await precomputeDailyHomeReportWithNearestFixtures(requestedDate, true);
      res.setHeader('X-Daily-Home-Cache', 'force-refreshed');
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إعادة فحص مباريات اليوم';
      console.error('[POST /api/daily-top4/refresh] Failed:', {
        date: requestedDate,
        message: msg,
        err,
      });
      res.status(500).json({ error: `فشل تحديث مباريات اليوم: ${msg}` });
    }
  });

  // Read-only retrieval for a previously generated daily betting slip.
  // Returning to the slip page must never trigger a new analysis run.
  app.get('/api/betting-slip/saved', async (req, res) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }

    const requestedDate = rawDate || getMoroccoDateKey();
    const savedReport = await loadSlip(requestedDate);
    const report = savedReport ??
      (activeDailySlipPrecompute?.date === requestedDate
        ? await activeDailySlipPrecompute.promise
        : null);
    res.setHeader(
      'X-Betting-Slip-Cache',
      savedReport ? 'persistent' : report ? 'background-precompute' : 'miss'
    );
    res.json({ report });
  });

  // Generate two diversified 6-match betting slips from every available, data-supported Poisson market.
  app.get('/api/betting-slip', async (req, res) => {
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (rawDate && !DATE_FILTER_REGEX.test(rawDate)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة، يجب أن تكون YYYY-MM-DD' });
      return;
    }
    const bypassCache = req.query.refresh === 'true';
    const requestedDate = rawDate || getMoroccoDateKey();

    try {
      if (!bypassCache) {
        const savedReport = await loadSlip(requestedDate);
        if (savedReport) {
          res.setHeader('X-Betting-Slip-Cache', 'persistent');
          res.json(savedReport);
          return;
        }
      }

      const report = await generateBettingSlipReport(requestedDate, bypassCache, true);
      await saveSlip(report);
      res.setHeader('X-Betting-Slip-Cache', bypassCache ? 'refreshed' : 'generated');
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر توليد ورقة الرهانات';
      console.error('[GET /api/betting-slip] Failed:', { date: requestedDate, message: msg, err });
      res.status(500).json({ error: `فشل توليد ورقة الرهانات: ${msg}` });
    }
  });

  // Get teams & upcoming fixtures for a league
  app.get('/api/leagues/:slug/teams', async (req, res) => {
    const { slug } = req.params;
    if (!isValidLeagueSlug(slug)) {
      res.status(400).json({ error: 'الدوري المطلوب غير مدعوم' });
      return;
    }

    try {
      const data = await getLeagueTeamsAndFixtures(slug);
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر الاتصال بمصدر البيانات';
      console.error('[GET /api/leagues/:slug/teams] Failed:', { slug, message: msg, err });
      res.status(500).json({ error: `فشل جلب الفرق: ${msg}` });
    }
  });

  // Run match analysis & Poisson prediction
  app.get('/api/predict', predictionRateLimit, async (req, res) => {
    const league = typeof req.query.league === 'string' ? req.query.league.trim() : '';
    const homeId = typeof req.query.homeId === 'string' ? req.query.homeId.trim() : '';
    const awayId = typeof req.query.awayId === 'string' ? req.query.awayId.trim() : '';

    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'يرجى اختيار دوري صحيح' });
      return;
    }
    if (!isValidNumericId(homeId) || !isValidNumericId(awayId)) {
      res.status(400).json({ error: 'يرجى اختيار الفريق المضيف والفريق الضيف بشكل صحيح' });
      return;
    }
    if (homeId === awayId) {
      res.status(400).json({ error: 'يجب اختيار فريقين مختلفين لإجراء التحليل' });
      return;
    }

    const eventId =
      typeof req.query.eventId === 'string' && isValidNumericId(req.query.eventId.trim())
        ? req.query.eventId.trim()
        : undefined;
    const matchDate =
      typeof req.query.matchDate === 'string' && req.query.matchDate.trim().length >= 10
        ? req.query.matchDate.trim()
        : undefined;

    const analysisDate = getMoroccoDateKey();
    const matchKey = eventId
      ? `prediction:event:${eventId}`
      : `prediction:teams:${league}:${homeId}:${awayId}:${matchDate?.slice(0, 10) ?? 'undated'}`;
    const bypassCache = req.query.refresh === 'true';

    try {
      // Verify the exact fixture from a fresh ESPN summary before serving even a saved prediction.
      if (eventId) {
        let matchStatus;
        try {
          matchStatus = await getMatchStatusByEventId(league, eventId, homeId, awayId);
        } catch (statusError) {
          console.warn('[GET /api/predict] Fixture status verification failed; blocking stale pre-match analysis:', {
            league, eventId, message: statusError instanceof Error ? statusError.message : String(statusError),
          });
          res.status(503).json({ error: 'تعذر التحقق من حالة المباراة من ESPN الآن. لم نعرض توقعاً قديماً على أنه تحليل محدث. حاول التحديث لاحقاً.' });
          return;
        }

        if (matchStatus.state === 'post') {
          const scoreText = matchStatus.homeScore !== null && matchStatus.awayScore !== null
            ? `النتيجة النهائية: ${matchStatus.homeScore}-${matchStatus.awayScore}.`
            : 'أكد المصدر أن المباراة انتهت، لكن النتيجة غير متاحة حالياً.';
          res.status(409).json({ error: `المباراة انتهت. ${scoreText} تم إيقاف توقع ما قبل المباراة.`, matchStatus });
          return;
        }
        if (matchStatus.state === 'in') {
          const scoreText = matchStatus.homeScore !== null && matchStatus.awayScore !== null
            ? `النتيجة الحالية: ${matchStatus.homeScore}-${matchStatus.awayScore}.`
            : 'النتيجة الحالية غير متاحة.';
          res.status(409).json({ error: `المباراة جارية. ${scoreText} توقع ما قبل المباراة ليس تحليلاً مباشراً. استعمل التحديث المباشر.`, matchStatus });
          return;
        }
        if (matchStatus.state !== 'pre') {
          res.status(503).json({ error: 'حالة المباراة غير مؤكدة من ESPN. أوقفنا التحليل لتجنب عرض توقع قديم أو غير صحيح.' });
          return;
        }
      }

      const requestKey = `${analysisDate}:${matchKey}:${bypassCache ? 'refresh' : 'normal'}`;
      const result = await runSingleFlight(activePredictionRequests, requestKey, async () => {
        if (!bypassCache) {
          const saved = await loadAnalysis(analysisDate, matchKey);
          if (saved) {
            return { prediction: saved, cacheStatus: 'persistent' as const };
          }
        }

        const prediction = await analyzeMatchPrediction(league, homeId, awayId, {
          knownUpcomingMatchId: eventId,
          knownUpcomingMatchDate: matchDate,
          // Manual team-vs-team requests without a verified event ID are never promoted
          // into the official pre-kickoff prediction ledger by fixture auto-discovery.
          allowFixtureDiscovery: Boolean(eventId),
        });
        await saveAnalysis(analysisDate, matchKey, prediction);
        return {
          prediction,
          cacheStatus: bypassCache ? 'refreshed' as const : 'saved' as const,
        };
      });

      res.setHeader('X-Match-Analysis-Cache', result.cacheStatus);
      res.json({
        ...(result.prediction as Record<string, unknown>),
        analysisAudit: {
          probabilityEngine: 'Poisson',
          cacheStatus: result.cacheStatus,
          fixtureClassification: eventId ? 'official' : 'unofficial',
          officialRecordEligible: Boolean(eventId),
          fixtureLabelAr: eventId ? 'مباراة رسمية بمعرف موثق' : 'مواجهة غير رسمية بدون eventId موثق',
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطأ غير متوقع في الخادم';
      console.error('[GET /api/predict] Failed:', { league, homeId, awayId, eventId, message: msg, err });
      res.status(500).json({ error: `تعذر إكمال التحليل: ${msg}` });
    }
  });

  // Manual live match analysis. Each refresh fetches fresh match data and persists an independent snapshot.
  app.get('/api/live-match-radar', async (req, res) => {
    const eventId = typeof req.query.eventId === 'string' ? req.query.eventId.trim() : '';
    if (!/^\d{1,12}$/.test(eventId)) {
      res.status(400).json({ error: 'معرّف المباراة غير صالح' });
      return;
    }
    try {
      const date = getMoroccoDateKey();
      const saved = await loadAnalysis(date, `live-radar:event:${eventId}`) as { snapshots?: unknown[] } | null;
      res.setHeader('Cache-Control', 'no-store');
      res.json({ history: Array.isArray(saved?.snapshots) ? saved.snapshots : [] });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحميل التحليلات المباشرة المحفوظة';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/live-match-radar', analysisBatchRateLimit, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
    const leagueSlug = typeof body.leagueSlug === 'string' ? body.leagueSlug.trim() : '';
    const homeTeamId = typeof body.homeTeamId === 'string' ? body.homeTeamId.trim() : '';
    const awayTeamId = typeof body.awayTeamId === 'string' ? body.awayTeamId.trim() : '';
    try {
      const matchDate = typeof body.matchDate === 'string' && body.matchDate.trim().length >= 10 ? body.matchDate.trim() : undefined;
      // Refresh current team data and lineups through the normal Poisson pipeline, with AI and backtest writes disabled.
      const refreshedPrediction = await analyzeMatchPrediction(leagueSlug, homeTeamId, awayTeamId, {
        skipBacktestSave: true, skipAiAnalysis: true,
        knownUpcomingMatchId: eventId, knownUpcomingMatchDate: matchDate,
      });
      const snapshot = await fetchLiveMatchRadar({
        eventId, leagueSlug, homeTeamId, awayTeamId,
        lambdaHome: refreshedPrediction.poisson.lambdaHome,
        lambdaAway: refreshedPrediction.poisson.lambdaAway,
      });
      const snapshotWithLineups = { ...snapshot, lineupContext: {
        homeOfficial: refreshedPrediction.home.officialLineupVerification.officialConfirmed,
        awayOfficial: refreshedPrediction.away.officialLineupVerification.officialConfirmed,
        homeFormation: refreshedPrediction.home.officialLineupVerification.formation,
        awayFormation: refreshedPrediction.away.officialLineupVerification.formation,
        homeStartersCount: refreshedPrediction.home.officialLineupVerification.starters.length,
        awayStartersCount: refreshedPrediction.away.officialLineupVerification.starters.length,
      } };
      const date = getMoroccoDateKey();
      const matchKey = `live-radar:event:${eventId}`;
      const saved = await loadAnalysis(date, matchKey) as { snapshots?: unknown[] } | null;
      const history = [snapshotWithLineups, ...(Array.isArray(saved?.snapshots) ? saved.snapshots : [])].slice(0, 12);
      await saveAnalysis(date, matchKey, { eventId, snapshots: history });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ snapshot: snapshotWithLineups, history });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحديث تحليل المباراة';
      res.status(400).json({ error: message });
    }
  });

  // Independent Half-Time / Full-Time (HT/FT) prediction endpoint
  app.get('/api/htft-predict', predictionRateLimit, async (req, res) => {
    const league = typeof req.query.league === 'string' ? req.query.league.trim() : '';
    const homeId = typeof req.query.homeId === 'string' ? req.query.homeId.trim() : '';
    const awayId = typeof req.query.awayId === 'string' ? req.query.awayId.trim() : '';

    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'يرجى اختيار دوري صحيح' });
      return;
    }
    if (!isValidNumericId(homeId) || !isValidNumericId(awayId)) {
      res.status(400).json({ error: 'يرجى اختيار الفريق المضيف والفريق الضيف بشكل صحيح' });
      return;
    }
    if (homeId === awayId) {
      res.status(400).json({ error: 'يجب اختيار فريقين مختلفين لإجراء تحليل الشوط الأول والنهاية' });
      return;
    }

    const eventId =
      typeof req.query.eventId === 'string' && isValidNumericId(req.query.eventId.trim())
        ? req.query.eventId.trim()
        : undefined;
    const matchDate =
      typeof req.query.matchDate === 'string' && req.query.matchDate.trim().length >= 10
        ? req.query.matchDate.trim()
        : undefined;

    const analysisDate = getMoroccoDateKey();
    const matchKey = eventId
      ? `htft:event:${eventId}`
      : `htft:teams:${league}:${homeId}:${awayId}:${matchDate?.slice(0, 10) ?? 'undated'}`;
    const bypassCache = req.query.refresh === 'true';

    try {
      if (!bypassCache) {
        const saved = await loadAnalysis(analysisDate, matchKey);
        if (saved) {
          res.setHeader('X-Match-Analysis-Cache', 'persistent');
          res.json(saved);
          return;
        }
      }

      const htft = await analyzeMatchHtFtPrediction(league, homeId, awayId, {
        knownUpcomingMatchId: eventId,
        knownUpcomingMatchDate: matchDate,
      });
      await saveAnalysis(analysisDate, matchKey, htft);
      res.setHeader('X-Match-Analysis-Cache', bypassCache ? 'refreshed' : 'saved');
      res.json(htft);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطأ غير متوقع في الخادم';
      console.error('[GET /api/htft-predict] Failed:', {
        league,
        homeId,
        awayId,
        eventId,
        matchDate,
        message: msg,
        err,
      });
      res.status(500).json({ error: `تعذر إكمال توقع الشوط الأول والنتيجة النهائية: ${msg}` });
    }
  });

  // Report a shadow-only Poisson learning candidate without activating it.
  app.get('/api/poisson-learning', async (_req, res) => {
    try {
      const profile = await buildPoissonLearningProfile(loadBacktestStore().records);
      res.json({ profile, source: 'completed genuine pre-kickoff predictions', engine: 'Poisson' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحميل تقرير تعلم Poisson';
      res.status(500).json({ error: message });
    }
  });

  // Learned-profile activation remains disabled until a separate manual approval flow exists.
  app.post('/api/poisson-learning/rollback', requireAdminApiToken, adminRateLimit, async (_req, res) => {
    res.status(409).json({
      error: 'تصحيحات التعلم في وضع Shadow فقط. لم يتم تفعيل أي إصدار، وتوقعات الإنتاج تستعمل Poisson الأصلي.',
    });
  });

  // Read only the immutable genuine prediction saved before kickoff.
  app.get('/api/backtest/fixture', async (req, res) => {
    const league = typeof req.query.league === 'string' ? req.query.league.trim() : '';
    const eventId = typeof req.query.eventId === 'string' ? req.query.eventId.trim() : '';
    if (!isValidLeagueSlug(league) || !isValidNumericId(eventId)) {
      res.status(400).json({ error: 'معطيات المباراة غير صالحة.' });
      return;
    }
    await syncCompletedBacktestResults();
    const record = loadBacktestStore().records.find((item) =>
      item.leagueSlug === league &&
      item.eventId === eventId &&
      item.recordOrigin === 'pre_kickoff_saved'
    ) ?? null;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ record });
  });

  // Optional historical preview for one finished fixture. This path never writes
  // to the genuine pre-kickoff prediction ledger.
  app.post('/api/backtest/fixture', backtestRateLimit, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const league = typeof body.league === 'string' ? body.league.trim() : '';
    const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
    const homeId = typeof body.homeId === 'string' ? body.homeId.trim() : '';
    const awayId = typeof body.awayId === 'string' ? body.awayId.trim() : '';
    if (!isValidLeagueSlug(league) || !isValidNumericId(eventId) ||
        !isValidNumericId(homeId) || !isValidNumericId(awayId) || homeId === awayId) {
      res.status(400).json({ error: 'معطيات المباراة غير صالحة لإجراء Backtest.' });
      return;
    }
    try {
      const status = await getMatchStatusByEventId(league, eventId, homeId, awayId);
      if (status.state !== 'post' && status.state !== 'in') {
        res.status(409).json({ error: 'لا يمكن إعادة بناء توقع موثوق قبل تأكيد حالة المباراة.' });
        return;
      }
      const result = await runHistoricalWalkForwardBacktest(league, 1, {
        targetEventId: eventId,
        persist: false,
      });
      if (!result.previewRecord) {
        res.status(422).json({
          error: 'تعذر إنشاء Backtest تاريخي موثوق: لا توجد بيانات سابقة كافية قبل انطلاق المباراة.',
        });
        return;
      }
      const historicalPrediction = buildHistoricalPredictionResponse(result.previewRecord);
      if (!historicalPrediction) {
        res.status(422).json({
          error: 'تعذر عرض التحليل الكامل: لم يتوفر سجل تاريخي مكتمل للفرق قبل موعد انطلاق المباراة.',
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        record: result.previewRecord,
        prediction: historicalPrediction,
        label: status.state === 'post' ? 'تحليل تاريخي لمباراة منتهية' : 'تحليل تاريخي لمباراة جارية',
        methodology: 'استُعملت المباريات المكتملة قبل موعد انطلاق المباراة فقط. لم تُستخدم نتيجة المباراة المستهدفة أو إحصاءاتها الحية أو أي مباراة لاحقة في حساب التوقع.',
        savedToPredictionHistory: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إنشاء التحليل التاريخي';
      console.error('[POST /api/backtest/fixture] Failed:', { league, eventId, message: msg, err });
      res.status(500).json({ error: 'تعذر إنشاء توقع ما قبل المباراة من السجل التاريخي: ' + msg });
    }
  });

  // Read-only daily homepage result markers from the immutable pre-kickoff ledger.
  app.get('/api/backtest/homepage-results', async (req, res) => {
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: 'صيغة التاريخ غير صحيحة.' });
      return;
    }
    try {
      await syncCompletedBacktestResults();
      const records = loadBacktestStore().records.filter((record) =>
        record.recordOrigin === 'pre_kickoff_saved' &&
        record.matchDate.slice(0, 10) === date
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ records });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحميل نتائج توقعات الرئيسية';
      res.status(500).json({ error: message });
    }
  });

  // Get backtesting & accuracy tracker report
  app.get('/api/backtest', async (req, res) => {
    try {
      if (req.query.sync === 'true') {
        await syncCompletedBacktestResults();
      }
      const filters = parseBacktestFilters(req.query as Record<string, unknown>);
      const report = getBacktestReport(filters);
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحميل سجل اختبار الدقة';
      res.status(500).json({ error: msg });
    }
  });

  // Fetch real final scores for pending/incomplete saved pre-kickoff predictions
  app.post('/api/backtest/sync', requireAdminApiToken, adminRateLimit, async (req, res) => {
    try {
      const syncResult = await syncCompletedBacktestResults();
      const filters = parseBacktestFilters(
        (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
      );
      const report = getBacktestReport(filters);
      res.json({ syncResult, report });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر مزامنة النتائج الحقيقية';
      console.error('[POST /api/backtest/sync] Failed:', { message: msg, err });
      res.status(500).json({ error: `فشل تحديث النتائج الحقيقية: ${msg}` });
    }
  });

  // Run authentic walk-forward backtest on finished real league fixtures
  app.post('/api/backtest/historical', requireAdminApiToken, backtestRateLimit, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const league = typeof body.league === 'string' ? body.league.trim() : '';
    const countRaw = typeof body.count === 'number' ? body.count : Number(body.count ?? 8);

    if (!isValidLeagueSlug(league)) {
      res.status(400).json({ error: 'يرجى اختيار دوري مدعوم لإجراء الاختبار الرجعي' });
      return;
    }

    const safeCount = Number.isFinite(countRaw)
      ? Math.max(1, Math.min(120, Math.floor(countRaw)))
      : 8;

    try {
      const runResult = await runHistoricalWalkForwardBacktest(league, safeCount);
      const filters = parseBacktestFilters(body);
      const report = getBacktestReport(filters);
      res.json({ runResult, report });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تشغيل الاختبار الرجعي';
      console.error('[POST /api/backtest/historical] Failed:', { league, safeCount, message: msg, err });
      res.status(500).json({ error: `فشل الاختبار الرجعي الحقيقي: ${msg}` });
    }
  });

  // Guarantee ALL unknown /api/* routes return JSON 404 and NEVER fall through to Vite/SPA HTML fallback
  app.use('/api', (req, res) => {
    console.warn('[API 404]', req.method, req.originalUrl);
    res.status(404).json({
      error: `مسار API غير موجود: ${req.method} ${req.originalUrl}`,
    });
  });

  // Guarantee ANY unhandled synchronous/middleware errors under /api return JSON and NEVER HTML
  app.use('/api', (err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const msg = err instanceof Error ? err.message : 'خطأ داخلي غير متوقع في الخادم';
    console.error('[API Unhandled Error]', { method: req.method, url: req.originalUrl, message: msg, err });
    if (res.headersSent) return;
    res.status(500).json({ error: msg });
  });

  // Mount Vite middleware in development or serve static build in production
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(__dirname, 'dist', 'index.html'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  try {
    const restored = await restoreBacktestStoreFromCloud();
    console.info('[Backtest Store] Startup cloud restore completed', restored);
  } catch (error) {
    console.error('[Backtest Store] Startup cloud restore failed; continuing with local snapshot:', error);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FOOTBALL PREDICTOR AI listening on http://0.0.0.0:${PORT}`);
    startDailyHomeBackgroundScheduler();
    // Provider connectivity checks are on-demand via the status endpoint.
    // Do not ping all AI providers concurrently at server startup; match analysis
    // uses the sequential Gemini -> Groq -> Cloudflare -> OpenRouter fallback chain.
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
