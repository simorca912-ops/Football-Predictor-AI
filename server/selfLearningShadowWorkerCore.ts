import { randomUUID } from 'node:crypto';
import { SUPPORTED_LEAGUES } from '../src/shared/arabicNames.ts';
import type { UpcomingFixture } from '../src/shared/types.ts';
import { analyzeMatchPrediction, getLeagueTeamsAndFixtures } from './footballData.ts';
import { ensureLearningPredictionCloudPersisted, loadLearningPredictionStore } from './learningPredictionStore.ts';
import { loadAllPredictions, syncLearningPredictionResults } from './learningResultEvaluation.ts';
import { refreshSelfLearningShadowHistory } from './selfLearningShadowEngine.ts';
import {
  acquireLearningShadowLease,
  getSupabaseStorageStatus,
  releaseLearningShadowLease,
} from './supabaseStore.ts';

const SCOREBOARD_BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const CAPTURE_MARGIN_MS = 5 * 60 * 1000;
const MAX_LOOKAHEAD_MS = 14 * 24 * 60 * 60 * 1000;

interface ScoreboardEvent {
  id?: string;
  date?: string;
  competitions?: Array<{
    status?: { type?: { completed?: boolean; detail?: string; shortDetail?: string } };
    competitors?: Array<{
      id?: string;
      homeAway?: 'home' | 'away';
      team?: { id?: string; displayName?: string; logos?: Array<{ href?: string }> };
    }>;
  }>;
}

export function selfLearningShadowCaptureWindow(kickoffMs: number): { opensAt: number; closesAt: number } {
  if (!Number.isFinite(kickoffMs)) throw new Error('Invalid kickoff for shadow capture window.');
  const closesAt = kickoffMs - SIX_HOURS_MS;
  return { opensAt: closesAt - CAPTURE_MARGIN_MS, closesAt };
}

export function isSelfLearningShadowCaptureDue(nowMs: number, kickoffMs: number): boolean {
  const window = selfLearningShadowCaptureWindow(kickoffMs);
  return nowMs >= window.opensAt && nowMs <= window.closesAt;
}

export function parseSelfLearningShadowFixtures(events: ScoreboardEvent[], nowMs: number): UpcomingFixture[] {
  const fixtures: UpcomingFixture[] = [];
  for (const event of events) {
    const competition = event.competitions?.[0];
    const status = competition?.status?.type;
    const label = [status?.detail, status?.shortDetail].filter(Boolean).join(' ');
    if (!event.id || !event.date || !competition || status?.completed === true ||
        /postpon|cancel|suspend|abandon/i.test(label)) continue;
    const kickoff = Date.parse(event.date);
    if (!Number.isFinite(kickoff) || kickoff <= nowMs) continue;
    const home = competition.competitors?.find((item) => item.homeAway === 'home');
    const away = competition.competitors?.find((item) => item.homeAway === 'away');
    const homeId = home?.team?.id ?? home?.id;
    const awayId = away?.team?.id ?? away?.id;
    if (!homeId || !awayId || !home?.team?.displayName || !away?.team?.displayName) continue;
    fixtures.push({
      id: String(event.id),
      date: new Date(kickoff).toISOString(),
      homeTeamId: String(homeId),
      awayTeamId: String(awayId),
      homeTeamName: home.team.displayName,
      awayTeamName: away.team.displayName,
      homeLogo: home.team.logos?.[0]?.href ?? null,
      awayLogo: away.team.logos?.[0]?.href ?? null,
    });
  }
  return fixtures.sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.id.localeCompare(b.id));
}

function utcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
}

async function fetchUpcoming(leagueSlug: string, nowMs: number): Promise<UpcomingFixture[]> {
  const from = utcDateKey(nowMs);
  const to = utcDateKey(nowMs + MAX_LOOKAHEAD_MS);
  const url = SCOREBOARD_BASE + encodeURIComponent(leagueSlug) +
    '/scoreboard?dates=' + from + '-' + to + '&limit=1000';
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'SimouKoraLearningShadow/1.0' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error('ESPN scoreboard HTTP ' + response.status + ' for ' + leagueSlug);
  const data = await response.json() as { events?: ScoreboardEvent[] };
  return parseSelfLearningShadowFixtures(data.events ?? [], nowMs)
    .filter((fixture) => Date.parse(fixture.date) <= nowMs + MAX_LOOKAHEAD_MS);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      output[index] = await fn(items[index]);
    }
  }));
  return output;
}

