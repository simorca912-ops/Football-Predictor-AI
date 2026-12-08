import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LEAGUES } from '../src/shared/arabicNames.ts';
import {
  predictSimouHybridV3,
  type FrozenHybridV3Model,
} from '../src/shared/simouHybridV3.ts';
import type { UpcomingFixture } from '../src/shared/types.ts';
import {
  analyzeMatchPrediction,
  getLeagueTeamsAndFixtures,
  getMatchStatusByEventId,
} from './footballData.ts';
import { acquireSimouHybridLease, getSupabaseStorageStatus, releaseSimouHybridLease } from './supabaseStore.ts';
import { fetchLiveFeatureSnapshot } from './simouHybridLiveFeatures.ts';
import {
  listProspectiveOutcomes,
  listProspectivePredictions,
  saveProspectiveOutcome,
  saveProspectivePrediction,
  type SimouHybridProspectiveOutcome,
  type SimouHybridProspectivePrediction,
} from './simouHybridProspectiveStore.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODEL_PATH = resolve(__dirname, '..', 'artifacts', 'simou-hybrid-v3-frozen-model.json');
const MIN_LEAD_MS = 6 * 60 * 60 * 1000;
const CAPTURE_MARGIN_MS = 5 * 60 * 1000;
const CAPTURE_ALIGNMENT_MS = 5 * 60 * 1000;
const SCAN_INTERVAL_MS = 5 * 60 * 1000;
const RESULT_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const MAX_LOOKAHEAD_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_CAPTURE_RETRIES = 2;
const ESPN_SCOREBOARD_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';

interface ProspectiveScoreboardEvent {
  id?: string;
  date?: string;
  competitions?: Array<{
    status?: { type?: { completed?: boolean; detail?: string; shortDetail?: string } };
    competitors?: Array<{
      id?: string;
      homeAway?: 'home' | 'away';
      team?: { displayName?: string; logos?: Array<{ href?: string }> };
    }>;
  }>;
}

let started = false;
let scanInFlight = false;
let resultSyncInFlight = false;
const scheduledTimers = new Map<string, ReturnType<typeof setTimeout>>();
const captureInFlight = new Set<string>();
const captureAttempts = new Map<string, number>();
const knownPredictions = new Set<string>();
const knownOutcomes = new Set<string>();

function fixtureKey(slug: string, eventId: string): string {
  return slug + ':' + eventId;
}
function readFrozenModel(): FrozenHybridV3Model {
  const parsed = JSON.parse(readFileSync(MODEL_PATH, 'utf8')) as FrozenHybridV3Model;
  if (parsed.status !== 'FROZEN_FOR_PROSPECTIVE_TEST_ONLY' ||
      parsed.modelId !== 'simou-hybrid-v3-frozen-2026-12-08') {
    throw new Error('Frozen Hybrid V3 package failed its prospective-only identity guard.');
  }
  return parsed;
}
export function prospectiveCaptureWindow(kickoffMs: number): { triggerAtMs: number; cutoffAtMs: number } {
  if (!Number.isFinite(kickoffMs)) throw new Error('Invalid kickoff timestamp for prospective capture.');
  const cutoffAtMs = kickoffMs - MIN_LEAD_MS;
  return { triggerAtMs: cutoffAtMs - CAPTURE_MARGIN_MS, cutoffAtMs };
}
export function isInsideProspectiveCaptureWindow(nowMs: number, kickoffMs: number): boolean {
  const window = prospectiveCaptureWindow(kickoffMs);
  return nowMs >= window.triggerAtMs && nowMs <= window.cutoffAtMs;
}

/** A prediction is eligible only if inference and feature reconstruction finish before cutoff. */
export function isProspectiveCaptureValidAtSave(nowMs: number, kickoffMs: number, capturedAtMs: number): boolean {
  const { cutoffAtMs } = prospectiveCaptureWindow(kickoffMs);
  return Number.isFinite(nowMs) && Number.isFinite(capturedAtMs) &&
    nowMs <= cutoffAtMs && capturedAtMs <= cutoffAtMs &&
    capturedAtMs >= cutoffAtMs - CAPTURE_ALIGNMENT_MS;
}
function utcDateKey(timestamp: number): string {
  const iso = new Date(timestamp).toISOString();
  return iso.slice(0, 10).replace(/-/g, '');
}

/** Parse every event in a date-range scoreboard response. No 12-match UI slice. */
export function parseProspectiveScoreboardFixtures(
  events: ProspectiveScoreboardEvent[],
  nowMs: number,
): UpcomingFixture[] {
  const fixtures: UpcomingFixture[] = [];
  for (const event of events) {
    const competition = event.competitions?.[0];
    const status = competition?.status?.type;
    const statusLabel = [status?.detail, status?.shortDetail].filter(Boolean).join(' ');
    if (!event.id || !event.date || !competition || status?.completed === true ||
        /postpon|cancel|suspend|abandon/i.test(statusLabel)) continue;
    const kickoffMs = Date.parse(event.date);
    if (!Number.isFinite(kickoffMs) || kickoffMs <= nowMs) continue;
    const home = competition.competitors?.find(item => item.homeAway === 'home');
    const away = competition.competitors?.find(item => item.homeAway === 'away');
    if (!home?.id || !away?.id || !home.team?.displayName || !away.team?.displayName) continue;
    fixtures.push({
      id: String(event.id),
      date: new Date(kickoffMs).toISOString(),
      homeTeamId: String(home.id),
      awayTeamId: String(away.id),
      homeTeamName: home.team.displayName,
      awayTeamName: away.team.displayName,
      homeLogo: home.team.logos?.[0]?.href ?? null,
      awayLogo: away.team.logos?.[0]?.href ?? null,
    });
  }
  return fixtures.sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.id.localeCompare(b.id));
}