export interface SelfLearningShadowWorkerSummary {
  acquired: boolean;
  leaguesScanned: number;
  dueFixtures: number;
  predictionsVerified: number;
  captureFailures: number;
  resultSync: Awaited<ReturnType<typeof syncLearningPredictionResults>> | null;
}

export async function runSelfLearningShadowWorkerOnce(): Promise<SelfLearningShadowWorkerSummary> {
  if (!getSupabaseStorageStatus().configured) {
    throw new Error('Self-learning shadow worker requires server-side Supabase credentials.');
  }
  const leaseKey = 'worker:self-learning-shadow-live-v1';
  const owner = randomUUID();
  const acquired = await acquireLearningShadowLease(leaseKey, owner, 1800);
  if (!acquired) {
    return { acquired: false, leaguesScanned: 0, dueFixtures: 0, predictionsVerified: 0, captureFailures: 0, resultSync: null };
  }

  try {
    // Restore prior outcomes before creating any new forecast so C/D only see eligible history.
    await refreshSelfLearningShadowHistory(true);
    const cloud = await loadAllPredictions(true);
    if (cloud.limitReached) throw new Error('Cloud prediction ledger is truncated; refusing to train from incomplete history.');
    const known = new Set(cloud.records
      .filter((record) => record.researchShadow?.captureSource === 'scheduled_worker')
      .map((record) => record.leagueSlug + ':' + record.eventId));
    const now = Date.now();

    const leagueScans = await mapLimit(SUPPORTED_LEAGUES, 3, async (league) => {
      const [catalog, fixtures] = await Promise.all([
        getLeagueTeamsAndFixtures(league.slug),
        fetchUpcoming(league.slug, now),
      ]);
      if (catalog.teams.length < 4) throw new Error('Incomplete team catalog for ' + league.slug);
      return { slug: league.slug, fixtures };
    });
    const due = leagueScans.flatMap((league) => league.fixtures
      .filter((fixture) => !known.has(league.slug + ':' + fixture.id) &&
        isSelfLearningShadowCaptureDue(now, Date.parse(fixture.date)))
      .map((fixture) => ({ leagueSlug: league.slug, fixture })));

    let verified = 0;
    let failures = 0;
    await mapLimit(due, 2, async ({ leagueSlug, fixture }) => {
      try {
        const kickoffMs = Date.parse(fixture.date);
        if (!isSelfLearningShadowCaptureDue(Date.now(), kickoffMs)) return;
        await analyzeMatchPrediction(leagueSlug, fixture.homeTeamId, fixture.awayTeamId, {
          skipAiAnalysis: true,
          skipBacktestSave: true,
          knownUpcomingMatchId: fixture.id,
          knownUpcomingMatchDate: fixture.date,
          requiredPredictionWindow: {
            opensAt: new Date(selfLearningShadowCaptureWindow(kickoffMs).opensAt).toISOString(),
            closesAt: new Date(selfLearningShadowCaptureWindow(kickoffMs).closesAt).toISOString(),
          },
          researchShadowCaptureSource: 'scheduled_worker',
        });
        const local = loadLearningPredictionStore().records.find((record) =>
          record.leagueSlug === leagueSlug && record.eventId === fixture.id &&
          record.researchShadow?.captureSource === 'scheduled_worker');
        if (!local) throw new Error('Forecast analysis did not create an immutable learning snapshot.');
        await ensureLearningPredictionCloudPersisted(local.id);
        verified++;
      } catch (error) {
        failures++;
        console.error('[Self-learning shadow worker] Capture failed', {
          leagueSlug, eventId: fixture.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });

    const resultSync = await syncLearningPredictionResults(10 * 60 * 1000, true, 'scheduled_worker');
    if (resultSync.cloudPredictionLimitReached) {
      throw new Error('Cloud prediction/result ledger reached its paging limit; refusing an incomplete shadow refresh.');
    }
    await refreshSelfLearningShadowHistory(true);
    if (failures > 0) throw new Error('Shadow worker had ' + failures + ' failed captures; scheduler should retry before the cutoff.');
    return {
      acquired: true,
      leaguesScanned: leagueScans.length,
      dueFixtures: due.length,
      predictionsVerified: verified,
      captureFailures: failures,
      resultSync,
    };
  } finally {
    await releaseLearningShadowLease(leaseKey, owner);
  }
}