async function fetchProspectiveUpcomingFixtures(leagueSlug: string, nowMs: number): Promise<UpcomingFixture[]> {
  const start = utcDateKey(nowMs);
  const end = utcDateKey(nowMs + MAX_LOOKAHEAD_MS);
  const url = ESPN_SCOREBOARD_BASE + encodeURIComponent(leagueSlug) +
    '/scoreboard?dates=' + start + '-' + end + '&limit=1000';
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'SimouHybridResearch/1.0' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('ESPN date-range scoreboard HTTP ' + response.status + ' for ' + leagueSlug);
  const data = await response.json() as { events?: ProspectiveScoreboardEvent[] };
  return parseProspectiveScoreboardFixtures(data.events ?? [], nowMs)
    .filter(fixture => Date.parse(fixture.date) <= nowMs + MAX_LOOKAHEAD_MS);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      output[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return output;
}

async function captureFixture(
  model: FrozenHybridV3Model,
  leagueSlug: string,
  fixture: UpcomingFixture,
  teamIds: string[],
  allowInProcessRetry = true,
): Promise<boolean> {
  const key = fixtureKey(leagueSlug, fixture.id);
  if (knownPredictions.has(key) || captureInFlight.has(key)) return true;
  const kickoffMs = Date.parse(fixture.date);
  const { cutoffAtMs } = prospectiveCaptureWindow(kickoffMs);
  if (Date.now() > cutoffAtMs) {
    console.info('[Simou Hybrid Prospective] Skipped late capture', { leagueSlug, eventId: fixture.id });
    return false;
  }

  captureInFlight.add(key);
  try {
    // This is the exact production Poisson path. AI is skipped and the normal
    // backtest store is skipped; the returned learning-adjusted lambdas are saved.
    const production = await analyzeMatchPrediction(
      leagueSlug,
      fixture.homeTeamId,
      fixture.awayTeamId,
      {
        skipAiAnalysis: true,
        skipBacktestSave: true,
        knownUpcomingMatchId: fixture.id,
        knownUpcomingMatchDate: fixture.date,
      },
    );
    const capturedAt = production.generatedAt;
    const capturedMs = Date.parse(capturedAt);
    if (!Number.isFinite(capturedMs) || capturedMs > cutoffAtMs ||
        capturedMs < cutoffAtMs - CAPTURE_ALIGNMENT_MS) {
      throw new Error('Production prediction timestamp fell outside the five-minute pre-cutoff window.');
    }

    const live = await fetchLiveFeatureSnapshot(leagueSlug, fixture, teamIds, capturedAt);
    const baselinePoisson = {
      lambdaHome: production.poisson.lambdaHome,
      lambdaAway: production.poisson.lambdaAway,
    };
    const hybrid = predictSimouHybridV3(live.snapshot, baselinePoisson, model);
    const record: SimouHybridProspectivePrediction = {
      schemaVersion: 1,
      recordType: 'prediction',
      modelId: model.modelId,
      eventId: fixture.id,
      leagueSlug,
      kickoff: new Date(kickoffMs).toISOString(),
      capturedAt,
      homeTeamId: fixture.homeTeamId,
      awayTeamId: fixture.awayTeamId,
      featureSource: 'ESPN team schedules',
      informationCutoff: live.informationCutoff,
      hoursBeforeKickoff: (kickoffMs - capturedMs) / 3_600_000,
      priorFixtureIds: live.priorFixtureIds,
      baselinePoisson,
      hybrid,
      featureSnapshot: live.snapshot,
    };
    if (!isProspectiveCaptureValidAtSave(Date.now(), kickoffMs, capturedMs)) {
      throw new Error('Hybrid inference or feature reconstruction completed outside the six-hour pre-cutoff capture window; refusing late prospective capture.');
    }
    const saved = await saveProspectivePrediction(record);
    knownPredictions.add(key);
    captureAttempts.delete(key);
    console.info('[Simou Hybrid Prospective] Prediction recorded', {
      leagueSlug,
      eventId: fixture.id,
      modelId: model.modelId,
      saved,
      capturedAt,
      hoursBeforeKickoff: record.hoursBeforeKickoff,
      priorFixtures: live.priorFixtureIds.length,
    });
    return true;
  } catch (error) {
    const attempts = (captureAttempts.get(key) ?? 0) + 1;
    captureAttempts.set(key, attempts);
    const message = error instanceof Error ? error.message : String(error);
    console.error('[Simou Hybrid Prospective] Capture failed', { leagueSlug, eventId: fixture.id, attempts, message });
    if (allowInProcessRetry && attempts <= MAX_CAPTURE_RETRIES && Date.now() < cutoffAtMs - 5_000) {
      const timer = setTimeout(() => {
        scheduledTimers.delete(key);
        void captureFixture(model, leagueSlug, fixture, teamIds);
      }, 5_000);
      scheduledTimers.set(key, timer);
    } else {
      captureAttempts.delete(key);
    }
    return false;
  } finally {
    captureInFlight.delete(key);
  }
}

async function scanUpcomingFixtures(model: FrozenHybridV3Model, workerMode = false): Promise<void> {
  if (scanInFlight) return;
  scanInFlight = true;
  try {
    const now = Date.now();
    const leagues = await mapLimit(SUPPORTED_LEAGUES, 3, async league => {
      try {
        const [data, fixtures] = await Promise.all([
          getLeagueTeamsAndFixtures(league.slug),
          fetchProspectiveUpcomingFixtures(league.slug, now),
        ]);
        if (data.teams.length < 4) throw new Error('Incomplete league team catalog; refusing partial standings context.');
        return { slug: league.slug, teams: data.teams, fixtures };
      } catch (error) {
        console.warn('[Simou Hybrid Prospective] League scan failed', {
          leagueSlug: league.slug,
          message: error instanceof Error ? error.message : String(error),
        });
        return { slug: league.slug, teams: [], fixtures: [] };
      }
    });

    const successfulLeagueCount = leagues.filter(league => league.teams.length >= 4).length;
    if (workerMode && successfulLeagueCount === 0) {
      throw new Error('Worker scan failed for every supported competition; refusing a false-success invocation.');
    }
    const dueCaptures: Array<{ slug: string; fixture: UpcomingFixture; teamIds: string[] }> = [];
    for (const league of leagues) {
      const teamIds = league.teams.map(team => team.id);
      for (const fixture of league.fixtures) {
        const key = fixtureKey(league.slug, fixture.id);
        if (knownPredictions.has(key) || scheduledTimers.has(key) || captureInFlight.has(key)) continue;
        const kickoffMs = Date.parse(fixture.date);
        if (!Number.isFinite(kickoffMs) || kickoffMs <= now + MIN_LEAD_MS - CAPTURE_MARGIN_MS ||
            kickoffMs > now + MAX_LOOKAHEAD_MS) continue;
        const window = prospectiveCaptureWindow(kickoffMs);
        if (now > window.cutoffAtMs) continue;
        if (now >= window.triggerAtMs) {
          if (workerMode) dueCaptures.push({ slug: league.slug, fixture, teamIds });
          else void captureFixture(model, league.slug, fixture, teamIds);
        } else if (!workerMode) {
          const timer = setTimeout(() => {
            scheduledTimers.delete(key);
            void captureFixture(model, league.slug, fixture, teamIds);
          }, window.triggerAtMs - now);
          scheduledTimers.set(key, timer);
        }
      }
    }
    if (workerMode) {
      const captureResults = await mapLimit(dueCaptures, 2, item => captureFixture(model, item.slug, item.fixture, item.teamIds, false));
      const failedCaptures = captureResults.filter(saved => !saved).length;
      console.info('[Simou Hybrid Worker] Due-fixture scan completed', { dueCaptureCount: dueCaptures.length, failedCaptures, successfulLeagues: successfulLeagueCount, failedLeagues: leagues.length - successfulLeagueCount });
      if (failedCaptures > 0) throw new Error('Worker had ' + failedCaptures + ' due fixture capture failure(s); the next scheduled tick may retry before cutoff.');
    }
  } finally {
    scanInFlight = false;
  }
}

async function syncOfficialOutcomes(model: FrozenHybridV3Model): Promise<void> {
  if (resultSyncInFlight) return;
  resultSyncInFlight = true;
  try {
    const [predictions, outcomes] = await Promise.all([
      listProspectivePredictions(model.modelId),
      listProspectiveOutcomes(model.modelId),
    ]);
    const completedKeys = new Set(outcomes.map(record => fixtureKey(record.leagueSlug, record.eventId)));
    for (const outcome of outcomes) knownOutcomes.add(fixtureKey(outcome.leagueSlug, outcome.eventId));
    const due = predictions.filter(record =>
      Date.parse(record.kickoff) <= Date.now() &&
      !completedKeys.has(fixtureKey(record.leagueSlug, record.eventId)) &&
      !knownOutcomes.has(fixtureKey(record.leagueSlug, record.eventId))
    );
    await mapLimit(due, 3, async prediction => {
      try {
        const status = await getMatchStatusByEventId(
          prediction.leagueSlug,
          prediction.eventId,
          prediction.homeTeamId,
          prediction.awayTeamId,
        );
        if (status.state !== 'post' || !Number.isInteger(status.homeScore) || !Number.isInteger(status.awayScore) ||
            status.homeScore === null || status.awayScore === null) return;
        const outcome: SimouHybridProspectiveOutcome = {
          schemaVersion: 1,
          recordType: 'outcome',
          modelId: model.modelId,
          eventId: prediction.eventId,
          leagueSlug: prediction.leagueSlug,
          kickoff: prediction.kickoff,
          confirmedAt: status.checkedAt,
          recordedAt: new Date().toISOString(),
          homeGoals: status.homeScore,
          awayGoals: status.awayScore,
          source: 'ESPN official event result',
        };
        const saved = await saveProspectiveOutcome(outcome);
        knownOutcomes.add(fixtureKey(prediction.leagueSlug, prediction.eventId));
        console.info('[Simou Hybrid Prospective] Official outcome recorded', {
          leagueSlug: prediction.leagueSlug,
          eventId: prediction.eventId,
          score: status.homeScore + '-' + status.awayScore,
          saved,
        });
      } catch (error) {
        console.warn('[Simou Hybrid Prospective] Outcome sync failed', {
          leagueSlug: prediction.leagueSlug,
          eventId: prediction.eventId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
  } finally {
    resultSyncInFlight = false;
  }
}

/**
 * One-shot entry point for an externally scheduled Cloud Run Job.
 * It does not use process-local timers: every invocation scans and captures
 * only fixtures inside the five-minute early window, never after the six-hour cutoff.
 */
export async function runSimouHybridProspectiveWorkerOnce(): Promise<{ acquired: boolean }> {
  if (!getSupabaseStorageStatus().configured) {
    throw new Error('Hybrid prospective worker requires configured Supabase storage.');
  }
  const model = readFrozenModel();
  const leaseKey = 'worker:' + model.modelId;
  const leaseOwner = randomUUID();
  const acquired = await acquireSimouHybridLease(leaseKey, leaseOwner, 1800);
  if (!acquired) {
    console.info('[Simou Hybrid Worker] Another invocation owns the active lease; skipping this tick.');
    return { acquired: false };
  }

  try {
    const [predictions, outcomes] = await Promise.all([
      listProspectivePredictions(model.modelId),
      listProspectiveOutcomes(model.modelId),
    ]);
    knownPredictions.clear();
    knownOutcomes.clear();
    for (const record of predictions) knownPredictions.add(fixtureKey(record.leagueSlug, record.eventId));
    for (const record of outcomes) knownOutcomes.add(fixtureKey(record.leagueSlug, record.eventId));

    await scanUpcomingFixtures(model, true);
    await syncOfficialOutcomes(model);
    console.info('[Simou Hybrid Worker] Invocation completed', {
      modelId: model.modelId,
      competitions: SUPPORTED_LEAGUES.length,
      restoredPredictions: predictions.length,
      restoredOutcomes: outcomes.length,
    });
    return { acquired: true };
  } finally {
    await releaseSimouHybridLease(leaseKey, leaseOwner);
  }
}

/**
 * Starts only when explicitly enabled and cloud storage is configured.
 * The default is disabled; production Poisson and normal app behavior are untouched.
 */
export function startSimouHybridProspectiveCollector(): boolean {
  if (started) return true;
  if (process.env.SIMOU_HYBRID_V3_PROSPECTIVE_ENABLED !== 'true') {
    console.info('[Simou Hybrid Prospective] Collector disabled; set SIMOU_HYBRID_V3_PROSPECTIVE_ENABLED=true to opt in.');
    return false;
  }
  if (!getSupabaseStorageStatus().configured) {
    console.warn('[Simou Hybrid Prospective] Collector not started: Supabase storage is not configured.');
    return false;
  }

  let model: FrozenHybridV3Model;
  try {
    model = readFrozenModel();
  } catch (error) {
    console.error('[Simou Hybrid Prospective] Frozen model could not be loaded; collector remains disabled.', error);
    return false;
  }

  started = true;
  void Promise.all([
    listProspectivePredictions(model.modelId),
    listProspectiveOutcomes(model.modelId),
  ]).then(([predictions, outcomes]) => {
    for (const record of predictions) knownPredictions.add(fixtureKey(record.leagueSlug, record.eventId));
    for (const record of outcomes) knownOutcomes.add(fixtureKey(record.leagueSlug, record.eventId));
    return Promise.all([scanUpcomingFixtures(model), syncOfficialOutcomes(model)]);
  }).catch(error => {
    console.error('[Simou Hybrid Prospective] Initial cloud restore/scan failed:', error);
  });

  const scanTimer = setInterval(() => {
    void scanUpcomingFixtures(model).catch(error => {
      console.error('[Simou Hybrid Prospective] Scheduled fixture scan failed:', error);
    });
  }, SCAN_INTERVAL_MS);
  const outcomeTimer = setInterval(() => {
    void syncOfficialOutcomes(model).catch(error => {
      console.error('[Simou Hybrid Prospective] Scheduled outcome sync failed:', error);
    });
  }, RESULT_SYNC_INTERVAL_MS);
  scanTimer.unref?.();
  outcomeTimer.unref?.();
  console.info('[Simou Hybrid Prospective] Collector enabled', {
    modelId: model.modelId,
    competitions: SUPPORTED_LEAGUES.length,
    captureLeadHours: 6,
    storage: 'append-only Supabase records',
  });
  return true;
}
