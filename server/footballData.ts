import {
  buildCompetitionMeta,
  CATEGORY_LABELS_AR,
  classifyCompetition,
  SUPPORTED_LEAGUES,
  translateTeamName,
} from '../src/shared/arabicNames.ts';
import {
  ABSENCE_ATTACK_UNREPLACED_FACTOR,
  ABSENCE_DEFENSE_UNREPLACED_FACTOR,
  evaluateSingleModel,
  computeBacktestMetrics,
} from '../src/shared/backtestMetrics.ts';
import {
  analyzeBestBet,
  buildBestBetSnapshot,
  computeHalfTimeTeamStats,
  computeHistoricalMarketStats,
  evaluateBestBetOutcome,
} from '../src/shared/bestBet.ts';
import {
  calculateHtFtPoissonPrediction,
  calculatePoissonPrediction,
  calculateShrunkPoissonPrediction,
  applyLeagueRankAdjustment,
  computeAbsenceImpact,
  computePlayerHypotheticalMultipliers,
  computeSplitStats,
  computeTeamStrengths,
} from '../src/shared/poisson.ts';
import { buildDixonColesMarketModel } from '../src/shared/dixonColes.ts';
import { getAiProviderLabel } from '../src/shared/marketDisplay.ts';
import { getEspnSoccerTeamLogoUrl } from '../src/shared/teamLogo.ts';
import { isEligibleCompletedPriorFixture, selectHistoricalContextFixtures, BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS } from '../src/shared/backtestAsOf.ts';
import { shouldDiscoverUpcomingFixture } from '../src/shared/predictionGuards.ts';
import { buildPoissonLearningProfile } from './poissonLearning.ts';
import { getMoroccoDateKey } from './dailyHomeStore.ts';
import { isCompetitiveRecentFormEvent, selectCompetitiveRecentFormEvents } from '../src/shared/competitionFilter.ts';
import { parseEspnMatchStatus, type MatchStatusSnapshot } from '../src/shared/matchStatus.ts';
import { captureLearningPrediction } from './learningPredictionStore.ts';
import {
  filterBacktestRecords,
  insertHistoricalWalkForwardRecords,
  loadBacktestStore,
  makeBacktestRecordId,
  persistBacktestStoreToCloud,
  saveBacktestStore,
  upsertPreKickoffPrediction,
  type BacktestFilterOptions,
} from './backtestStore.ts';
import {
  playersMatch,
  verifyTeamAvailabilityAndLineups,
  type CurrentRosterAthlete,
  type RecentPlayerAppearance,
  type RecentPlayerMatchEntry,
} from './verificationService.ts';
import {
  buildDailyTop4Report,
  type DailyTop4EvaluatedInput,
} from '../src/shared/dailyTop4.ts';
import {
  buildBettingSlipReport,
  isBettingSlipKickoffEligible,
  type BettingSlipEvaluatedInput,
} from '../src/shared/bettingSlip.ts';
import {
  analyzeBettingSlipBatchWithGeminiAI,
  analyzeHtFtWithGeminiAI,
  analyzeMatchWithGeminiAI,
  GeminiAnalystError,
  getGeminiUsageSnapshot,
} from './geminiAnalyst.ts';
import type {
  AiBettingAnalysisReport,
  BacktestActualResult,
  BacktestPredictionRecord,
  BacktestSavedNotice,
  BacktestSummaryMetrics,
  BettingSlipReport,
  CongestionMetrics,
  DailyMatchesResponse,
  DailyMatchItem,
  DailyTop4ExcludedMatch,
  DailyTop4Report,
  DataQualityCheck,
  DataSourceRecord,
  DiscoveredCompetition,
  HeadToHeadMatch,
  HeadToHeadSummary,
  HtFtAiAnalysis,
  HtFtAiStatus,
  HtFtMatrixSummary,
  HtFtPredictionResponse,
  HtFtTeamSnapshot,
  InjuryDataQualityFactor,
  InjuryDataQualityReport,
  InjuryOrSuspension,
  LeagueInfo,
  LineupPlayer,
  MatchRecord,
  MissingDataWarning,
  PredictionResponse,
  RecalculationComparison,
  SeparatedConfidenceReport,
  SplitStats,
  TeamDetailedAnalysis,
  TeamLineupInfo,
  TeamSummary,
  UncertainKeyPlayerScenario,
  UpcomingFixture,
} from '../src/shared/types.ts';

interface CacheEntry {
  expiresAt: number;
  fetchedAt: string;
  data: unknown;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<{ data: unknown; fetchedAt: string }>>();
let cacheGeneration = 0;

export function isValidLeagueSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{1,64}$/i.test(slug);
}

export function isValidNumericId(id: string): boolean {
  return /^[0-9]{1,12}$/.test(id);
}

export function getLeagueInfo(slug: string, nameEn?: string): LeagueInfo {
  return buildCompetitionMeta(slug, nameEn);
}

const CATALOG_META_TTL_MS = 60 * 60 * 1000;
let catalogMetaCache: {
  expiresAt: number;
  data: { totalCatalogLeaguesCount: number; catalogPagesFetched: number; leagueSlugs: string[] };
} | null = null;

/** Clear source-response caches before an explicit homepage refresh. */
export function invalidateFootballDataCache(): void {
  cacheGeneration += 1;
  cache.clear();
  inFlightRequests.clear();
  catalogMetaCache = null;
}

async function fetchJsonCached<T>(
  url: string,
  headers?: Record<string, string>,
  bypassCache = false
): Promise<{ data: T; fetchedAt: string }> {
  const now = Date.now();
  if (!bypassCache) {
    const cached = cache.get(url);
    if (cached && cached.expiresAt > now) {
      return { data: cached.data as T, fetchedAt: cached.fetchedAt };
    }
    const existing = inFlightRequests.get(url);
    if (existing) {
      return existing as Promise<{ data: T; fetchedAt: string }>;
    }
  }

  const requestGeneration = cacheGeneration;
  const reqPromise = (async () => {
    const retryDelaysMs = [0, 450];
    let lastError: unknown = null;

    for (let attempt = 0; attempt < retryDelaysMs.length; attempt++) {
      if (retryDelaysMs[attempt] > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
      }
      try {
        const res = await fetch(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'FootballPredictorAI/1.0',
            ...(headers ?? {}),
          },
          signal: AbortSignal.timeout(9500),
        });

        if (!res.ok) {
          const err = new Error(`UPSTREAM_REQUEST_FAILED url=${url} status=${res.status} reason=HTTP ${res.status} from upstream data provider`);
          const isRetryableHttp = res.status === 429 || res.status >= 500;
          if (isRetryableHttp && attempt < retryDelaysMs.length - 1) {
            lastError = err;
            continue;
          }
          throw err;
        }

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        const rawText = await res.text();
        const trimmed = rawText.trim();
        if (
          trimmed.startsWith('<') ||
          (contentType.includes('text/html') && !contentType.includes('application/json'))
        ) {
          throw new Error(`استجابة غير متوقعة (HTML) من مصدر البيانات الرياضي (HTTP ${res.status})`);
        }
        let data: T;
        try {
          data = JSON.parse(rawText) as T;
        } catch {
          throw new Error(`بيانات JSON غير صالحة من مصدر البيانات الرياضي (HTTP ${res.status})`);
        }
        const fetchedAt = new Date().toISOString();
        if (requestGeneration === cacheGeneration) {
          cache.set(url, { expiresAt: Date.now() + CACHE_TTL_MS, fetchedAt, data });
        }
        return { data, fetchedAt };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const statusMatch = msg.match(/HTTP (\\d{3})/);
        const diagnosticError: Error = msg.startsWith('UPSTREAM_REQUEST_FAILED')
          ? (err instanceof Error ? err : new Error(msg))
          : new Error(`UPSTREAM_REQUEST_FAILED url=${url} status=${statusMatch?.[1] ?? 'NETWORK'} reason=${msg}`);
        lastError = diagnosticError;
        const isClient4xx = /^UPSTREAM_REQUEST_FAILED url=\S+ status=4(?!29)\d\d/.test(diagnosticError.message);
        if (isClient4xx || attempt === retryDelaysMs.length - 1) {
          throw diagnosticError;
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('تعذر الاتصال بمصدر البيانات الرياضي');
  })();

  if (!bypassCache) {
    inFlightRequests.set(url, reqPromise);
  }
  try {
    return await reqPromise;
  } finally {
    if (inFlightRequests.get(url) === reqPromise) inFlightRequests.delete(url);
  }
}

async function fetchTextCached(
  url: string
): Promise<{ text: string; fetchedAt: string }> {
  const now = Date.now();
  const cacheKey = `TEXT::${url}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { text: cached.data as string, fetchedAt: cached.fetchedAt };
  }
  const existing = inFlightRequests.get(cacheKey);
  if (existing) {
    const res = await existing;
    return { text: res.data as string, fetchedAt: res.fetchedAt };
  }

  const requestGeneration = cacheGeneration;
  const reqPromise = (async () => {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml, text/plain',
        'User-Agent': 'FootballPredictorAI/1.0',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from upstream news feed`);
    }

    const text = await res.text();
    const fetchedAt = new Date().toISOString();
    if (requestGeneration === cacheGeneration) {
      cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, fetchedAt, data: text });
    }
    return { data: text, fetchedAt };
  })();

  inFlightRequests.set(cacheKey, reqPromise);
  try {
    const res = await reqPromise;
    return { text: res.data as string, fetchedAt: res.fetchedAt };
  } finally {
    if (inFlightRequests.get(cacheKey) === reqPromise) inFlightRequests.delete(cacheKey);
  }
}

interface EspnTeamRaw {
  id: string;
  displayName: string;
  shortDisplayName?: string;
  abbreviation?: string;
  color?: string;
  logos?: Array<{ href?: string }>;
}

interface EspnTeamsResponse {
  sports?: Array<{
    leagues?: Array<{
      teams?: Array<{ team: EspnTeamRaw }>;
    }>;
  }>;
}

interface EspnScoreboardResponse {
  leagues?: Array<{ slug?: string; name?: string; abbreviation?: string; midsizeName?: string }>;
  events?: Array<{
    id: string;
    date: string;
    name?: string;
    shortName?: string;
    status?: { type?: { state?: 'pre' | 'in' | 'post'; completed?: boolean; shortDetail?: string; detail?: string } };
    competitions?: Array<{
      status?: { type?: { state?: 'pre' | 'in' | 'post'; completed?: boolean; shortDetail?: string; detail?: string } };
      competitors?: Array<{
        id: string;
        homeAway: 'home' | 'away';
        score?: string;
        team?: EspnTeamRaw;
      }>;
    }>;
  }>;
}

interface EspnScorepanelResponse {
  scores?: Array<{
    leagues?: Array<{ slug?: string; name?: string; abbreviation?: string; midsizeName?: string }>;
    events?: EspnScoreboardResponse['events'];
  }>;
}

interface EspnCoreLeaguesPage {
  count?: number;
  pageIndex?: number;
  pageSize?: number;
  pageCount?: number;
  items?: Array<{ $ref?: string }>;
}

export async function getLeagueTeamsAndFixtures(slug: string): Promise<{
  league: LeagueInfo;
  teams: TeamSummary[];
  upcomingFixtures: UpcomingFixture[];
}> {
  if (!isValidLeagueSlug(slug)) {
    throw new Error('المسابقة المختارة غير صالحة');
  }

  const [teamsRes, scoreboardRes] = await Promise.all([
    fetchJsonCached<EspnTeamsResponse>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/teams`
    ).catch(() => ({ data: {} as EspnTeamsResponse, fetchedAt: new Date().toISOString() })),
    fetchJsonCached<EspnScoreboardResponse>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard`
    ).catch(() => ({ data: { events: [] } as EspnScoreboardResponse, fetchedAt: new Date().toISOString() })),
  ]);

  const discoveredLeagueName = scoreboardRes.data.leagues?.[0]?.name;
  const league = getLeagueInfo(slug, discoveredLeagueName);

  // The default ESPN scoreboard can omit scheduled fixtures for these leagues.
  // Reuse the proven calendar-year request format so the league page can still
  // expose real upcoming fixtures when the default feed is empty.
  const fixtureEventsById = new Map<string, NonNullable<EspnScoreboardResponse['events']>[number]>();
  for (const event of scoreboardRes.data.events ?? []) {
    if (event.id) fixtureEventsById.set(String(event.id), event);
  }
  if (
    HISTORICAL_SCOREBOARD_ENRICHMENT_SLUGS.has(slug) &&
    !Array.from(fixtureEventsById.values()).some(
      (event) => new Date(event.date).getTime() > Date.now() &&
        !event.competitions?.[0]?.status?.type?.completed
    )
  ) {
    const currentYear = new Date().getUTCFullYear();
    const calendarResponses = await Promise.all(
      [currentYear, currentYear + 1].map((year) =>
        fetchJsonCached<EspnScoreboardResponse>(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${year}&limit=1000`
        ).catch(() => null)
      )
    );
    for (const response of calendarResponses) {
      for (const event of response?.data.events ?? []) {
        if (
          event.id &&
          new Date(event.date).getTime() > Date.now() &&
          !event.competitions?.[0]?.status?.type?.completed
        ) {
          fixtureEventsById.set(String(event.id), event);
        }
      }
    }
  }

  const teamMap = new Map<string, TeamSummary>();
  const rawTeams = teamsRes.data.sports?.[0]?.leagues?.[0]?.teams ?? [];
  for (const { team } of rawTeams) {
    const id = String(team.id);
    teamMap.set(id, {
      id,
      nameEn: team.displayName,
      nameAr: translateTeamName(team.displayName),
      shortName: team.shortDisplayName || team.displayName,
      abbreviation: team.abbreviation || '',
      logo: team.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(team.id),
      color: team.color ? `#${team.color}` : null,
    });
  }

  const upcomingFixtures: UpcomingFixture[] = [];
  for (const ev of fixtureEventsById.values()) {
    const comp = ev.competitions?.[0];
    const homeComp = comp?.competitors?.find((c) => c.homeAway === 'home');
    const awayComp = comp?.competitors?.find((c) => c.homeAway === 'away');
    if (homeComp?.team && !teamMap.has(String(homeComp.id))) {
      teamMap.set(String(homeComp.id), {
        id: String(homeComp.id),
        nameEn: homeComp.team.displayName,
        nameAr: translateTeamName(homeComp.team.displayName),
        shortName: homeComp.team.shortDisplayName || homeComp.team.displayName,
        abbreviation: homeComp.team.abbreviation || '',
        logo: homeComp.team.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(homeComp.id),
        color: homeComp.team.color ? `#${homeComp.team.color}` : null,
      });
    }
    if (awayComp?.team && !teamMap.has(String(awayComp.id))) {
      teamMap.set(String(awayComp.id), {
        id: String(awayComp.id),
        nameEn: awayComp.team.displayName,
        nameAr: translateTeamName(awayComp.team.displayName),
        shortName: awayComp.team.shortDisplayName || awayComp.team.displayName,
        abbreviation: awayComp.team.abbreviation || '',
        logo: awayComp.team.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(awayComp.id),
        color: awayComp.team.color ? `#${awayComp.team.color}` : null,
      });
    }

    if (!comp || comp.status?.type?.completed) continue;
    if (!homeComp?.team || !awayComp?.team) continue;

    upcomingFixtures.push({
      id: String(ev.id),
      date: ev.date,
      homeTeamId: String(homeComp.id),
      awayTeamId: String(awayComp.id),
      homeTeamName: translateTeamName(homeComp.team.displayName),
      awayTeamName: translateTeamName(awayComp.team.displayName),
      homeLogo: homeComp.team.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(homeComp.id),
      awayLogo: awayComp.team.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(awayComp.id),
    });
  }

  const teams = Array.from(teamMap.values()).sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar'));
  return { league, teams, upcomingFixtures: upcomingFixtures.slice(0, 12) };
}

async function fetchEspnCatalogPaginationMeta(): Promise<{
  totalCatalogLeaguesCount: number;
  catalogPagesFetched: number;
  leagueSlugs: string[];
}> {
  if (catalogMetaCache && catalogMetaCache.expiresAt > Date.now()) {
    return catalogMetaCache.data;
  }
  try {
    // ESPN's Core catalog exposes competition slugs through each league $ref.
    const page1 = await fetchJsonCached<EspnCoreLeaguesPage>(
      'https://sports.core.api.espn.com/v2/sports/soccer/leagues?limit=1000&page=1'
    );
    const pageCount = Math.max(1, Math.min(10, page1.data.pageCount ?? 1));
    const pages = [page1.data];
    if (pageCount > 1) {
      const extraPages = await Promise.all(
        Array.from({ length: pageCount - 1 }, (_, idx) =>
          fetchJsonCached<EspnCoreLeaguesPage>(
            `https://sports.core.api.espn.com/v2/sports/soccer/leagues?limit=1000&page=${idx + 2}`
          ).then((ep) => ep.data).catch(() => null)
        )
      );
      pages.push(...extraPages.filter((page): page is EspnCoreLeaguesPage => page !== null));
    }
    const leagueSlugs = Array.from(new Set(
      pages.flatMap((page) => (page.items ?? []).map((item) => {
        const match = item.$ref?.match(/\/leagues\/([^/?]+)/i);
        return match?.[1] ?? '';
      })).filter((slug) => isValidLeagueSlug(slug))
    ));
    const totalItems = pages.reduce((sum, page) => sum + (page.items?.length ?? 0), 0);
    const result = {
      totalCatalogLeaguesCount: page1.data.count ?? totalItems,
      catalogPagesFetched: pages.length,
      leagueSlugs,
    };
    catalogMetaCache = { expiresAt: Date.now() + CATALOG_META_TTL_MS, data: result };
    return result;
  } catch (error) {
    console.error('[ESPN Catalog] Discovery failed:', error instanceof Error ? error.message : String(error));
    return catalogMetaCache?.data ?? { totalCatalogLeaguesCount: 0, catalogPagesFetched: 0, leagueSlugs: [] };
  }
}

export async function getDailyMatchesByDate(dateInput?: string): Promise<DailyMatchesResponse> {
  const moroccoDateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DAILY_HOME_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const todayInMorocco = `${moroccoDateParts.find((part) => part.type === 'year')?.value}-${moroccoDateParts.find((part) => part.type === 'month')?.value}-${moroccoDateParts.find((part) => part.type === 'day')?.value}`;
  const cleanDate =
    dateInput && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
      ? dateInput
      : todayInMorocco;
  const yyyymmdd = cleanDate.replace(/-/g, '');

  let scorepanelErr: string | null = null;
  let allScoreboardErr: string | null = null;

  const [scorepanelRes, allScoreboardRes] = await Promise.all([
    fetchJsonCached<EspnScorepanelResponse>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/scorepanel?dates=${yyyymmdd}`
    ).catch((err) => {
      scorepanelErr = err instanceof Error ? err.message : 'فشل الاتصال بـ scorepanel';
      return null;
    }),
    fetchJsonCached<EspnScoreboardResponse>(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${yyyymmdd}`
    ).catch((err) => {
      allScoreboardErr = err instanceof Error ? err.message : 'فشل الاتصال بـ scoreboard';
      return null;
    }),
  ]);

  // Validate the expected arrays before reading provider payloads. A successful HTTP
  // response containing an unexpected JSON shape must not crash the whole route silently.
  const scorepanelBlocks = Array.isArray(scorepanelRes?.data?.scores) ? scorepanelRes.data.scores : [];
  const allScoreboardEvents = Array.isArray(allScoreboardRes?.data?.events) ? allScoreboardRes.data.events : [];
  const describePayload = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { kind: Array.isArray(value) ? 'array' : typeof value };
    }
    const payload = value as Record<string, unknown>;
    return {
      kind: 'object',
      keys: Object.keys(payload).slice(0, 16),
      eventsType: Array.isArray(payload.events) ? 'array' : typeof payload.events,
      scoresType: Array.isArray(payload.scores) ? 'array' : typeof payload.scores,
      error: typeof payload.error === 'string' ? payload.error.slice(0, 180) : undefined,
      message: typeof payload.message === 'string' ? payload.message.slice(0, 180) : undefined,
    };
  };
  const scorepanelEventCount = scorepanelBlocks.reduce(
    (total, block) => total + (Array.isArray(block.events) ? block.events.length : 0),
    0
  );
  const globalEventCount = scorepanelEventCount + allScoreboardEvents.length;
  console.info('[Daily Matches] ESPN global feeds:', {
    date: cleanDate,
    scorepanelBlocks: scorepanelBlocks.length,
    scorepanelEvents: scorepanelEventCount,
    allScoreboardEvents: allScoreboardEvents.length,
    scorepanelError: scorepanelErr,
    allScoreboardError: allScoreboardErr,
    scorepanelPayload: describePayload(scorepanelRes?.data),
    allScoreboardPayload: describePayload(allScoreboardRes?.data),
  });
  const shouldUseLeagueFallback = globalEventCount === 0;
  let catalogMeta = { totalCatalogLeaguesCount: 0, catalogPagesFetched: 0, leagueSlugs: [] as string[] };

  const fallbackLeagueScoreboards: Array<{
    slug: string;
    nameEn: string;
    data: EspnScoreboardResponse;
    fetchedAt: string;
  }> = [];

  if (shouldUseLeagueFallback) {
    // Only fetch the full competition catalog when both global feeds are empty.
    // Await it instead of racing a 3.5s timer: the catalog request itself may take
    // longer on a cold cache, and an early timeout silently reduced discovery to
    // the small curated league list.
    catalogMeta = await fetchEspnCatalogPaginationMeta();
    const knownLeagueNames = new Map(SUPPORTED_LEAGUES.map((league) => [league.slug, league.nameEn]));
    const fallbackSlugs = Array.from(new Set([
      ...SUPPORTED_LEAGUES.map((league) => league.slug),
      ...catalogMeta.leagueSlugs,
    ]));
    let fallbackCursor = 0;
    let fallbackRequestedCount = 0;
    let fallbackSucceededCount = 0;
    let fallbackNonEmptyCount = 0;
    let fallbackEmptyCount = 0;
    let fallbackFailedCount = 0;
    const fallbackErrorSamples: Array<{ slug: string; message: string }> = [];
    const fallbackPayloadSamples: Array<{ slug: string; payload: ReturnType<typeof describePayload> }> = [];
    // ESPN global feeds can be empty while fixtures exist in later catalog leagues.
    // Scan the full catalog in bounded workers rather than truncating at the first 80.
    const FALLBACK_CONCURRENCY = 8;
    const fallbackWorker = async () => {
      while (true) {
        const index = fallbackCursor++;
        if (index >= fallbackSlugs.length) return;
        const slug = fallbackSlugs[index];
        fallbackRequestedCount += 1;
        try {
          const res = await fetchJsonCached<EspnScoreboardResponse>(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${yyyymmdd}`
          );
          fallbackSucceededCount += 1;
          const events = Array.isArray(res.data?.events) ? res.data.events : [];
          if (events.length > 0) {
            fallbackNonEmptyCount += 1;
            fallbackLeagueScoreboards.push({
              slug,
              nameEn: res.data.leagues?.[0]?.name || knownLeagueNames.get(slug) || slug,
              data: res.data,
              fetchedAt: res.fetchedAt,
            });
          } else {
            fallbackEmptyCount += 1;
            if (fallbackPayloadSamples.length < 8) {
              fallbackPayloadSamples.push({ slug, payload: describePayload(res.data) });
            }
          }
        } catch (error) {
          fallbackFailedCount += 1;
          if (fallbackErrorSamples.length < 5) {
            fallbackErrorSamples.push({
              slug,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(FALLBACK_CONCURRENCY, fallbackSlugs.length) }, () => fallbackWorker())
    );

    // The per-day ESPN endpoint may return an empty payload even when the
    // calendar-year scoreboard contains real fixtures for the requested day.
    // Recover only the four explicitly approved leagues and exact requested date.
    const requestedCalendarYear = Number(cleanDate.slice(0, 4));
    const approvedLeagueDayResponses = await Promise.all(
      Array.from(HISTORICAL_SCOREBOARD_ENRICHMENT_SLUGS).map(async (slug) => ({
        slug,
        response: await fetchJsonCached<EspnScoreboardResponse>(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${requestedCalendarYear}&limit=1000`
        ).catch(() => null),
      }))
    );
    for (const { slug, response } of approvedLeagueDayResponses) {
      if (!response || fallbackLeagueScoreboards.some((item) => item.slug === slug)) continue;
      const exactDayEvents = (response.data.events ?? []).filter(
        (event) => String(event.date ?? '').slice(0, 10) === cleanDate
      );
      if (exactDayEvents.length > 0) {
        fallbackLeagueScoreboards.push({
          slug,
          nameEn: response.data.leagues?.[0]?.name || knownLeagueNames.get(slug) || slug,
          data: { ...response.data, events: exactDayEvents },
          fetchedAt: response.fetchedAt,
        });
      }
    }

    console.info('[Daily Matches] ESPN league fallback:', {
      date: cleanDate,
      catalogLeagues: catalogMeta.totalCatalogLeaguesCount,
      catalogPages: catalogMeta.catalogPagesFetched,
      catalogSlugs: catalogMeta.leagueSlugs.length,
      fallbackCandidates: fallbackSlugs.length,
      requested: fallbackRequestedCount,
      succeeded: fallbackSucceededCount,
      nonEmpty: fallbackNonEmptyCount,
      empty: fallbackEmptyCount,
      failed: fallbackFailedCount,
      matchesFromFallback: fallbackLeagueScoreboards.reduce((sum, item) => sum + (item.data.events?.length ?? 0), 0),
      errorSamples: fallbackErrorSamples,
      emptyPayloadSamples: fallbackPayloadSamples,
    });

    if (fallbackLeagueScoreboards.length === 0) {
      const diagnosticSummary = [
        `global(scorepanel=${scorepanelBlocks.length}/${scorepanelEventCount}, scoreboard=${allScoreboardEvents.length})`,
        `catalog(items=${catalogMeta.totalCatalogLeaguesCount}, pages=${catalogMeta.catalogPagesFetched}, slugs=${catalogMeta.leagueSlugs.length})`,
        `fallback(candidates=${fallbackSlugs.length}, requested=${fallbackRequestedCount}, ok=${fallbackSucceededCount}, nonEmpty=${fallbackNonEmptyCount}, empty=${fallbackEmptyCount}, failed=${fallbackFailedCount})`,
      ].join('; ');
      const failedRequests = fallbackFailedCount + Number(Boolean(scorepanelErr)) + Number(Boolean(allScoreboardErr));
      const details = [
        diagnosticSummary,
        scorepanelErr ? `Scorepanel: ${scorepanelErr}` : null,
        allScoreboardErr ? `Scoreboard: ${allScoreboardErr}` : null,
        fallbackErrorSamples.length > 0
          ? `Fallback errors: ${fallbackErrorSamples.map((item) => `${item.slug}=${item.message}`).join('; ')}`
          : null,
        `Payload shapes: scorepanel=${JSON.stringify(describePayload(scorepanelRes?.data))}; scoreboard=${JSON.stringify(describePayload(allScoreboardRes?.data))}`,
        fallbackPayloadSamples.length > 0
          ? `Fallback payload samples: ${JSON.stringify(fallbackPayloadSamples).slice(0, 1400)}`
          : null,
      ].filter(Boolean).join(' | ') || 'لم يُرجع ESPN مباريات من نقاط النهاية العامة أو الاحتياطية';
      console.error('[Daily Matches] Empty ESPN result diagnostics:', {
        date: cleanDate,
        scorepanelBlocks: scorepanelBlocks.length,
        scorepanelEvents: scorepanelEventCount,
        allScoreboardEvents: allScoreboardEvents.length,
        catalogLeagues: catalogMeta.totalCatalogLeaguesCount,
        catalogPages: catalogMeta.catalogPagesFetched,
        catalogSlugs: catalogMeta.leagueSlugs.length,
        fallbackCandidates: fallbackSlugs.length,
        fallbackRequestedCount,
        fallbackSucceededCount,
        fallbackNonEmptyCount,
        fallbackEmptyCount,
        fallbackFailedCount,
        fallbackErrorSamples,
        fallbackPayloadSamples,
      });
      const userMessage = failedRequests > 0
        ? 'تعذر جلب المباريات من مصدر البيانات'
        : 'ما لقيناش مباريات فمصدر البيانات';
      throw new Error(
        `${userMessage}. التشخيص: ${details}. لم يتم استبدال البيانات أو اختلاق مباريات.`
      );
    }
  }

  const nowIso = scorepanelRes?.fetchedAt || allScoreboardRes?.fetchedAt || new Date().toISOString();
  const seenEventIds = new Set<string>();
  const matches: DailyMatchItem[] = [];
  const compMap = new Map<string, DiscoveredCompetition>();
  const unverifiedItems: DailyMatchesResponse['unverifiedItems'] = [];
  const unresolvedLeagueEvents: Array<{
    ev: NonNullable<EspnScoreboardResponse['events']>[number];
    leagueNameEn: string;
  }> = [];

  const makeUnverifiedDailyMatch = (
    ev: NonNullable<EspnScoreboardResponse['events']>[number],
    leagueNameEn: string,
    reason: string
  ): DailyMatchItem => {
    const comp = ev.competitions?.[0];
    const home = comp?.competitors?.find((c) => c.homeAway === 'home');
    const away = comp?.competitors?.find((c) => c.homeAway === 'away');
    const category = classifyCompetition('unknown', leagueNameEn);
    const stateRaw = comp?.status?.type?.state || ev.status?.type?.state || 'pre';
    const statusState: DailyMatchItem['statusState'] =
      stateRaw === 'post' || comp?.status?.type?.completed ? 'post' : stateRaw === 'in' ? 'in' : 'pre';
    const eventNameParts = String(ev.name || ev.shortName || '').split(/\s+(?:vs\.?|v)\s+/i);
    const homeEn = home?.team?.displayName || eventNameParts[0] || 'Unknown team';
    const awayEn = away?.team?.displayName || eventNameParts[1] || 'Unknown team';
    return {
      eventId: String(ev.id || ''),
      date: ev.date || `${cleanDate}T12:00:00.000Z`,
      competitionSlug: 'unknown',
      competitionNameEn: leagueNameEn || 'Unknown competition',
      competitionNameAr: 'مسابقة غير محددة',
      category,
      categoryLabelAr: 'غير محدد',
      homeTeamId: home?.id ? String(home.id) : '',
      homeTeamNameEn: homeEn,
      homeTeamNameAr: translateTeamName(homeEn),
      homeLogo: home?.team?.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(home?.id),
      homeScore: home?.score !== undefined ? String(home.score) : null,
      awayTeamId: away?.id ? String(away.id) : '',
      awayTeamNameEn: awayEn,
      awayTeamNameAr: translateTeamName(awayEn),
      awayLogo: away?.team?.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(away?.id),
      awayScore: away?.score !== undefined ? String(away.score) : null,
      statusState,
      statusText: reason,
      verifiedTeamsData: false,
    };
  };

  const registerMatch = (
    ev: NonNullable<EspnScoreboardResponse['events']>[number],
    slug: string,
    leagueNameEn: string
  ) => {
    const eventId = String(ev.id || '').trim();
    if (!eventId || seenEventIds.has(eventId)) return;
    seenEventIds.add(eventId);

    const comp = ev.competitions?.[0];
    const homeComp = comp?.competitors?.find((c) => c.homeAway === 'home');
    const awayComp = comp?.competitors?.find((c) => c.homeAway === 'away');
    if (!homeComp?.team?.displayName || !awayComp?.team?.displayName) {
      const reason = 'بيانات الفريقين غير مكتملة في المصدر';
      unverifiedItems.push({
        eventId,
        matchName: ev.name || ev.shortName || `Event ${eventId}`,
        reason,
        match: makeUnverifiedDailyMatch(ev, leagueNameEn, reason),
      });
      return;
    }

    const meta = buildCompetitionMeta(slug, leagueNameEn);
    const category = meta.category ?? classifyCompetition(slug, leagueNameEn);
    const categoryLabelAr = CATEGORY_LABELS_AR[category];

    const existingComp = compMap.get(slug);
    if (existingComp) {
      existingComp.matchesCount += 1;
    } else {
      compMap.set(slug, {
        slug,
        nameEn: meta.nameEn,
        nameAr: meta.nameAr,
        countryAr: meta.countryAr,
        category,
        categoryLabelAr,
        matchesCount: 1,
      });
    }

    const stateRaw = comp?.status?.type?.state || ev.status?.type?.state || 'pre';
    const statusState: DailyMatchItem['statusState'] =
      stateRaw === 'post' || comp?.status?.type?.completed
        ? 'post'
        : stateRaw === 'in'
          ? 'in'
          : 'pre';
    const statusText =
      comp?.status?.type?.shortDetail ||
      ev.status?.type?.shortDetail ||
      (statusState === 'post' ? 'انتهت' : statusState === 'in' ? 'جارية' : 'مجدولة');

    matches.push({
      eventId,
      date: ev.date,
      competitionSlug: slug,
      competitionNameEn: meta.nameEn,
      competitionNameAr: meta.nameAr,
      category,
      categoryLabelAr,
      homeTeamId: String(homeComp.id),
      homeTeamNameEn: homeComp.team.displayName,
      homeTeamNameAr: translateTeamName(homeComp.team.displayName),
      homeLogo: homeComp.team.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(homeComp.id),
      homeScore: homeComp.score !== undefined ? String(homeComp.score) : null,
      awayTeamId: String(awayComp.id),
      awayTeamNameEn: awayComp.team.displayName,
      awayTeamNameAr: translateTeamName(awayComp.team.displayName),
      awayLogo: awayComp.team.logos?.[0]?.href || getEspnSoccerTeamLogoUrl(awayComp.id),
      awayScore: awayComp.score !== undefined ? String(awayComp.score) : null,
      statusState,
      statusText,
      verifiedTeamsData: isValidNumericId(String(homeComp.id)) && isValidNumericId(String(awayComp.id)),
    });
  };

  for (const scoreBlock of scorepanelBlocks) {
    const leagueObj = scoreBlock.leagues?.[0];
    const slug = leagueObj?.slug?.trim();
    const leagueNameEn = leagueObj?.name?.trim() || slug || 'Unknown Competition';
    if (!slug) {
      for (const ev of scoreBlock.events ?? []) {
        unresolvedLeagueEvents.push({ ev, leagueNameEn });
      }
      continue;
    }
    for (const ev of scoreBlock.events ?? []) {
      registerMatch(ev, slug, leagueNameEn);
    }
  }

  for (const fb of fallbackLeagueScoreboards) {
    for (const ev of fb.data.events ?? []) {
      registerMatch(ev, fb.slug, fb.nameEn);
    }
  }

  // Cross-check all/scoreboard so no match is silently missed if scorepanel omitted any event
  const extraEvents = Array.from(new Map([
    ...unresolvedLeagueEvents.map(({ ev }) => [String(ev.id), ev] as const),
    ...allScoreboardEvents
      .filter((ev) => ev.id && !seenEventIds.has(String(ev.id)))
      .map((ev) => [String(ev.id), ev] as const),
  ]).values());
  if (extraEvents.length > 0) {
    const resolvedExtras: Array<{
      ev: (typeof extraEvents)[number];
      lSlug: string | null;
      lName: string;
    }> = [];
    const EXTRA_CONCURRENCY = 6;
    let extraCursor = 0;
    const extraCap = extraEvents.length;
    const extraWorker = async () => {
      while (true) {
        const idx = extraCursor++;
        if (idx >= extraCap) break;
        const ev = extraEvents[idx];
        try {
          const sum = await fetchJsonCached<EspnSummaryResponse>(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${ev.id}`
          );
          const lSlug = sum.data.header?.league?.slug || sum.data.leagues?.[0]?.slug || null;
          const lName = sum.data.header?.league?.name || sum.data.leagues?.[0]?.name || lSlug || '';
          resolvedExtras.push({ ev, lSlug, lName });
        } catch {
          resolvedExtras.push({ ev, lSlug: null, lName: '' });
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(EXTRA_CONCURRENCY, extraCap) }, () => extraWorker())
    );
    for (const item of resolvedExtras) {
      if (item.lSlug && item.lSlug.toLowerCase() !== 'unknown' && isValidLeagueSlug(item.lSlug)) {
        registerMatch(item.ev, item.lSlug, item.lName);
      } else {
        const reason = 'تعذر استرجاع معرّف دوري صالح من ملخص المباراة؛ ستظهر بجودة ضعيفة وبدون احتمال Poisson.';
        unverifiedItems.push({
          eventId: String(item.ev.id),
          matchName: item.ev.name || item.ev.shortName || `Event ${item.ev.id}`,
          reason,
          match: makeUnverifiedDailyMatch(item.ev, item.lName || 'Unknown competition', reason),
        });
      }
    }
  }

  matches.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const competitions = Array.from(compMap.values()).sort(
    (a, b) => b.matchesCount - a.matchesCount
  );
  console.info('[Daily Matches] Normalization complete:', {
    date: cleanDate,
    rawGlobalEvents: globalEventCount,
    rawFallbackEvents: fallbackLeagueScoreboards.reduce((sum, item) => sum + (Array.isArray(item.data.events) ? item.data.events.length : 0), 0),
    normalizedVerifiedMatches: matches.length,
    normalizedUnverifiedMatches: unverifiedItems.length,
    competitions: competitions.length,
    finalTotal: matches.length + unverifiedItems.length,
  });

  return {
    date: cleanDate,
    totalMatchesFetched: matches.length,
    discoveredCompetitionsCount: competitions.length,
    totalCatalogLeaguesCount: catalogMeta.totalCatalogLeaguesCount,
    catalogPagesFetched: catalogMeta.catalogPagesFetched,
    sourceName: 'ESPN Global Soccer Scorepanel & Scoreboard API',
    sourceNote:
      'تُجلب جميع المباريات والمسابقات المتاحة فعلياً لهذا التاريخ من مصدر ESPN العالمي (الدوريات بمختلف درجاتها، الكؤوس المحلية، القارية، المنتخبات، والوديات) ولا يُدّعى تغطية أي مسابقة غير مدرجة في المصدر.',
    lastUpdatedAt: nowIso,
    unverifiedItems,
    competitions,
    matches,
  };
}


/** Fetch the selected fixture status from ESPN without trusting the shared source cache. */
export async function getMatchStatusByEventId(
  slug: string,
  eventId: string,
  homeTeamId: string,
  awayTeamId: string
): Promise<MatchStatusSnapshot> {
  if (!isValidLeagueSlug(slug) || !/^\d{1,12}$/.test(eventId) ||
      !/^\d{1,12}$/.test(homeTeamId) || !/^\d{1,12}$/.test(awayTeamId)) {
    throw new Error('معرفات المباراة غير صالحة للتحقق من الحالة');
  }
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/summary?event=${encodeURIComponent(eventId)}`;
  const response = await fetchJsonCached<EspnSummaryResponse>(url, undefined, true);
  return parseEspnMatchStatus(response.data, eventId, homeTeamId, awayTeamId, response.fetchedAt);
}

interface EspnStandingsResponse {
  children?: Array<{
    standings?: {
      entries?: Array<{
        team?: { id: string; displayName?: string };
        stats?: Array<{ name: string; value: number }>;
      }>;
    };
  }>;
}

interface EspnTeamDetailResponse {
  team?: EspnTeamRaw & {
    record?: {
      items?: Array<{
        stats?: Array<{ name: string; value: number }>;
      }>;
    };
  };
}

interface EspnScheduleEvent {
  id: string;
  date: string;
  name?: string;
  shortName?: string;
  league?: { name?: string; slug?: string; abbreviation?: string; shortName?: string; midsizeName?: string };
  season?: { name?: string; displayName?: string };
  seasonType?: { name?: string; abbreviation?: string };
  competitions?: Array<{
    name?: string;
    type?: { text?: string; slug?: string; abbreviation?: string };
    notes?: Array<{ headline?: string; type?: string }>;
    status?: { type?: { completed?: boolean; detail?: string; shortDetail?: string } };
    competitors?: Array<{
      id: string;
      homeAway: 'home' | 'away';
      score?: { value?: number; displayValue?: string };
      team?: EspnTeamRaw;
    }>;
  }>;
}

interface EspnScheduleResponse {
  events?: EspnScheduleEvent[];
}

/**
 * The four newly approved leagues need a complete current + previous-season
 * history fallback. ESPN's site scoreboard accepts calendar-year dates (not
 * arbitrary ranges), so fetch each required year with limit=1000 and filter
 * the events back to the two football-season windows.
 */
const HISTORICAL_SCOREBOARD_ENRICHMENT_SLUGS = new Set(['eng.2', 'bel.1', 'sco.1', 'gre.1']);

function normalizeScoreboardHistoryEvent(
  event: NonNullable<EspnScoreboardResponse['events']>[number]
): EspnScheduleEvent {
  return {
    ...event,
    competitions: (event.competitions ?? []).map((competition) => ({
      ...competition,
      status: {
        type: {
          completed: Boolean(
            competition.status?.type?.completed ??
            competition.status?.type?.state === 'post'
          ),
          detail: competition.status?.type?.detail,
          shortDetail: competition.status?.type?.shortDetail,
        },
      },
      competitors: (competition.competitors ?? []).map((competitor) => ({
        ...competitor,
        score: competitor.score == null
          ? undefined
          : {
              displayValue: String(competitor.score),
              value: Number(competitor.score),
            },
      })),
    })),
  } as EspnScheduleEvent;
}

async function fetchApprovedLeagueSeasonHistory(
  slug: string,
  teamId: string
): Promise<{ events: EspnScheduleEvent[]; fetchedAt: string | null }> {
  if (!HISTORICAL_SCOREBOARD_ENRICHMENT_SLUGS.has(slug)) {
    return { events: [], fetchedAt: null };
  }

  const now = new Date();
  const currentSeasonStartYear =
    now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const previousSeasonStartYear = currentSeasonStartYear - 1;
  const years = Array.from(new Set([
    previousSeasonStartYear,
    currentSeasonStartYear,
    ...(now.getUTCFullYear() > currentSeasonStartYear ? [now.getUTCFullYear()] : []),
  ]));
  const historyStart = Date.UTC(previousSeasonStartYear, 6, 1);
  const nowMs = now.getTime();

  const responses = await Promise.all(
    years.map((year) =>
      fetchJsonCached<EspnScoreboardResponse>(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${year}&limit=1000`
      ).catch((error) => {
        console.warn('[League season history] ESPN calendar-year request failed', {
          slug,
          year,
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      })
    )
  );

  const eventsById = new Map<string, EspnScheduleEvent>();
  for (const response of responses) {
    for (const rawEvent of response?.data.events ?? []) {
      const kickoffMs = new Date(rawEvent.date).getTime();
      const normalized = normalizeScoreboardHistoryEvent(rawEvent);
      const competition = normalized.competitions?.[0];
      const includesTeam = competition?.competitors?.some(
        (competitor) => String(competitor.id) === String(teamId)
      );
      if (
        normalized.id &&
        includesTeam &&
        competition?.status?.type?.completed &&
        Number.isFinite(kickoffMs) &&
        kickoffMs >= historyStart &&
        kickoffMs <= nowMs
      ) {
        eventsById.set(String(normalized.id), normalized);
      }
    }
  }

  const fetchedAt = responses
    .map((response) => response?.fetchedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null;

  return {
    events: Array.from(eventsById.values()),
    fetchedAt,
  };
}

interface EspnRosterBlock {
  team?: { id: string };
  formation?: string;
  roster?: Array<{
    starter?: boolean;
    subbedIn?: boolean;
    subbedOut?: boolean;
    jersey?: string;
    athlete?: { id?: string; displayName?: string; shortName?: string };
    position?: { abbreviation?: string; name?: string };
    stats?: Array<{ name: string; value: number }>;
    plays?: Array<{
      clock?: { displayValue?: string; value?: number };
      substitution?: boolean;
      redCard?: boolean;
    }>;
  }>;
}

interface EspnTeamRosterResponse {
  athletes?: Array<{
    displayName?: string;
    fullName?: string;
    shortName?: string;
    position?: { abbreviation?: string; displayName?: string; name?: string };
  }>;
}

interface EspnPickcenterItem {
  provider?: { displayName?: string; name?: string };
  overUnder?: number;
  overOdds?: number;
  underOdds?: number;
  homeTeamOdds?: { moneyLine?: number };
  awayTeamOdds?: { moneyLine?: number };
  drawOdds?: { moneyLine?: number };
  moneyline?: {
    home?: { close?: { odds?: string } };
    away?: { close?: { odds?: string } };
    draw?: { close?: { odds?: string } };
  };
}

interface EspnLastFiveGameItem {
  id?: string;
  gameDate?: string;
  homeTeamId?: string;
  awayTeamId?: string;
  homeTeamScore?: string;
  awayTeamScore?: string;
  opponent?: {
    id?: string;
    displayName?: string;
    logo?: string;
    logos?: Array<{ href?: string }>;
  };
}

interface EspnSummaryResponse {
  leagues?: Array<{ slug?: string; name?: string }>;
  header?: {
    id?: string;
    league?: { slug?: string; name?: string };
    competitions?: Array<{
      id?: string;
      date?: string;
      status?: { type?: { completed?: boolean; state?: string } };
      competitors?: Array<{
        id: string;
        homeAway: 'home' | 'away';
        score?: string;
        team?: { id?: string; displayName?: string };
        linescores?: Array<{ displayValue?: string; value?: number }>;
      }>;
    }>;
  };
  boxscore?: {
    teams?: Array<{
      team?: { id: string };
      statistics?: Array<{ name: string; displayValue: string }>;
    }>;
  };
  rosters?: EspnRosterBlock[];
  keyEvents?: Array<{
    type?: { text?: string; type?: string };
    scoringPlay?: boolean;
    period?: { number?: number };
    clock?: { value?: number; displayValue?: string };
    team?: { id?: string };
    participants?: Array<{
      athlete?: { id?: string; displayName?: string };
    }>;
  }>;
  lastFiveGames?: Array<{
    team?: { id?: string; displayName?: string };
    events?: EspnLastFiveGameItem[];
  }>;
  pickcenter?: EspnPickcenterItem[];
  odds?: EspnPickcenterItem[];
  news?:
    | Array<{
        headline?: string;
        description?: string;
        published?: string;
        links?: { web?: { href?: string } };
      }>
    | {
        articles?: Array<{
          headline?: string;
          description?: string;
          published?: string;
          links?: { web?: { href?: string } };
        }>;
      };
}

interface EspnInjuriesResponse {
  injuries?: Array<{
    id?: string;
    team?: { id?: string; displayName?: string };
    injuries?: Array<{
      athlete?: { displayName?: string; position?: { abbreviation?: string } };
      status?: string;
      details?: { type?: string; detail?: string };
    }>;
  }>;
}

interface StandingEntry {
  rank: number;
  points: number;
  gamesPlayed: number;
  ppg: number;
  pointsFor: number;
  pointsAgainst: number;
}

function getStatNum(stats: Array<{ name: string; value: number }> | undefined, name: string): number | null {
  const found = stats?.find((s) => s.name === name);
  return found && Number.isFinite(found.value) ? found.value : null;
}

function parseBoxStat(stats: Array<{ name: string; displayValue: string }> | undefined, name: string): number | null {
  const found = stats?.find((s) => s.name === name);
  if (!found) return null;
  const val = Number.parseFloat(found.displayValue);
  return Number.isFinite(val) ? val : null;
}

type PitchApiMatchSummary = {
  id: string;
  home_team?: { id?: string; name?: string };
  away_team?: { id?: string; name?: string };
  score_home?: number | null;
  score_away?: number | null;
  status?: string | null;
};

type PitchApiShot = { team_id?: string; expected_goals?: number };
type PitchApiXgBySide = { homeXG: number; awayXG: number };

function normalizePitchApiTeamName(value: string | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(fc|cf|sc|afc|club)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * PitchAPI is used only as a strict-match fallback for missing ESPN xG.
 * A fixture must match the UTC date, both home/away names and the final score.
 * We never infer xG from another match or from a team-level season average.
 */
async function fetchPitchApiXgForEvents(
  events: EspnScheduleEvent[]
): Promise<Map<string, PitchApiXgBySide>> {
  const result = new Map<string, PitchApiXgBySide>();
  const apiKey = process.env.PITCHAPI_API_KEY?.trim();
  if (!apiKey || events.length === 0) return result;

  const headers = { 'X-API-KEY': apiKey };
  const eventsByDate = new Map<string, EspnScheduleEvent[]>();
  for (const event of events) {
    const dateValue = event.date ? new Date(event.date) : null;
    if (!dateValue || !Number.isFinite(dateValue.getTime())) continue;
    const utcDate = dateValue.toISOString().slice(0, 10);
    const bucket = eventsByDate.get(utcDate) ?? [];
    bucket.push(event);
    eventsByDate.set(utcDate, bucket);
  }

  const dateResults = await Promise.all(
    Array.from(eventsByDate.entries()).map(async ([date, dateEvents]) => {
      try {
        const response = await fetchJsonCached<{ data?: { matches?: PitchApiMatchSummary[] } }>(
          `https://api.pitchapi.dev/v1/date/${date}`,
          headers
        );
        const matches = response.data.data?.matches ?? [];
        return { dateEvents, matches };
      } catch (error) {
        console.warn('[PitchAPI xG] Date lookup unavailable', {
          date,
          message: error instanceof Error ? error.message : String(error),
        });
        return { dateEvents, matches: [] as PitchApiMatchSummary[] };
      }
    })
  );

  const matched: Array<{ eventId: string; pitchMatchId: string; pitchHomeTeamId: string; pitchAwayTeamId: string }> = [];
  for (const { dateEvents, matches } of dateResults) {
    for (const event of dateEvents) {
      const comp = event.competitions?.[0];
      const home = comp?.competitors?.find((item) => item.homeAway === 'home');
      const away = comp?.competitors?.find((item) => item.homeAway === 'away');
      if (!home?.team?.displayName || !away?.team?.displayName) continue;
      const homeGoals = Number(home.score?.value ?? home.score?.displayValue ?? NaN);
      const awayGoals = Number(away.score?.value ?? away.score?.displayValue ?? NaN);
      if (!Number.isFinite(homeGoals) || !Number.isFinite(awayGoals)) continue;

      const homeName = normalizePitchApiTeamName(home.team.displayName);
      const awayName = normalizePitchApiTeamName(away.team.displayName);
      const candidates = matches.filter((match) =>
        normalizePitchApiTeamName(match.home_team?.name) === homeName &&
        normalizePitchApiTeamName(match.away_team?.name) === awayName &&
        match.score_home === homeGoals &&
        match.score_away === awayGoals
      );
      // Ambiguous same-day rematches are deliberately skipped instead of guessed.
      if (candidates.length !== 1) continue;
      const pitchHomeTeamId = candidates[0].home_team?.id;
      const pitchAwayTeamId = candidates[0].away_team?.id;
      if (!pitchHomeTeamId || !pitchAwayTeamId) continue;
      matched.push({
        eventId: String(event.id),
        pitchMatchId: candidates[0].id,
        pitchHomeTeamId,
        pitchAwayTeamId,
      });
    }
  }

  const shotResults = await Promise.all(
    matched.map(async ({ eventId, pitchMatchId, pitchHomeTeamId, pitchAwayTeamId }) => {
      try {
        const response = await fetchJsonCached<{
          data?: { periods?: Array<{ shots?: PitchApiShot[] }> };
        }>(`https://api.pitchapi.dev/v1/matches/${encodeURIComponent(pitchMatchId)}/shots`, headers);
        const periods = response.data.data?.periods;
        if (!Array.isArray(periods) || periods.length === 0 || periods.some((period) => !Array.isArray(period.shots))) {
          return null;
        }
        const shots = periods.flatMap((period) => period.shots ?? []);
        if (shots.length === 0) return null;
        const totals = new Map<string, number>();
        for (const shot of shots) {
          const teamId = String(shot.team_id ?? '');
          const xg = Number(shot.expected_goals);
          if (!teamId || !Number.isFinite(xg) || xg < 0 || xg > 1) continue;
          totals.set(teamId, (totals.get(teamId) ?? 0) + xg);
        }
        if (totals.size < 1) return null;

        // Team IDs are already supplied by the matched date fixture.
        const homeXG = totals.get(pitchHomeTeamId);
        const awayXG = totals.get(pitchAwayTeamId);
        if (homeXG === undefined || awayXG === undefined) return null;
        return { eventId, values: { homeXG, awayXG } as PitchApiXgBySide };
      } catch (error) {
        console.warn('[PitchAPI xG] Shot lookup unavailable', {
          eventId,
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      }
    })
  );

  for (const item of shotResults) {
    if (item) result.set(item.eventId, item.values);
  }
  return result;
}


type UnderstatXgBySide = { homeXG: number; awayXG: number };
type UnderstatMatchRecord = Record<string, unknown>;
type UnderstatApiResponse = Record<string, unknown> | UnderstatMatchRecord[];

const UNDERSTAT_LEAGUE_BY_ESPN_SLUG: Record<string, string> = {
  'eng.1': 'EPL',
  'esp.1': 'La_liga',
  'ger.1': 'Bundesliga',
  'ita.1': 'Serie_A',
  'fra.1': 'Ligue_1',
  'rus.1': 'RFPL',
};
const UNDERSTAT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const understatLeagueCache = new Map<string, {
  expiresAt: number;
  matches: UnderstatMatchRecord[];
}>();
const understatLeagueInFlight = new Map<string, Promise<UnderstatMatchRecord[]>>();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function firstRecordValue(record: Record<string, unknown> | null, keys: string[]): unknown {
  if (!record) return undefined;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function parseFiniteNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getUnderstatResponseMatches(payload: UnderstatApiResponse): UnderstatMatchRecord[] {
  if (Array.isArray(payload)) return payload;
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  const candidates = [
    root?.matches, root?.fixtures, root?.items, root?.results,
    Array.isArray(root?.data) ? root.data : undefined,
    data?.matches, data?.fixtures, data?.items, data?.results,
    Array.isArray(data?.data) ? data.data : undefined,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter((item): item is UnderstatMatchRecord => Boolean(asRecord(item)));
    }
  }
  return [];
}

function getUnderstatMatchDate(match: UnderstatMatchRecord): string | null {
  const rawDate = firstRecordValue(match, ['date', 'datetime', 'kickoff', 'start_time', 'match_date']);
  if (typeof rawDate === 'string' && rawDate.trim()) {
    const parsed = new Date(rawDate);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
  }
  const unix = parseFiniteNumber(firstRecordValue(match, ['date_unix', 'timestamp']));
  if (unix !== null) {
    const parsed = new Date(unix < 10_000_000_000 ? unix * 1000 : unix);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
  }
  return null;
}

function getUnderstatTeamName(match: UnderstatMatchRecord, side: 'home' | 'away'): string {
  const team = asRecord(firstRecordValue(match, side === 'home'
    ? ['home_team', 'home', 'h']
    : ['away_team', 'away', 'a']));
  const direct = firstRecordValue(match, side === 'home'
    ? ['home_team_name', 'home_name']
    : ['away_team_name', 'away_name']);
  const name = firstRecordValue(team, ['name', 'title', 'display_name', 'short_title']) ?? direct;
  return typeof name === 'string' ? name : '';
}

function getUnderstatScore(match: UnderstatMatchRecord, side: 'home' | 'away'): number | null {
  const score = asRecord(firstRecordValue(match, ['score', 'goals']));
  const direct = firstRecordValue(match, side === 'home'
    ? ['home_score', 'score_home']
    : ['away_score', 'score_away']);
  return parseFiniteNumber(firstRecordValue(score, side === 'home'
    ? ['home', 'h', 'home_score']
    : ['away', 'a', 'away_score']) ?? direct);
}

function getUnderstatXg(match: UnderstatMatchRecord, side: 'home' | 'away'): number | null {
  const xg = asRecord(firstRecordValue(match, ['xg', 'xG', 'expected_goals']));
  const direct = firstRecordValue(match, side === 'home'
    ? ['home_xg', 'xg_home', 'home_expected_goals']
    : ['away_xg', 'xg_away', 'away_expected_goals']);
  const value = firstRecordValue(xg, side === 'home'
    ? ['home', 'h', 'home_xg']
    : ['away', 'a', 'away_xg']) ?? direct;
  const parsed = parseFiniteNumber(value);
  return parsed !== null && parsed >= 0 && parsed <= 15 ? parsed : null;
}

function getUnderstatSeason(dateValue: string): number | null {
  const date = new Date(dateValue);
  if (!Number.isFinite(date.getTime())) return null;
  const year = date.getUTCFullYear();
  return date.getUTCMonth() >= 6 ? year : year - 1;
}

async function fetchUnderstatLeagueMatches(
  league: string,
  season: number,
  apiKey: string
): Promise<UnderstatMatchRecord[]> {
  const cacheKey = league + ':' + season;
  const cached = understatLeagueCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.matches;
  const existing = understatLeagueInFlight.get(cacheKey);
  if (existing) return existing;

  const request = (async () => {
    const url = new URL('https://api.api.sh/understat/v1/league-matches');
    url.searchParams.set('league', league);
    url.searchParams.set('season', String(season));
    url.searchParams.set('status', 'finished');
    url.searchParams.set('raw', '1');
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'x-api-key': apiKey },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new Error('API.SH Understat HTTP ' + response.status);
    }
    const payload = await response.json() as UnderstatApiResponse;
    const matches = getUnderstatResponseMatches(payload);
    if (matches.length === 0) {
      throw new Error('API.SH Understat returned no readable match list');
    }
    understatLeagueCache.set(cacheKey, {
      expiresAt: Date.now() + UNDERSTAT_CACHE_TTL_MS,
      matches,
    });
    return matches;
  })();

  understatLeagueInFlight.set(cacheKey, request);
  try {
    return await request;
  } finally {
    understatLeagueInFlight.delete(cacheKey);
  }
}

/**
 * API.SH/Understat is the third and final xG fallback after ESPN and PitchAPI.
 * Only exact UTC date, home/away team names and final scores are accepted.
 * The API is limited to Understat's six supported leagues; unmatched data is ignored.
 */
async function fetchUnderstatXgForEvents(
  events: EspnScheduleEvent[],
  espnLeagueSlug: string
): Promise<Map<string, UnderstatXgBySide>> {
  const result = new Map<string, UnderstatXgBySide>();
  const apiKey = process.env.APISH_API_KEY?.trim();
  const understatLeague = UNDERSTAT_LEAGUE_BY_ESPN_SLUG[espnLeagueSlug];
  if (!apiKey || !understatLeague || events.length === 0) return result;

  const eventsBySeason = new Map<number, EspnScheduleEvent[]>();
  for (const event of events) {
    const season = getUnderstatSeason(event.date);
    if (season === null) continue;
    const group = eventsBySeason.get(season) ?? [];
    group.push(event);
    eventsBySeason.set(season, group);
  }

  const seasonResults = await Promise.all(
    Array.from(eventsBySeason.entries()).map(async ([season, seasonEvents]) => {
      try {
        const matches = await fetchUnderstatLeagueMatches(understatLeague, season, apiKey);
        return { seasonEvents, matches };
      } catch (error) {
        console.warn('[API.SH Understat xG] League lookup unavailable', {
          league: understatLeague,
          season,
          message: error instanceof Error ? error.message : String(error),
        });
        return { seasonEvents, matches: [] as UnderstatMatchRecord[] };
      }
    })
  );

  for (const { seasonEvents, matches } of seasonResults) {
    for (const event of seasonEvents) {
      const comp = event.competitions?.[0];
      const home = comp?.competitors?.find((item) => item.homeAway === 'home');
      const away = comp?.competitors?.find((item) => item.homeAway === 'away');
      if (!home?.team?.displayName || !away?.team?.displayName) continue;
      const homeGoals = Number(home.score?.value ?? home.score?.displayValue ?? NaN);
      const awayGoals = Number(away.score?.value ?? away.score?.displayValue ?? NaN);
      if (!Number.isFinite(homeGoals) || !Number.isFinite(awayGoals)) continue;

      const eventDate = new Date(event.date);
      if (!Number.isFinite(eventDate.getTime())) continue;
      const eventDateKey = eventDate.toISOString().slice(0, 10);
      const homeName = normalizePitchApiTeamName(home.team.displayName);
      const awayName = normalizePitchApiTeamName(away.team.displayName);
      const candidates = matches.filter((match) =>
        getUnderstatMatchDate(match) === eventDateKey &&
        normalizePitchApiTeamName(getUnderstatTeamName(match, 'home')) === homeName &&
        normalizePitchApiTeamName(getUnderstatTeamName(match, 'away')) === awayName &&
        getUnderstatScore(match, 'home') === homeGoals &&
        getUnderstatScore(match, 'away') === awayGoals
      );
      if (candidates.length !== 1) continue;

      const homeXG = getUnderstatXg(candidates[0], 'home');
      const awayXG = getUnderstatXg(candidates[0], 'away');
      if (homeXG === null || awayXG === null) continue;
      result.set(String(event.id), { homeXG, awayXG });
    }
  }
  return result;
}

function extractHalfTimeGoalsFromSummary(
  summary: EspnSummaryResponse | null,
  teamId: string,
  oppId: string,
  totalFor: number,
  totalAgainst: number
): {
  firstHalfGoalsFor: number | null;
  firstHalfGoalsAgainst: number | null;
  secondHalfGoalsFor: number | null;
  secondHalfGoalsAgainst: number | null;
} {
  const comps = summary?.header?.competitions?.[0]?.competitors;
  if (comps && comps.length >= 2) {
    const ourC = comps.find((c) => String(c.id) === String(teamId));
    const oppC = comps.find((c) => String(c.id) === String(oppId));
    const ourLs = ourC?.linescores ?? [];
    const oppLs = oppC?.linescores ?? [];
    if (ourLs.length >= 2 && oppLs.length >= 2) {
      const h1 = Number.parseInt(String(ourLs[0]?.value ?? ourLs[0]?.displayValue ?? ''), 10);
      const h2 = Number.parseInt(String(ourLs[1]?.value ?? ourLs[1]?.displayValue ?? ''), 10);
      const a1 = Number.parseInt(String(oppLs[0]?.value ?? oppLs[0]?.displayValue ?? ''), 10);
      const a2 = Number.parseInt(String(oppLs[1]?.value ?? oppLs[1]?.displayValue ?? ''), 10);
      if (
        Number.isFinite(h1) &&
        Number.isFinite(h2) &&
        Number.isFinite(a1) &&
        Number.isFinite(a2) &&
        h1 >= 0 &&
        h2 >= 0 &&
        a1 >= 0 &&
        a2 >= 0
      ) {
        return {
          firstHalfGoalsFor: h1,
          firstHalfGoalsAgainst: a1,
          secondHalfGoalsFor: h2,
          secondHalfGoalsAgainst: a2,
        };
      }
    }
  }

  // Fallback: scoring keyEvents with period number 1/2 if counts match final score
  const scoringEvents = (summary?.keyEvents ?? []).filter(
    (ke) => ke.scoringPlay && (ke.period?.number === 1 || ke.period?.number === 2)
  );
  if (scoringEvents.length > 0 && scoringEvents.length === totalFor + totalAgainst) {
    let h1 = 0;
    let h2 = 0;
    let a1 = 0;
    let a2 = 0;
    for (const ke of scoringEvents) {
      const tid = String(ke.team?.id ?? '');
      const pNum = ke.period?.number;
      if (tid === String(teamId)) {
        if (pNum === 1) h1++;
        else h2++;
      } else if (tid === String(oppId)) {
        if (pNum === 1) a1++;
        else a2++;
      }
    }
    if (h1 + h2 === totalFor && a1 + a2 === totalAgainst) {
      return {
        firstHalfGoalsFor: h1,
        firstHalfGoalsAgainst: a1,
        secondHalfGoalsFor: h2,
        secondHalfGoalsAgainst: a2,
      };
    }
  }

  return {
    firstHalfGoalsFor: null,
    firstHalfGoalsAgainst: null,
    secondHalfGoalsFor: null,
    secondHalfGoalsAgainst: null,
  };
}

function parseSeasonSplit(
  stats: Array<{ name: string; value: number }> | undefined,
  venue: 'home' | 'away'
): SplitStats | null {
  if (!stats || stats.length === 0) return null;
  const prefix = venue;
  const played = getStatNum(stats, `${prefix}GamesPlayed`);
  const wins = getStatNum(stats, `${prefix}Wins`);
  const draws = getStatNum(stats, `${prefix}Ties`);
  const losses = getStatNum(stats, `${prefix}Losses`);
  const goalsFor = getStatNum(stats, `${prefix}PointsFor`);
  const goalsAgainst = getStatNum(stats, `${prefix}PointsAgainst`);

  if (played === null || played === 0 || goalsFor === null || goalsAgainst === null) {
    return null;
  }

  return {
    played,
    wins: wins ?? 0,
    draws: draws ?? 0,
    losses: losses ?? 0,
    goalsFor,
    goalsAgainst,
    avgGoalsFor: Number((goalsFor / played).toFixed(2)),
    avgGoalsAgainst: Number((goalsAgainst / played).toFixed(2)),
    cleanSheets: 0,
  };
}

function parseSeasonOverall(
  stats: Array<{ name: string; value: number }> | undefined,
  seasonHome: SplitStats | null,
  seasonAway: SplitStats | null
): SplitStats | null {
  if (!stats || stats.length === 0) return null;
  const played = getStatNum(stats, 'gamesPlayed') ?? getStatNum(stats, 'totalGamesPlayed');
  const goalsFor = getStatNum(stats, 'pointsFor') ?? getStatNum(stats, 'totalPointsFor');
  const goalsAgainst = getStatNum(stats, 'pointsAgainst') ?? getStatNum(stats, 'totalPointsAgainst');

  if (played !== null && played > 0 && goalsFor !== null && goalsAgainst !== null) {
    return {
      played,
      wins: getStatNum(stats, 'wins') ?? 0,
      draws: getStatNum(stats, 'ties') ?? 0,
      losses: getStatNum(stats, 'losses') ?? 0,
      goalsFor,
      goalsAgainst,
      avgGoalsFor: Number((goalsFor / played).toFixed(2)),
      avgGoalsAgainst: Number((goalsAgainst / played).toFixed(2)),
      cleanSheets: 0,
    };
  }

  // Safe fallback: combine the complete home and away season splits only when both exist.
  if (seasonHome && seasonAway) {
    const totalPlayed = seasonHome.played + seasonAway.played;
    if (totalPlayed <= 0) return null;
    const totalFor = seasonHome.goalsFor + seasonAway.goalsFor;
    const totalAgainst = seasonHome.goalsAgainst + seasonAway.goalsAgainst;
    return {
      played: totalPlayed,
      wins: seasonHome.wins + seasonAway.wins,
      draws: seasonHome.draws + seasonAway.draws,
      losses: seasonHome.losses + seasonAway.losses,
      goalsFor: totalFor,
      goalsAgainst: totalAgainst,
      avgGoalsFor: Number((totalFor / totalPlayed).toFixed(2)),
      avgGoalsAgainst: Number((totalAgainst / totalPlayed).toFixed(2)),
      cleanSheets: seasonHome.cleanSheets + seasonAway.cleanSheets,
    };
  }
  return null;
}

function extractLineupFromRosters(
  rosters: EspnRosterBlock[] | undefined,
  teamId: string,
  isOfficialUpcoming: boolean,
  matchDate: string | null
): TeamLineupInfo | null {
  if (!rosters || rosters.length === 0) return null;
  const teamBlock = rosters.find((r) => String(r.team?.id) === String(teamId));
  if (!teamBlock?.roster || teamBlock.roster.length === 0) return null;

  const starters: LineupPlayer[] = teamBlock.roster
    .filter((p) => p.starter && p.athlete?.displayName)
    .map((p) => ({
      name: p.athlete?.shortName || p.athlete?.displayName || '',
      jersey: p.jersey || null,
      position: p.position?.abbreviation || null,
      starter: true,
    }));

  if (isOfficialUpcoming && starters.length < 11) {
    return null;
  }
  if (starters.length === 0 && !teamBlock.formation) {
    return null;
  }

  return {
    formation: teamBlock.formation || null,
    starters,
    isOfficialUpcoming,
    matchDate,
    source: isOfficialUpcoming ? 'التشكيلة الرسمية للمباراة القادمة (ESPN)' : 'تشكيلة آخر مباراة مكتملة (ESPN)',
  };
}

function computeCongestion(
  completedEvents: EspnScheduleEvent[],
  upcomingEvents: EspnScheduleEvent[]
): CongestionMetrics {
  const nowMs = Date.now();
  const sortedCompleted = [...completedEvents].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
  const lastMatch = sortedCompleted[sortedCompleted.length - 1];
  const prevMatch = sortedCompleted.length >= 2 ? sortedCompleted[sortedCompleted.length - 2] : null;

  const lastMs = lastMatch ? new Date(lastMatch.date).getTime() : null;
  const prevMs = prevMatch ? new Date(prevMatch.date).getTime() : null;

  const daysSinceLastMatch =
    lastMs !== null && Number.isFinite(lastMs)
      ? Math.max(0, Math.round((nowMs - lastMs) / (1000 * 60 * 60 * 24)))
      : null;

  const restDaysBetweenLastTwo =
    lastMs !== null && prevMs !== null && Number.isFinite(lastMs) && Number.isFinite(prevMs)
      ? Math.max(0, Math.round((lastMs - prevMs) / (1000 * 60 * 60 * 24)))
      : null;

  const fourteenDaysAgo = nowMs - 14 * 24 * 60 * 60 * 1000;
  const matchesInLast14Days = completedEvents.filter((ev) => {
    const t = new Date(ev.date).getTime();
    return Number.isFinite(t) && t >= fourteenDaysAgo && t <= nowMs;
  }).length;

  const futureEvents = upcomingEvents
    .filter((ev) => new Date(ev.date).getTime() >= nowMs - 3 * 3600 * 1000)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const nextEv = futureEvents[0] ?? null;
  const daysToNextMatch = nextEv
    ? Math.max(0, Math.round((new Date(nextEv.date).getTime() - nowMs) / (1000 * 60 * 60 * 24)))
    : null;

  let level: CongestionMetrics['level'] = 'غير متاح';
  let fatigueLabel = 'غير متاح';
  if (daysSinceLastMatch !== null) {
    if (matchesInLast14Days >= 4 || (daysSinceLastMatch <= 3 && daysToNextMatch !== null && daysToNextMatch <= 3)) {
      level = 'مرتفع';
      fatigueLabel = 'إرهاق مرتفع (تلاحق مباريات)';
    } else if (matchesInLast14Days >= 3 || daysSinceLastMatch <= 4) {
      level = 'متوسط';
      fatigueLabel = 'إجهاد متوسط';
    } else {
      level = 'منخفض';
      fatigueLabel = 'مرتاح (فترة استشفاء جيدة)';
    }
  }

  return {
    daysSinceLastMatch,
    restDaysBetweenLastTwo,
    matchesInLast14Days,
    daysToNextMatch,
    nextMatchDate: nextEv?.date ?? null,
    level,
    fatigueLabel,
  };
}

function getCongestionPenalty(c: CongestionMetrics): number {
  if (c.level === 'مرتفع') return 0.94;
  if (c.level === 'متوسط') return 0.98;
  return 1.0;
}

function parseMatchMinute(clock?: { displayValue?: string; value?: number }): number | null {
  if (clock?.displayValue) {
    const m = clock.displayValue.match(/^(\d+)/);
    if (m) {
      const parsed = Number.parseInt(m[1], 10);
      if (Number.isFinite(parsed)) return Math.min(90, Math.max(1, parsed));
    }
  }
  if (typeof clock?.value === 'number' && Number.isFinite(clock.value) && clock.value > 0) {
    return Math.min(90, Math.max(1, Math.round(clock.value / 60)));
  }
  return null;
}

async function collectTeamData(params: {
  slug: string;
  teamId: string;
  venue: 'home' | 'away';
  standingsMap: Map<string, StandingEntry>;
  espnInjuriesMap: Map<string, InjuryOrSuspension[]>;
  espnInjuriesFeedHasData: boolean;
  espnInjuriesFetchedAt: string;
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  upcomingLineup: TeamLineupInfo | null;
  upcomingLineupFetchedAt: string | null;
  upcomingMatchNews?: Array<{
    headline?: string;
    description?: string;
    published?: string;
    links?: { web?: { href?: string } };
  }>;
  summaryLastFiveGames?: EspnLastFiveGameItem[];
}): Promise<{
  analysis: TeamDetailedAnalysis;
  completedEvents: EspnScheduleEvent[];
  boxscoreFetchedCount: number;
  hasAnyXG: boolean;
  usedUnderstatXg: boolean;
  scheduleFetchedAt: string;
  summaryFetchedAt: string | null;
  sourcesWithActualDataCount: number;
  connectedHttpSourcesCount: number;
  news7dChecked: boolean;
  news7dCount: number;
  freshNews7dCount: number;
  recheckedUnconfirmedCount: number;
  returnedToTrainingOrMatchCount: number;
  hasCurrentRoster: boolean;
}> {
  const {
    slug,
    teamId,
    venue,
    standingsMap,
    espnInjuriesMap,
    espnInjuriesFeedHasData,
    espnInjuriesFetchedAt,
    leagueAvgHomeGoals,
    leagueAvgAwayGoals,
    upcomingLineup,
    upcomingLineupFetchedAt,
    upcomingMatchNews,
  } = params;

  const base = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}`;
  const allBase = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all';

  const [detailRes, allScheduleRes, leagueScheduleRes, upcomingScheduleRes, currentRosterRes] =
    await Promise.all([
      fetchJsonCached<EspnTeamDetailResponse>(`${base}/teams/${teamId}`).catch(() =>
        fetchJsonCached<EspnTeamDetailResponse>(`${allBase}/teams/${teamId}`)
      ),
      fetchJsonCached<EspnScheduleResponse>(`${allBase}/teams/${teamId}/schedule`).catch(() => null),
      fetchJsonCached<EspnScheduleResponse>(`${base}/teams/${teamId}/schedule`).catch(() => null),
      fetchJsonCached<EspnScheduleResponse>(`${base}/teams/${teamId}/schedule?fixture=true`).catch(
        () => ({ data: { events: [] } as EspnScheduleResponse, fetchedAt: new Date().toISOString() })
      ),
      fetchJsonCached<EspnTeamRosterResponse>(`${base}/teams/${teamId}/roster`)
        .catch(() => fetchJsonCached<EspnTeamRosterResponse>(`${allBase}/teams/${teamId}/roster`))
        .catch(() => null),
    ]);

  const currentRosterPlayers: CurrentRosterAthlete[] = (currentRosterRes?.data.athletes ?? [])
    .filter((a) => Boolean(a.displayName || a.fullName))
    .map((a) => ({
      name: a.displayName || a.fullName || '',
      fullName: a.fullName || a.displayName || '',
      shortName: a.shortName || a.displayName || '',
      position: a.position?.abbreviation || a.position?.name || null,
    }));

  const rawTeam = detailRes.data.team;
  if (!rawTeam) {
    throw new Error('تعذر جلب بيانات الفريق من المصدر');
  }

  const teamSummary: TeamSummary = {
    id: String(rawTeam.id),
    nameEn: rawTeam.displayName,
    nameAr: translateTeamName(rawTeam.displayName),
    shortName: rawTeam.shortDisplayName || rawTeam.displayName,
    abbreviation: rawTeam.abbreviation || '',
    logo: rawTeam.logos?.[0]?.href ?? null,
    color: rawTeam.color ? `#${rawTeam.color}` : null,
  };

  // Add a verified two-season scoreboard fallback for the four newly approved leagues.
  // This uses the same calendar-year ESPN request pattern proven by the coverage probe.
  const seasonHistory = await fetchApprovedLeagueSeasonHistory(slug, teamId);

  // Merge cross-competition schedule events + league schedule events (no duplicates)
  const mergedEventsMap = new Map<string, EspnScheduleEvent>();
  for (const ev of [
    ...(allScheduleRes?.data.events ?? []),
    ...(leagueScheduleRes?.data.events ?? []),
  ]) {
    if (ev.id && ev.competitions?.[0]?.status?.type?.completed) {
      mergedEventsMap.set(String(ev.id), ev);
    }
  }
  for (const ev of seasonHistory.events) {
    mergedEventsMap.set(String(ev.id), ev);
  }

  // summary.lastFiveGames has no reliable competition identity. Do not use it
  // to backfill competitive form, because that could silently reintroduce friendlies.

  const completedEvents = Array.from(mergedEventsMap.values()).sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
  const scheduleFetchedAt =
    seasonHistory.fetchedAt || allScheduleRes?.fetchedAt || leagueScheduleRes?.fetchedAt || new Date().toISOString();

  // Keep every competition in completedEvents for workload/congestion calculations.
  // Competitive form and dependent player/half-time samples exclude friendlies.
  const competitiveCompletedEvents = selectCompetitiveRecentFormEvents(completedEvents);
  const last5Events = competitiveCompletedEvents.slice(-5);

  const summaryResults = await Promise.all(
    last5Events.map((ev) =>
      fetchJsonCached<EspnSummaryResponse>(`${allBase}/summary?event=${ev.id}`)
        .catch(() => fetchJsonCached<EspnSummaryResponse>(`${base}/summary?event=${ev.id}`))
        .catch(() => null)
    )
  );
  const pitchApiXgByEventId = await fetchPitchApiXgForEvents(last5Events);
  const eventsMissingEspnXg = last5Events.filter((event, index) => {
    const stats = summaryResults[index]?.data.boxscore?.teams ?? [];
    const ourBox = stats.find((team) => String(team.team?.id) === String(teamId));
    const opponentBox = stats.find((team) => String(team.team?.id) !== String(teamId));
    return (
      parseBoxStat(ourBox?.statistics, 'expectedGoals') === null ||
      parseBoxStat(opponentBox?.statistics, 'expectedGoals') === null
    );
  });
  const eventsMissingEspnAndPitchXg = eventsMissingEspnXg.filter((event) => {
    const pitch = pitchApiXgByEventId.get(String(event.id));
    return !pitch;
  });
  const understatXgByEventId = await fetchUnderstatXgForEvents(
    eventsMissingEspnAndPitchXg,
    slug
  );

  let boxscoreFetchedCount = 0;
  let hasAnyXG = false;
  let usedUnderstatXg = false;
  let summaryFetchedAt: string | null = null;
  let lastMatchLineup: TeamLineupInfo | null = null;
  const actualRecentLineups: TeamLineupInfo[] = [];
  let matchesWithRostersCount = 0;
  let recentRedMatchDate: string | null = null;
  const last5Matches: MatchRecord[] = [];
  const suspendedFromRecentRed: InjuryOrSuspension[] = [];
  const recentAppearanceMap = new Map<string, RecentPlayerAppearance>();
  const rosterMatchDates: Array<{ matchId: string; matchDate: string }> = [];

  for (let i = 0; i < last5Events.length; i++) {
    const ev = last5Events[i];
    const comp = ev.competitions?.[0];
    if (!comp?.competitors) continue;

    const ourComp = comp.competitors.find((c) => String(c.id) === String(teamId));
    const oppComp = comp.competitors.find((c) => String(c.id) !== String(teamId));
    if (!ourComp || !oppComp) continue;

    const goalsFor = Number(ourComp.score?.value ?? ourComp.score?.displayValue ?? 0);
    const goalsAgainst = Number(oppComp.score?.value ?? oppComp.score?.displayValue ?? 0);
    const isHome = ourComp.homeAway === 'home';
    const result: 'W' | 'D' | 'L' =
      goalsFor > goalsAgainst ? 'W' : goalsFor < goalsAgainst ? 'L' : 'D';

    const oppId = String(oppComp.id);
    const oppStanding = standingsMap.get(oppId);
    const oppNameEn = oppComp.team?.displayName || 'Unknown';

    let shots: number | null = null;
    let shotsOnTarget: number | null = null;
    let possession: number | null = null;
    let redCards: number | null = null;
    let xG: number | null = null;
    let xGA: number | null = null;

    const sumWrap = summaryResults[i];
    const summary = sumWrap?.data ?? null;
    if (sumWrap?.fetchedAt) {
      summaryFetchedAt = sumWrap.fetchedAt;
    }

    if (summary?.boxscore?.teams) {
      const ourBox = summary.boxscore.teams.find((t) => String(t.team?.id) === String(teamId));
      const oppBox = summary.boxscore.teams.find((t) => String(t.team?.id) !== String(teamId));
      if (ourBox?.statistics) {
        boxscoreFetchedCount++;
        shots = parseBoxStat(ourBox.statistics, 'totalShots');
        shotsOnTarget = parseBoxStat(ourBox.statistics, 'shotsOnTarget');
        possession = parseBoxStat(ourBox.statistics, 'possessionPct');
        redCards = parseBoxStat(ourBox.statistics, 'redCards');
        xG = parseBoxStat(ourBox.statistics, 'expectedGoals');
      }
      if (oppBox?.statistics) {
        xGA = parseBoxStat(oppBox.statistics, 'expectedGoals');
      }
    }

    const pitchXg = pitchApiXgByEventId.get(String(ev.id));
    if (pitchXg) {
      const pitchTeamXG = isHome ? pitchXg.homeXG : pitchXg.awayXG;
      const pitchOpponentXG = isHome ? pitchXg.awayXG : pitchXg.homeXG;
      if (xG === null) xG = pitchTeamXG;
      if (xGA === null) xGA = pitchOpponentXG;
    }
    const understatXg = understatXgByEventId.get(String(ev.id));
    if (understatXg) {
      const understatTeamXG = isHome ? understatXg.homeXG : understatXg.awayXG;
      const understatOpponentXG = isHome ? understatXg.awayXG : understatXg.homeXG;
      if (xG === null) xG = understatTeamXG;
      if (xGA === null) xGA = understatOpponentXG;
      usedUnderstatXg = true;
    }
    if (xG !== null || xGA !== null) {
      hasAnyXG = true;
    }

    if (summary?.rosters) {
      const ourRoster = summary.rosters.find((r) => String(r.team?.id) === String(teamId));
      if (ourRoster?.roster && ourRoster.roster.length > 0) {
        matchesWithRostersCount++;
        rosterMatchDates.push({ matchId: String(ev.id), matchDate: ev.date });

        const lineupObj = extractLineupFromRosters(summary.rosters, teamId, false, ev.date);
        if (lineupObj && lineupObj.starters.length >= 11) {
          actualRecentLineups.push(lineupObj);
        }

        // Build substitution & red-card clock maps from keyEvents for accurate minutes extraction
        const subInClocks = new Map<string, number>();
        const subOutClocks = new Map<string, number>();
        const redClocks = new Map<string, number>();
        for (const ke of summary.keyEvents ?? []) {
          if (ke.team?.id && String(ke.team.id) !== String(teamId)) continue;
          const min = parseMatchMinute(ke.clock);
          if (min === null) continue;
          const keType = (ke.type?.type || ke.type?.text || '').toLowerCase();
          if (keType.includes('substitution')) {
            const pIn = ke.participants?.[0]?.athlete?.displayName;
            const pOut = ke.participants?.[1]?.athlete?.displayName;
            if (pIn) subInClocks.set(pIn, min);
            if (pOut) subOutClocks.set(pOut, min);
          } else if (keType.includes('red')) {
            const pRed = ke.participants?.[0]?.athlete?.displayName;
            if (pRed) redClocks.set(pRed, min);
          }
        }

        const findClock = (map: Map<string, number>, name: string): number | null => {
          if (map.has(name)) return map.get(name)!;
          for (const [k, v] of map.entries()) {
            if (playersMatch(k, name)) return v;
          }
          return null;
        };

        for (const player of ourRoster.roster) {
          const pName = player.athlete?.displayName || player.athlete?.shortName;
          if (!pName) continue;
          const playedThisMatch = Boolean(player.starter || player.subbedIn);
          const lineupRole: 'أساسي' | 'بديل مشارك' | 'على الدكة' = player.starter
            ? 'أساسي'
            : player.subbedIn
              ? 'بديل مشارك'
              : 'على الدكة';

          const subPlayMin = parseMatchMinute(player.plays?.find((pl) => pl.substitution)?.clock);
          const redPlayMin = parseMatchMinute(player.plays?.find((pl) => pl.redCard)?.clock);
          const rcMin = redPlayMin ?? findClock(redClocks, pName);

          let matchMinutes: number | null = null;
          if (!player.starter && !player.subbedIn) {
            matchMinutes = 0;
          } else if (player.starter) {
            if (!player.subbedOut && rcMin === null) {
              matchMinutes = 90;
            } else if (player.subbedOut) {
              matchMinutes = subPlayMin ?? findClock(subOutClocks, pName);
            } else if (rcMin !== null) {
              matchMinutes = rcMin;
            }
          } else if (player.subbedIn) {
            const inMin = subPlayMin ?? findClock(subInClocks, pName);
            if (inMin !== null) {
              if (player.subbedOut) {
                const outMin = findClock(subOutClocks, pName);
                matchMinutes = outMin !== null && outMin >= inMin ? Math.max(1, outMin - inMin) : null;
              } else if (rcMin !== null && rcMin >= inMin) {
                matchMinutes = Math.max(1, rcMin - inMin);
              } else {
                matchMinutes = Math.max(1, 90 - inMin);
              }
            }
          }

          const rawPos = player.position?.abbreviation || player.position?.name || null;
          const cleanPos = rawPos && !/^(sub|substitute)$/i.test(rawPos) ? rawPos : null;

          const existing = recentAppearanceMap.get(pName) ?? {
            playerName: pName,
            position: cleanPos,
            appearances: 0,
            starts: 0,
            subAppearances: 0,
            unusedBenchCount: 0,
            totalMinutesLast5: null,
            minutesMatchesCount: 0,
            lastAppearanceDate: null,
            lastAppearanceRole: null,
            lastLineupDate: null,
            lastLineupRole: null,
            matchHistory: [],
          };

          if (!existing.position && cleanPos) existing.position = cleanPos;

          if (
            !existing.lastLineupDate ||
            new Date(ev.date).getTime() >= new Date(existing.lastLineupDate).getTime()
          ) {
            existing.lastLineupDate = ev.date;
            existing.lastLineupRole = lineupRole;
          }

          const histRole: RecentPlayerMatchEntry['role'] = player.starter
            ? 'starter'
            : player.subbedIn
              ? 'substitute'
              : 'unused_bench';

          if (playedThisMatch) {
            existing.appearances++;
            if (player.starter) existing.starts++;
            else existing.subAppearances++;
            if (
              !existing.lastAppearanceDate ||
              new Date(ev.date).getTime() >= new Date(existing.lastAppearanceDate).getTime()
            ) {
              existing.lastAppearanceDate = ev.date;
              existing.lastAppearanceRole = player.starter ? 'أساسي' : 'بديل';
            }
          } else {
            existing.unusedBenchCount++;
          }

          if (matchMinutes !== null) {
            existing.totalMinutesLast5 = (existing.totalMinutesLast5 ?? 0) + matchMinutes;
            existing.minutesMatchesCount++;
          }

          existing.matchHistory.push({
            matchId: String(ev.id),
            matchDate: ev.date,
            role: histRole,
            minutes: matchMinutes,
          });

          recentAppearanceMap.set(pName, existing);
        }

        if (i === last5Events.length - 1) {
          lastMatchLineup = lineupObj;
          for (const player of ourRoster.roster) {
            const rc = player.stats?.find((s) => s.name === 'redCards')?.value ?? 0;
            if (rc > 0 && player.athlete?.displayName) {
              recentRedMatchDate = ev.date;
              suspendedFromRecentRed.push({
                playerName: player.athlete.displayName,
                position: player.position?.abbreviation ?? null,
                status: 'موقوف (بطاقة حمراء في آخر مباراة)',
                type: 'suspension',
                reason: 'طرد مباشر أو إنذارين في المباراة السابقة',
                source: 'ESPN Match Roster',
              });
            }
          }
        }
      }
    }

    const halfSplit = extractHalfTimeGoalsFromSummary(
      summary,
      teamId,
      oppId,
      goalsFor,
      goalsAgainst
    );

    last5Matches.push({
      id: String(ev.id),
      date: ev.date,
      isHome,
      opponentId: oppId,
      opponentNameEn: oppNameEn,
      opponentNameAr: translateTeamName(oppNameEn),
      opponentLogo: oppComp.team?.logos?.[0]?.href ?? null,
      opponentRank: oppStanding?.rank ?? null,
      opponentPPG: oppStanding?.ppg ?? null,
      goalsFor,
      goalsAgainst,
      result,
      xG,
      xGA,
      shots,
      shotsOnTarget,
      possession,
      redCards,
      firstHalfGoalsFor: halfSplit.firstHalfGoalsFor,
      firstHalfGoalsAgainst: halfSplit.firstHalfGoalsAgainst,
      secondHalfGoalsFor: halfSplit.secondHalfGoalsFor,
      secondHalfGoalsAgainst: halfSplit.secondHalfGoalsAgainst,
    });
  }

  // Ensure every player's matchHistory aligns chronologically with ALL matches where rosters existed (marking 'absent' when missing from squad)
  if (rosterMatchDates.length > 0) {
    for (const app of recentAppearanceMap.values()) {
      const fullHistory: RecentPlayerMatchEntry[] = rosterMatchDates.map((rm) => {
        const found = app.matchHistory.find((h) => h.matchId === rm.matchId);
        return (
          found ?? {
            matchId: rm.matchId,
            matchDate: rm.matchDate,
            role: 'absent',
            minutes: null,
          }
        );
      });
      app.matchHistory = fullHistory;
    }
  }

  const last5Overall = computeSplitStats(last5Matches);
  const homeMatchesLast5 = last5Matches.filter((m) => m.isHome);
  const awayMatchesLast5 = last5Matches.filter((m) => !m.isHome);
  const last5Home = computeSplitStats(homeMatchesLast5);
  const last5Away = computeSplitStats(awayMatchesLast5);

  const last5ById = new Map(last5Matches.map((m) => [m.id, m]));
  const last10Events = competitiveCompletedEvents.slice(-10);
  const last10Matches: MatchRecord[] = [];
  for (const ev of last10Events) {
    const detailed = last5ById.get(String(ev.id));
    if (detailed) {
      last10Matches.push(detailed);
      continue;
    }
    const comp = ev.competitions?.[0];
    if (!comp?.competitors) continue;
    const ourComp = comp.competitors.find((c) => String(c.id) === String(teamId));
    const oppComp = comp.competitors.find((c) => String(c.id) !== String(teamId));
    if (!ourComp || !oppComp) continue;

    const goalsFor = Number(ourComp.score?.value ?? ourComp.score?.displayValue ?? 0);
    const goalsAgainst = Number(oppComp.score?.value ?? oppComp.score?.displayValue ?? 0);
    if (!Number.isFinite(goalsFor) || !Number.isFinite(goalsAgainst)) continue;
    const oppId = String(oppComp.id);
    const oppStanding = standingsMap.get(oppId);
    const oppNameEn = oppComp.team?.displayName || 'Unknown';
    last10Matches.push({
      id: String(ev.id),
      date: ev.date,
      isHome: ourComp.homeAway === 'home',
      opponentId: oppId,
      opponentNameEn: oppNameEn,
      opponentNameAr: translateTeamName(oppNameEn),
      opponentLogo: oppComp.team?.logos?.[0]?.href ?? null,
      opponentRank: oppStanding?.rank ?? null,
      opponentPPG: oppStanding?.ppg ?? null,
      goalsFor,
      goalsAgainst,
      result: goalsFor > goalsAgainst ? 'W' : goalsFor < goalsAgainst ? 'L' : 'D',
      xG: null,
      xGA: null,
      shots: null,
      shotsOnTarget: null,
      possession: null,
      redCards: null,
    });
  }
  const last10Overall = computeSplitStats(last10Matches);
  const last10Home = computeSplitStats(last10Matches.filter((m) => m.isHome));
  const last10Away = computeSplitStats(last10Matches.filter((m) => !m.isHome));

  const recordStats = rawTeam.record?.items?.[0]?.stats;
  const seasonHome = parseSeasonSplit(recordStats, 'home');
  const seasonAway = parseSeasonSplit(recordStats, 'away');
  const seasonOverall = parseSeasonOverall(recordStats, seasonHome, seasonAway);

  const avgMetric = (getter: (m: MatchRecord) => number | null): number | null => {
    const vals = last5Matches.map(getter).filter((v): v is number => v !== null);
    if (vals.length === 0) return null;
    return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
  };

  const congestion = computeCongestion(completedEvents, upcomingScheduleRes.data.events ?? []);
  const congestionFactor = getCongestionPenalty(congestion);

  const venueMatchesLast5 = venue === 'home' ? homeMatchesLast5 : awayMatchesLast5;
  const last10HomeMatches = last10Matches.filter((match) => match.isHome);
  const last10AwayMatches = last10Matches.filter((match) => !match.isHome);
  const venueMatchesLast10 = venue === 'home' ? last10HomeMatches : last10AwayMatches;
  const seasonVenueSplit = venue === 'home' ? seasonHome : seasonAway;
  const leagueAvgScoredForVenue = venue === 'home' ? leagueAvgHomeGoals : leagueAvgAwayGoals;
  const leagueAvgConcededForVenue = venue === 'home' ? leagueAvgAwayGoals : leagueAvgHomeGoals;

  const {
    attackStrength,
    defenseStrength,
    rawAttackStrength,
    rawDefenseStrength,
    opponentQualityScore,
    opponentQualityLabel,
  } = computeTeamStrengths({
      last5Matches,
      last10Matches,
      venueMatchesLast5,
      venueMatchesLast10,
      seasonVenueSplit,
      seasonOverallSplit: seasonOverall,
      leagueAvgScoredForVenue,
      leagueAvgConcededForVenue,
      congestionPenaltyFactor: congestionFactor,
      venue,
    });

  const recentFormSequence = last5Matches.map((m) => m.result);
  const recentFormPoints = last5Matches.reduce(
    (sum, m) => sum + (m.result === 'W' ? 3 : m.result === 'D' ? 1 : 0),
    0
  );

  let recentRedFetchedAt: string | null = null;
  if (last5Events.length > 0 && suspendedFromRecentRed.length > 0) {
    recentRedFetchedAt = summaryResults[last5Events.length - 1]?.fetchedAt ?? null;
  }

  const espnInjuries = espnInjuriesMap.get(String(teamId)) ?? [];
  const multiSource = await verifyTeamAvailabilityAndLineups({
    slug,
    teamId,
    teamNameEn: rawTeam.displayName,
    fetchJson: fetchJsonCached,
    fetchText: fetchTextCached,
    currentRosterPlayers,
    currentRosterFetchedAt: currentRosterRes?.fetchedAt ?? null,
    recentAppearanceMap,
    recentMatchesAnalyzed: last5Events.length,
    espnInjuriesForTeam: espnInjuries,
    espnInjuriesFetchedAt,
    espnInjuriesFeedHasLeagueData: espnInjuriesFeedHasData,
    suspendedFromRecentRed,
    recentRedFetchedAt,
    recentRedMatchDate,
    upcomingOfficialLineup: upcomingLineup,
    upcomingLineupFetchedAt,
    upcomingMatchNews,
    previousMatchLineup: lastMatchLineup,
    actualRecentLineups,
    matchesWithRostersCount,
    lastMatchSummaryFetchedAt: summaryFetchedAt,
  });

  const absenceImpact = computeAbsenceImpact({
    verified: multiSource.hasReliableVerificationSource,
    verificationStatusText: multiSource.verificationStatusText,
    verifiedPlayers: multiSource.verifiedPlayers,
    historicalAndReturnedPlayers: multiSource.historicalAndReturnedPlayers,
    officialLineup: multiSource.officialLineupVerification,
  });

  const standingInfo = standingsMap.get(String(teamId));
  const leagueRank = standingInfo?.rank ?? getStatNum(recordStats, 'rank');
  const leaguePoints = standingInfo?.points ?? getStatNum(recordStats, 'points');

  return {
    analysis: {
      team: teamSummary,
      leagueRank,
      leaguePoints,
      last5Matches,
      last5Overall,
      last5Home,
      last5Away,
      seasonHome,
      seasonAway,
      seasonOverall,
      avgXG: avgMetric((m) => m.xG),
      avgXGA: avgMetric((m) => m.xGA),
      avgShots: avgMetric((m) => m.shots),
      avgShotsOnTarget: avgMetric((m) => m.shotsOnTarget),
      avgPossession: avgMetric((m) => m.possession),
      attackStrength,
      defenseStrength,
      rawAttackStrength,
      rawDefenseStrength,
      opponentQualityScore,
      opponentQualityLabel,
      recentFormSequence,
      recentFormPoints,
      congestion,
      injuriesAndSuspensions: multiSource.combinedLegacyInjuries,
      injuriesFeedAvailable: multiSource.hasReliableVerificationSource,
      lineup: multiSource.officialLineupVerification.officialConfirmed
        ? upcomingLineup
        : lastMatchLineup,
      verifiedPlayers: multiSource.verifiedPlayers,
      historicalAndReturnedPlayers: multiSource.historicalAndReturnedPlayers,
      newlyDiscoveredAbsences: multiSource.newlyDiscoveredAbsences,
      officialLineupVerification: multiSource.officialLineupVerification,
      absenceImpact,
      relevantNews: multiSource.relevantNews,
      fetchedTeamNews: multiSource.fetchedTeamNews,
      fetchedNewsCount: multiSource.fetchedNewsCount,
      verificationSourcesChecked: multiSource.verificationSourcesChecked,
      playerReadinessTable: multiSource.playerReadinessTable,
      lineupChangesReport: multiSource.lineupChangesReport,
      halfTimeStats: computeHalfTimeTeamStats(last5Matches),
      last10Matches,
      last10Overall,
      last10Home,
      last10Away,
    },
    completedEvents,
    boxscoreFetchedCount,
    hasAnyXG,
    usedUnderstatXg,
    scheduleFetchedAt,
    summaryFetchedAt,
    sourcesWithActualDataCount: multiSource.sourcesWithActualDataCount,
    connectedHttpSourcesCount: multiSource.connectedHttpSourcesCount,
    news7dChecked: multiSource.news7dChecked,
    news7dCount: multiSource.news7dCount,
    freshNews7dCount: multiSource.freshNews7dCount,
    recheckedUnconfirmedCount: multiSource.recheckedUnconfirmedCount,
    returnedToTrainingOrMatchCount: multiSource.returnedToTrainingOrMatchCount,
    hasCurrentRoster: currentRosterPlayers.length > 0,
  };
}

function buildHeadToHeadSummary(params: {
  homeId: string;
  awayId: string;
  homeNameAr: string;
  awayNameAr: string;
  homeEvents: EspnScheduleEvent[];
  awayEvents: EspnScheduleEvent[];
}): HeadToHeadSummary {
  const { homeId, awayId, homeNameAr, awayNameAr, homeEvents, awayEvents } = params;
  const h2hMap = new Map<string, HeadToHeadMatch>();

  for (const ev of [...homeEvents, ...awayEvents]) {
    if (!isCompetitiveRecentFormEvent(ev)) continue;
    const evId = String(ev.id || '');
    if (!evId || h2hMap.has(evId)) continue;
    const comp = ev.competitions?.[0];
    if (!comp?.status?.type?.completed || !comp.competitors) continue;

    const matchHome = comp.competitors.find((c) => c.homeAway === 'home');
    const matchAway = comp.competitors.find((c) => c.homeAway === 'away');
    if (!matchHome || !matchAway) continue;

    const mHomeId = String(matchHome.id);
    const mAwayId = String(matchAway.id);
    const involvesBoth =
      (mHomeId === String(homeId) && mAwayId === String(awayId)) ||
      (mHomeId === String(awayId) && mAwayId === String(homeId));
    if (!involvesBoth) continue;

    const hg = Number(matchHome.score?.value ?? matchHome.score?.displayValue ?? NaN);
    const ag = Number(matchAway.score?.value ?? matchAway.score?.displayValue ?? NaN);
    if (!Number.isFinite(hg) || !Number.isFinite(ag)) continue;

    h2hMap.set(evId, {
      id: evId,
      date: ev.date,
      homeTeamId: mHomeId,
      homeTeamNameAr:
        mHomeId === String(homeId)
          ? homeNameAr
          : awayNameAr,
      awayTeamId: mAwayId,
      awayTeamNameAr:
        mAwayId === String(homeId)
          ? homeNameAr
          : awayNameAr,
      homeGoals: hg,
      awayGoals: ag,
      totalGoals: hg + ag,
      btts: hg > 0 && ag > 0,
    });
  }

  const recentH2H = Array.from(h2hMap.values())
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .slice(-6);

  if (recentH2H.length === 0) {
    return {
      matchesCount: 0,
      homeWins: 0,
      draws: 0,
      awayWins: 0,
      avgTotalGoals: null,
      bttsCount: 0,
      matches: [],
      note: 'لم تُسجّل مواجهات مباشرة مكتملة مؤخراً بين الفريقين ضمن السجل المتاح.',
    };
  }

  let homeWins = 0;
  let draws = 0;
  let awayWins = 0;
  let totalGoals = 0;
  let bttsCount = 0;

  for (const m of recentH2H) {
    totalGoals += m.totalGoals;
    if (m.btts) bttsCount++;
    if (m.homeGoals === m.awayGoals) {
      draws++;
    } else {
      const winnerId = m.homeGoals > m.awayGoals ? m.homeTeamId : m.awayTeamId;
      if (winnerId === String(homeId)) homeWins++;
      else awayWins++;
    }
  }

  return {
    matchesCount: recentH2H.length,
    homeWins,
    draws,
    awayWins,
    avgTotalGoals: Number((totalGoals / recentH2H.length).toFixed(2)),
    bttsCount,
    matches: recentH2H,
    note: `ملخص آخر ${recentH2H.length} مواجهات مباشرة بين الفريقين في السجل المتاح.`,
  };
}

export async function analyzeMatchPrediction(
  slug: string,
  homeId: string,
  awayId: string,
  options?: {
    skipBacktestSave?: boolean;
    skipAiAnalysis?: boolean;
    knownUpcomingMatchId?: string;
    knownUpcomingMatchDate?: string;
    allowFixtureDiscovery?: boolean;
    homepageSelectedMarket?: { marketKey: NonNullable<PredictionResponse['bestBet']['selectedMarketKey']>; marketLabel: string; poissonProbPct: number } | null;
  }
): Promise<PredictionResponse> {
  if (!isValidLeagueSlug(slug)) {
    throw new Error('المسابقة المختارة غير صالحة');
  }
  if (!isValidNumericId(homeId) || !isValidNumericId(awayId)) {
    throw new Error('معرف الفريق غير صالح');
  }
  if (homeId === awayId) {
    throw new Error('لا يمكن اختيار نفس الفريق كمضيف وضيف');
  }

  const base = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}`;

  const [standingsRes, injuriesRes, scoreboardRes] = await Promise.all([
    fetchJsonCached<EspnStandingsResponse>(
      `https://site.api.espn.com/apis/v2/sports/soccer/${slug}/standings`
    ).catch(() => null),
    fetchJsonCached<EspnInjuriesResponse>(`${base}/injuries`).catch(() => null),
    fetchJsonCached<EspnScoreboardResponse>(`${base}/scoreboard`).catch(() => null),
  ]);

  const discoveredLeagueName = scoreboardRes?.data.leagues?.[0]?.name;
  const league = getLeagueInfo(slug, discoveredLeagueName);

  const standingsMap = new Map<string, StandingEntry>();
  let totalGoalsInLeague = 0;
  let totalGamesInLeague = 0;

  const entries = standingsRes?.data.children?.[0]?.standings?.entries ?? [];
  for (const entry of entries) {
    const id = entry.team?.id ? String(entry.team.id) : null;
    if (!id) continue;
    const rank = getStatNum(entry.stats, 'rank') ?? 0;
    const points = getStatNum(entry.stats, 'points') ?? 0;
    const gamesPlayed = getStatNum(entry.stats, 'gamesPlayed') ?? 0;
    const pointsFor = getStatNum(entry.stats, 'pointsFor') ?? 0;
    const pointsAgainst = getStatNum(entry.stats, 'pointsAgainst') ?? 0;
    const ppg = gamesPlayed > 0 ? Number((points / gamesPlayed).toFixed(2)) : 0;

    standingsMap.set(id, { rank, points, gamesPlayed, ppg, pointsFor, pointsAgainst });
    totalGoalsInLeague += pointsFor;
    totalGamesInLeague += gamesPlayed;
  }

  let leagueAvgHomeGoals = 1.48;
  let leagueAvgAwayGoals = 1.18;
  let usedLeagueBaselineFallback = true;

  if (totalGamesInLeague > 0 && totalGoalsInLeague > 0) {
    const avgGoalsPerTeam = totalGoalsInLeague / totalGamesInLeague;
    leagueAvgHomeGoals = Number((avgGoalsPerTeam * 1.11).toFixed(3));
    leagueAvgAwayGoals = Number((avgGoalsPerTeam * 0.89).toFixed(3));
    usedLeagueBaselineFallback = false;
  }

  const espnInjuriesMap = new Map<string, InjuryOrSuspension[]>();
  const rawInjTeams = injuriesRes?.data.injuries ?? [];
  const espnInjuriesFeedHasData = rawInjTeams.length > 0;
  for (const teamBlock of rawInjTeams) {
    const tId = teamBlock.team?.id ? String(teamBlock.team.id) : teamBlock.id ? String(teamBlock.id) : null;
    if (!tId) continue;
    const list: InjuryOrSuspension[] = [];
    for (const inj of teamBlock.injuries ?? []) {
      const name = inj.athlete?.displayName;
      if (!name) continue;
      const detail = inj.details?.detail || inj.details?.type || null;
      const isSusp = detail ? /suspend|card|ban/i.test(detail) : false;
      list.push({
        playerName: name,
        position: inj.athlete?.position?.abbreviation ?? null,
        status: inj.status || 'مصاب / غير متاح',
        type: isSusp ? 'suspension' : 'injury',
        reason: detail,
        source: 'ESPN Injuries Feed',
      });
    }
    espnInjuriesMap.set(tId, list);
  }

  // Check if the selected pair is an upcoming scheduled match on ESPN Scoreboard or Home team upcoming fixtures
  let upcomingMatchId: string | null = options?.knownUpcomingMatchId ?? null;
  let upcomingMatchDate: string | null = options?.knownUpcomingMatchDate ?? null;
  if (shouldDiscoverUpcomingFixture(options) && !upcomingMatchId) {
    for (const ev of scoreboardRes?.data.events ?? []) {
      const comp = ev.competitions?.[0];
      if (!comp || comp.status?.type?.completed) continue;
      const h = comp.competitors?.find((c) => c.homeAway === 'home');
      const a = comp.competitors?.find((c) => c.homeAway === 'away');
      if (String(h?.id) === String(homeId) && String(a?.id) === String(awayId)) {
        upcomingMatchId = String(ev.id);
        upcomingMatchDate = ev.date;
        break;
      }
    }
  }

  if (!upcomingMatchId && options?.allowFixtureDiscovery !== false) {
    const homeFixturesRes = await fetchJsonCached<EspnScheduleResponse>(
      `${base}/teams/${homeId}/schedule?fixture=true`
    ).catch(() => null);
    for (const ev of homeFixturesRes?.data.events ?? []) {
      const comp = ev.competitions?.[0];
      if (!comp || comp.status?.type?.completed) continue;
      const h = comp.competitors?.find((c) => c.homeAway === 'home');
      const a = comp.competitors?.find((c) => c.homeAway === 'away');
      if (String(h?.id) === String(homeId) && String(a?.id) === String(awayId)) {
        upcomingMatchId = String(ev.id);
        upcomingMatchDate = ev.date;
        break;
      }
    }
  }

  const upcomingSummaryRes = upcomingMatchId
    ? await fetchJsonCached<EspnSummaryResponse>(`${base}/summary?event=${upcomingMatchId}`).catch(() => null)
    : null;

  const summaryHeaderId = upcomingSummaryRes?.data.header?.id
    ? String(upcomingSummaryRes.data.header.id)
    : upcomingMatchId;
  const summaryState = upcomingSummaryRes?.data.header?.competitions?.[0]?.status?.type?.state;
  const isVerifiedUpcomingSummary = Boolean(
    upcomingSummaryRes &&
      upcomingMatchId &&
      summaryHeaderId === String(upcomingMatchId) &&
      summaryState !== 'post'
  );

  const upcomingHomeLineup = isVerifiedUpcomingSummary
    ? extractLineupFromRosters(upcomingSummaryRes!.data.rosters, homeId, true, upcomingMatchDate)
    : null;
  const upcomingAwayLineup = isVerifiedUpcomingSummary
    ? extractLineupFromRosters(upcomingSummaryRes!.data.rosters, awayId, true, upcomingMatchDate)
    : null;

  const espnInjuriesFetchedAt = injuriesRes?.fetchedAt || new Date().toISOString();
  const upcomingLineupFetchedAt = upcomingSummaryRes?.fetchedAt ?? null;
  const rawUpcomingNews = upcomingSummaryRes?.data.news;
  const upcomingMatchNews = Array.isArray(rawUpcomingNews)
    ? rawUpcomingNews
    : Array.isArray(rawUpcomingNews?.articles)
      ? rawUpcomingNews.articles
      : [];

  const rawLastFive = upcomingSummaryRes?.data.lastFiveGames ?? [];
  const homeLastFive =
    rawLastFive.find((g) => String(g.team?.id) === String(homeId))?.events ?? [];
  const awayLastFive =
    rawLastFive.find((g) => String(g.team?.id) === String(awayId))?.events ?? [];

  const [homeCollected, awayCollected] = await Promise.all([
    collectTeamData({
      slug,
      teamId: homeId,
      venue: 'home',
      standingsMap,
      espnInjuriesMap,
      espnInjuriesFeedHasData,
      espnInjuriesFetchedAt,
      leagueAvgHomeGoals,
      leagueAvgAwayGoals,
      upcomingLineup: upcomingHomeLineup,
      upcomingLineupFetchedAt,
      upcomingMatchNews,
      summaryLastFiveGames: homeLastFive,
    }),
    collectTeamData({
      slug,
      teamId: awayId,
      venue: 'away',
      standingsMap,
      espnInjuriesMap,
      espnInjuriesFeedHasData,
      espnInjuriesFetchedAt,
      leagueAvgHomeGoals,
      leagueAvgAwayGoals,
      upcomingLineup: upcomingAwayLineup,
      upcomingLineupFetchedAt,
      upcomingMatchNews,
      summaryLastFiveGames: awayLastFive,
    }),
  ]);

  const home = homeCollected.analysis;
  const away = awayCollected.analysis;

  const headToHead = buildHeadToHeadSummary({
    homeId,
    awayId,
    homeNameAr: home.team.nameAr,
    awayNameAr: away.team.nameAr,
    homeEvents: homeCollected.completedEvents,
    awayEvents: awayCollected.completedEvents,
  });

  // Current standings are used only for upcoming pre-match predictions.
  // Historical walk-forward backtests deliberately do not use today's table to avoid data leakage.
  const leagueSize = standingsMap.size;
  const shrunkPrediction = calculateShrunkPoissonPrediction({
    homeAttackStrength: home.rawAttackStrength ?? home.attackStrength,
    homeDefenseStrength: home.rawDefenseStrength ?? home.defenseStrength,
    awayAttackStrength: away.rawAttackStrength ?? away.attackStrength,
    awayDefenseStrength: away.rawDefenseStrength ?? away.defenseStrength,
    homeSampleMatches: Math.max(home.seasonOverall?.played ?? 0, home.seasonHome?.played ?? 0, home.last5Matches.length),
    awaySampleMatches: Math.max(away.seasonOverall?.played ?? 0, away.seasonAway?.played ?? 0, away.last5Matches.length),
    homeRank: home.leagueRank,
    awayRank: away.leagueRank,
    leagueSize,
    leagueAvgHomeGoals,
    leagueAvgAwayGoals,
    usedLeagueBaselineFallback,
  });
  const rankAdjustedHome = shrunkPrediction.homeStrengths;
  const rankAdjustedAway = shrunkPrediction.awayStrengths;
  const baselinePoisson = shrunkPrediction.poisson;

  const adjHomeAttack = Number((rankAdjustedHome.attackStrength * home.absenceImpact.attackMultiplier).toFixed(3));
  const adjHomeDefense = Number((rankAdjustedHome.defenseStrength * home.absenceImpact.defenseMultiplier).toFixed(3));
  const adjAwayAttack = Number((rankAdjustedAway.attackStrength * away.absenceImpact.attackMultiplier).toFixed(3));
  const adjAwayDefense = Number((rankAdjustedAway.defenseStrength * away.absenceImpact.defenseMultiplier).toFixed(3));

  const recalculated =
    home.absenceImpact.attackMultiplier !== 1.0 ||
    home.absenceImpact.defenseMultiplier !== 1.0 ||
    away.absenceImpact.attackMultiplier !== 1.0 ||
    away.absenceImpact.defenseMultiplier !== 1.0;

  const adjustedPoisson = recalculated
    ? calculatePoissonPrediction({
        homeAttackStrength: adjHomeAttack,
        homeDefenseStrength: adjHomeDefense,
        awayAttackStrength: adjAwayAttack,
        awayDefenseStrength: adjAwayDefense,
        leagueAvgHomeGoals,
        leagueAvgAwayGoals,
        usedLeagueBaselineFallback,
      })
    : baselinePoisson;

  const rawAdjustedPoisson = adjustedPoisson;
  const calibrationBacktestRecords = loadBacktestStore().records;
  // Build diagnostics only. The profile builder is shadow-only and cannot persist
  // or activate a correction; production always uses the original Poisson result.
  const learningProfile = await buildPoissonLearningProfile(calibrationBacktestRecords);
  const poisson = rawAdjustedPoisson;
  const prePlattPoisson = rawAdjustedPoisson;

  const recalcReasons: string[] = [];
  if (home.absenceImpact.keyAbsencesImpactNotes.length > 0) {
    recalcReasons.push(`${home.team.nameAr}: ${home.absenceImpact.keyAbsencesImpactNotes.join(' · ')}`);
  }
  if (away.absenceImpact.keyAbsencesImpactNotes.length > 0) {
    recalcReasons.push(`${away.team.nameAr}: ${away.absenceImpact.keyAbsencesImpactNotes.join(' · ')}`);
  }

  const hasUnconfirmedCases =
    home.absenceImpact.insufficientDataCount > 0 ||
    away.absenceImpact.insufficientDataCount > 0 ||
    home.absenceImpact.doubtfulCount > 0 ||
    away.absenceImpact.doubtfulCount > 0;

  const recalculation: RecalculationComparison = {
    recalculated,
    reason: [
      recalculated
        ? recalcReasons.join(' | ') || 'تم تعديل معاملات القوة رياضياً بناءً على الغيابات الحديثة المؤكدة وتغييرات التشكيلة الرسمية.'
        : home.absenceImpact.verified || away.absenceImpact.verified
          ? hasUnconfirmedCases
            ? 'بيانات غير كافية أو قيد الشك — جميع الحالات المرصودة إما قديمة أو بدون تأكيد من مصدرين مستقلين، لذلك لم يُعدّل نموذج Poisson.'
            : 'تم التحقق من المصادر المتاحة ولا توجد غيابات حديثة مؤكدة تتطلب إعادة احتساب نموذج Poisson.'
          : 'لم يتم العثور على أخبار حديثة أو نتائج إصابات مسترجعة — لذلك لم يُعدّل نموذج Poisson.',
      learningProfile.active ? learningProfile.note : null,
    ].filter((part): part is string => Boolean(part)).join(' | '),
    baselinePoisson,
    adjustedPoisson: poisson,
    lambdaHomeDelta: Number((poisson.lambdaHome - baselinePoisson.lambdaHome).toFixed(2)),
    lambdaAwayDelta: Number((poisson.lambdaAway - baselinePoisson.lambdaAway).toFixed(2)),
  };

  // Build 2-scenario Poisson comparisons ONLY for uncertain influential (key) players — NEVER merge without reliable multi-source participation probability
  const uncertainKeyPlayerScenarios: UncertainKeyPlayerScenario[] = [];
  const buildScenariosForTeam = (side: 'home' | 'away', teamData: TeamDetailedAnalysis) => {
    const candidates = teamData.verifiedPlayers.filter(
      (p) =>
        p.isKeyPlayer &&
        (p.finalStatus === 'doubtful' || p.finalStatus === 'insufficient_data')
    );
    for (const p of candidates.slice(0, 2)) {
      const impact = computePlayerHypotheticalMultipliers({
        impactRole: p.impactRole,
        seasonAttackShare: p.seasonAttackShare,
        seasonDefenseMinuteShare: p.seasonDefenseMinuteShare,
        recentMatchesAnalyzed: p.recentMatchesAnalyzed,
        recentStartsInLast5: p.recentStartsInLast5,
      });
      if (impact.attDelta <= 0.002 && impact.defDelta <= 0.002) continue;

      const hypHomeAttack =
        side === 'home' ? Number((adjHomeAttack * (1 - impact.attDelta)).toFixed(3)) : adjHomeAttack;
      const hypHomeDefense =
        side === 'home' ? Number((adjHomeDefense * (1 + impact.defDelta)).toFixed(3)) : adjHomeDefense;
      const hypAwayAttack =
        side === 'away' ? Number((adjAwayAttack * (1 - impact.attDelta)).toFixed(3)) : adjAwayAttack;
      const hypAwayDefense =
        side === 'away' ? Number((adjAwayDefense * (1 + impact.defDelta)).toFixed(3)) : adjAwayDefense;

      const withoutPlayerPoisson = calculatePoissonPrediction({
        homeAttackStrength: hypHomeAttack,
        homeDefenseStrength: hypHomeDefense,
        awayAttackStrength: hypAwayAttack,
        awayDefenseStrength: hypAwayDefense,
        leagueAvgHomeGoals,
        leagueAvgAwayGoals,
        usedLeagueBaselineFallback,
      });

      const rep = p.sourceReports[0];
      uncertainKeyPlayerScenarios.push({
        playerName: p.playerName,
        teamSide: side,
        teamNameAr: teamData.team.nameAr,
        position: p.position,
        uncertaintyReason: p.conflictNote || p.finalStatusLabel,
        impactNote: impact.formulaNote,
        source: rep?.source || 'مصادر التحقق',
        updatedAt: rep?.updatedAt || p.lastUpdated,
        withPlayerPoisson: poisson,
        withoutPlayerPoisson,
        canMergeScenarios: false,
        mergeDecisionNote:
          'لم يتم دمج السيناريوهين في توقع واحد لعدم توفر نسبة موثوقة ومؤكدة من مصادر متعددة لاحتمال مشاركة اللاعب.',
      });
    }
  };
  buildScenariosForTeam('home', home);
  buildScenariosForTeam('away', away);

  // Betting odds are strictly excluded from the analysis engine: zero odds fetching, zero EV, zero market influence.
  const hasLineups = Boolean(home.lineup?.starters.length || away.lineup?.starters.length);

  const hasReliableInjuryVerification =
    homeCollected.sourcesWithActualDataCount >= 2 && awayCollected.sourcesWithActualDataCount >= 2;
  const hasOfficialUpcomingLineups =
    home.officialLineupVerification.officialConfirmed &&
    away.officialLineupVerification.officialConfirmed;
  const hasPartialUpcomingLineup =
    home.officialLineupVerification.officialConfirmed ||
    away.officialLineupVerification.officialConfirmed;
  const hasAnySourceConflicts =
    home.absenceImpact.conflictCount > 0 || away.absenceImpact.conflictCount > 0;

  // Standalone Injury Data Quality Index — calculated STRICTLY from actual fetched news, recency, actual independent results, and player state checks (NEVER HTTP connection count!)
  const minActualSources = Math.min(
    homeCollected.sourcesWithActualDataCount,
    awayCollected.sourcesWithActualDataCount
  );
  const minConnectedHttpSources = Math.min(
    homeCollected.connectedHttpSourcesCount,
    awayCollected.connectedHttpSourcesCount
  );
  const homeNewsCount = home.fetchedNewsCount;
  const awayNewsCount = away.fetchedNewsCount;
  const totalNews7dArticles = homeNewsCount + awayNewsCount;
  const totalFreshAvailabilityNews = homeCollected.freshNews7dCount + awayCollected.freshNews7dCount;
  const bothNews7dHaveArticles = homeNewsCount > 0 && awayNewsCount > 0;
  const anyNews7dHasArticles = totalNews7dArticles > 0;
  const bothRostersVerified = homeCollected.hasCurrentRoster && awayCollected.hasCurrentRoster;
  const confirmedMultiSourceCount =
    home.verifiedPlayers.filter(
      (p) =>
        p.corroboratedByMultipleSources &&
        (p.finalStatus === 'confirmed_injury' || p.finalStatus === 'suspended')
    ).length +
    away.verifiedPlayers.filter(
      (p) =>
        p.corroboratedByMultipleSources &&
        (p.finalStatus === 'confirmed_injury' || p.finalStatus === 'suspended')
    ).length;
  const conflictOrDoubtCount =
    home.verifiedPlayers.filter((p) => p.hasConflict || p.finalStatus === 'doubtful').length +
    away.verifiedPlayers.filter((p) => p.hasConflict || p.finalStatus === 'doubtful').length;
  const oldOrReturnedExcludedCount =
    home.historicalAndReturnedPlayers.length + away.historicalAndReturnedPlayers.length;
  const recheckedUnconfirmedCount =
    homeCollected.recheckedUnconfirmedCount + awayCollected.recheckedUnconfirmedCount;
  const returnedToTrainingOrMatchCount =
    homeCollected.returnedToTrainingOrMatchCount + awayCollected.returnedToTrainingOrMatchCount;

  const injuryFactors: InjuryDataQualityFactor[] = [
    {
      key: 'actual_news_fetched',
      label: 'الأخبار الفعلية المسترجعة للفريقين خلال آخر 7 أيام',
      met: bothNews7dHaveArticles,
      detail: anyNews7dHasArticles
        ? `المضيف: ${homeNewsCount} مقال · الضيف: ${awayNewsCount} مقال (الإجمالي ${totalNews7dArticles} خبر منشور مع روابط)`
        : 'لم يتم العثور على أخبار حديثة مسترجعة لأي من الفريقين (0 مقالات فعلية)',
    },
    {
      key: 'news_freshness',
      label: 'حداثة الأخبار والتقارير المرتبطة باللاعبين',
      met: totalFreshAvailabilityNews > 0 || confirmedMultiSourceCount > 0,
      detail:
        totalFreshAvailabilityNews > 0
          ? `تم استرجاع ${totalFreshAvailabilityNews} خبر جاهزية/إصابات حديث خلال آخر 7 أيام`
          : anyNews7dHasArticles
            ? `استُرجعت ${totalNews7dArticles} مقالات عامة للفريقين دون تقارير إصابات حديثة محددة`
            : 'لا توجد أخبار حديثة خلال آخر 7 أيام — المصادر المتصلة تقنياً لا ترفع الدرجة وحدها',
    },
    {
      key: 'independent_actual_sources',
      label: 'استقلال المصادر ذات النتائج الفعلية (ليس مجرد اتصال الموقع)',
      met: minActualSources >= 2,
      detail: `مصادر استرجعت نتائج فعلية: المضيف ${homeCollected.sourcesWithActualDataCount} · الضيف ${awayCollected.sourcesWithActualDataCount} (من أصل ${minConnectedHttpSources} مواقع متصلة تقنياً)`,
    },
    {
      key: 'player_state_and_appearances',
      label: 'التحقق من قائمة الموسم وآخر مشاركة فعلية لكل لاعب',
      met: bothRostersVerified,
      detail: bothRostersVerified
        ? `تم فحص قوائم الموسم وآخر مشاركة/تشكيلة (استُبعدت ${oldOrReturnedExcludedCount} حالة قديمة أو عائدة للمشاركة)`
        : 'قائمة الموسم الكاملة غير متوفرة لأحد الفريقين (الاعتماد على آخر 5 مباريات)',
    },
    {
      key: 'official_lineup',
      label: 'صدور التشكيلة الرسمية للمباراة القادمة',
      met: hasOfficialUpcomingLineups,
      detail: hasOfficialUpcomingLineups
        ? 'التشكيلة الرسمية صادرة للفريقين'
        : hasPartialUpcomingLineup
          ? 'صدرت التشكيلة لأحد الفريقين فقط'
          : 'لم تصدر التشكيلة الرسمية بعد — تُعرض تشكيلة آخر مباراة كمرجع فقط',
    },
  ];

  // Score strictly from extracted evidence (100% immune to empty HTTP 200 connections):
  let injuryScore = 0;
  // 1) Actual team news retrieved (0..25)
  if (bothNews7dHaveArticles) injuryScore += 25;
  else if (anyNews7dHasArticles) injuryScore += 12;

  // 2) Recency of availability/injury reports (0..20)
  if (totalFreshAvailabilityNews > 0 || confirmedMultiSourceCount > 0) injuryScore += 20;
  else if (anyNews7dHasArticles) injuryScore += 10;

  // 3) Independent sources WITH actual extracted data (0..25)
  if (minActualSources >= 2) injuryScore += 25;
  else if (minActualSources === 1) injuryScore += 10;

  // 4) Current roster & last appearance verification (0..15)
  if (bothRostersVerified) injuryScore += 15;
  else if (homeCollected.hasCurrentRoster || awayCollected.hasCurrentRoster) injuryScore += 7;

  // 5) Official upcoming lineup (0..15)
  if (hasOfficialUpcomingLineups) injuryScore += 15;
  else if (hasPartialUpcomingLineup) injuryScore += 7;

  // Hard cap: if 0 actual news articles retrieved AND no official lineups, NEVER claim high or inflated quality!
  if (!anyNews7dHasArticles && !hasOfficialUpcomingLineups) {
    injuryScore = Math.min(injuryScore, 35);
  } else if (!bothNews7dHaveArticles && !hasOfficialUpcomingLineups) {
    injuryScore = Math.min(injuryScore, 65);
  }

  const injuryLevelLabel: InjuryDataQualityReport['levelLabel'] =
    injuryScore >= 78 ? 'جودة عالية' : injuryScore >= 50 ? 'جودة متوسطة' : 'جودة منخفضة';

  const injurySummary = !anyNews7dHasArticles
    ? 'لم يتم العثور على أخبار حديثة مسترجعة لأي من الفريقين خلال آخر 7 أيام — درجة الجودة منخفضة لأن اتصال المصادر تقنياً لا يُعد دليلاً دون نتائج فعلية.'
    : hasOfficialUpcomingLineups && minActualSources >= 2 && bothNews7dHaveArticles
      ? 'تم استرجاع أخبار حديثة للفريقين من مصادر مستقلة مع التحقق من حالة اللاعبين وصدور التشكيلة الرسمية.'
      : 'تتوفر نتائج جزئية فقط (نقص في التشكيلة الرسمية أو أخبار أحد الفريقين) — لا يُعدّل نموذج Poisson إلا بحالات مؤكدة من مصدرين مستقلين.';

  const injuryDataQuality: InjuryDataQualityReport = {
    score: injuryScore,
    levelLabel: injuryLevelLabel,
    sourcesWithActualDataCount: minActualSources,
    connectedHttpSourcesCount: minConnectedHttpSources,
    news7dChecked: bothNews7dHaveArticles,
    news7dArticlesCount: totalNews7dArticles,
    freshNews7dCount: totalFreshAvailabilityNews,
    officialLineupsAvailable: hasOfficialUpcomingLineups,
    confirmedMultiSourceCount,
    conflictOrDoubtCount,
    oldOrReturnedExcludedCount,
    recheckedUnconfirmedCount,
    returnedToTrainingOrMatchCount,
    summary: injurySummary,
    factors: injuryFactors,
  };

  // General statistical data quality (strictly separate from injuryDataQuality score)
  const checks: DataQualityCheck[] = [
    {
      key: 'matches',
      label: 'آخر 5 مباريات مكتملة لكل فريق',
      available: home.last5Matches.length === 5 && away.last5Matches.length === 5,
      detail: `المضيف: ${home.last5Matches.length}/5 · الضيف: ${away.last5Matches.length}/5`,
    },
    {
      key: 'splits',
      label: 'بيانات الأداء داخل وخارج الديار',
      available: Boolean(
        home.seasonHome || away.seasonAway || (home.last5Home.played > 0 && away.last5Away.played > 0)
      ),
      detail:
        home.seasonHome && away.seasonAway
          ? 'تتوفر إحصائيات الموسم الكاملة للملعب والضيف'
          : 'الاعتماد على آخر 5 مباريات لعدم توفر سجل الموسم الكامل',
    },
    {
      key: 'boxscores',
      label: 'إحصائيات التسديد والاستحواذ والتشكيلات',
      available: homeCollected.boxscoreFetchedCount >= 3 && awayCollected.boxscoreFetchedCount >= 3 && hasLineups,
      detail: `تفاصيل ${homeCollected.boxscoreFetchedCount} للمضيف و${awayCollected.boxscoreFetchedCount} للضيف${hasOfficialUpcomingLineups ? ' · التشكيلة الرسمية للمباراة متاحة' : hasLineups ? ' · تشكيلة آخر مباراة (مرجع فقط)' : ''}`,
    },
    {
      key: 'standings',
      label: 'ترتيب الدوري لتقييم قوة الخصوم',
      available: standingsMap.size > 0,
      detail:
        standingsMap.size > 0
          ? `جدول الترتيب متاح (${standingsMap.size} فريقاً)`
          : 'جدول الترتيب غير متاح لهذه البطولة من المصدر المجاني',
    },
    {
      key: 'xg',
      label: 'بيانات الأهداف المتوقعة الحقيقية (xG / xGA)',
      available: homeCollected.hasAnyXG || awayCollected.hasAnyXG,
      detail:
        homeCollected.hasAnyXG || awayCollected.hasAnyXG
          ? 'متوفرة من ESPN أو PitchAPI أو API.SH Understat بعد مطابقة المباراة والنتيجة'
          : 'غير متوفرة من ESPN أو PitchAPI أو API.SH Understat لهذه المباريات (يُستخدم نموذج بواسون من الأهداف الفعلية دون اختلاق xG)',
    },
  ];

  const weights = [28, 22, 20, 18, 12];
  let qualityScore = 0;
  checks.forEach((chk, i) => {
    if (chk.available) qualityScore += weights[i];
    else if (chk.key === 'matches') {
      const partial = Math.min(1, (home.last5Matches.length + away.last5Matches.length) / 10);
      qualityScore += Math.round(weights[i] * partial);
    }
  });

  // Requirement 7: NEVER raise overall reliabilityLabel to 'موثوقية عالية' if injury data or important official lineups are missing!
  const missingImportantInjuryOrLineup =
    !hasOfficialUpcomingLineups ||
    !hasReliableInjuryVerification ||
    injuryDataQuality.levelLabel !== 'جودة عالية';

  let reliabilityLabel: PredictionResponse['dataQuality']['reliabilityLabel'] =
    qualityScore >= 80 ? 'موثوقية عالية' : qualityScore >= 55 ? 'موثوقية متوسطة' : 'موثوقية محدودة';

  let cappedByMissingInjuryOrLineup = false;
  let capReason: string | null = null;
  if (missingImportantInjuryOrLineup && reliabilityLabel === 'موثوقية عالية') {
    reliabilityLabel = 'موثوقية متوسطة';
    cappedByMissingInjuryOrLineup = true;
    capReason = !hasOfficialUpcomingLineups
      ? 'سُقفت الموثوقية العامة عند «متوسطة» لأن التشكيلة الرسمية للمباراة لم تصدر بعد.'
      : 'سُقفت الموثوقية العامة عند «متوسطة» لعدم اكتمال جودة بيانات الإصابات متعددة المصادر.';
  }

  const warnings: MissingDataWarning[] = [];
  if (cappedByMissingInjuryOrLineup && capReason) {
    warnings.push({
      code: 'RELIABILITY_CAPPED',
      title: 'ضبط درجة الموثوقية بسبب نقص الإصابات أو التشكيلات الرسمية',
      message: capReason,
      severity: 'info',
    });
  }
  if (!homeCollected.hasAnyXG && !awayCollected.hasAnyXG) {
    warnings.push({
      code: 'NO_XG',
      title: 'بيانات xG / xGA غير متوفرة من ESPN أو PitchAPI أو API.SH Understat',
      message:
        'لم تتوفر قيم xG / xGA مطابقة لهذه المباريات من ESPN أو PitchAPI أو API.SH Understat. لم يتم اختلاق أي أرقام بديلة؛ يستمر نموذج بواسون بالاعتماد على الأهداف الفعلية وقوة الخصوم.',
      severity: 'warning',
    });
  }
  if (!hasReliableInjuryVerification) {
    warnings.push({
      code: 'NO_TWO_SOURCE_INJURY',
      title: 'التحقق متعدد المصادر للإصابات لم يبلغ مصدرين كاملين للفريقين',
      message:
        'يشترط النظام مقارنة مصدرين مستقلين على الأقل وعدم الاعتماد على FPL API وحده؛ أي حالة غير مؤكدة من مصدرين لا تُعدّل نموذج بواسون.',
      severity: 'info',
    });
  }
  if (hasAnySourceConflicts) {
    warnings.push({
      code: 'SOURCE_CONFLICT',
      title: 'رُصد تعارض أو شكوك بين مصادر حالة بعض اللاعبين',
      message:
        'تم تصنيف الحالات المتعارضة ضمن «تعارض أو شكوك» وإعادة فحص أخبار العودة للتدريبات خلال آخر 7 أيام، ولا يُطبّق أي تعديل على بواسون إلا للحالات المؤكدة المؤثرة.',
      severity: 'warning',
    });
  }
  if (!hasOfficialUpcomingLineups) {
    warnings.push({
      code: 'LINEUP_NOT_OFFICIAL',
      title: 'التشكيلة الرسمية للمباراة الحالية لم تصدر بعد',
      message:
        'تظهر تشكيلة آخر مباراة مكتملة كمرجع تاريخي فقط، ولا تُعامل كتشكيلة رسمية للمواجهة القادمة حتى تُنشر رسمياً.',
      severity: 'info',
    });
  }
  if (standingsMap.size === 0) {
    warnings.push({
      code: 'NO_STANDINGS',
      title: 'جدول الترتيب غير متاح لضبط قوة الخصوم',
      message:
        'لم يتوفر جدول الترتيب الكامل لهذه البطولة لتقييم قوة المنافسين أو حساب معدل أهداف الدوري الدقيق؛ تم استخدام خط الأساس الإحصائي للدوري.',
      severity: 'info',
    });
  }
  if (home.last5Matches.length < 5 || away.last5Matches.length < 5) {
    warnings.push({
      code: 'PARTIAL_MATCHES',
      title: 'عدد المباريات المكتملة أقل من 5',
      message: `تم العثور على ${home.last5Matches.length} مباريات مكتملة للمضيف و${away.last5Matches.length} للضيف فقط في الموسم الحالي.`,
      severity: 'warning',
    });
  }

  const nowIso = new Date().toISOString();
  const fplHome = home.verificationSourcesChecked.find(
    (s) => s.name === 'Official Premier League (FPL API)'
  );
  const fplAway = away.verificationSourcesChecked.find(
    (s) => s.name === 'Official Premier League (FPL API)'
  );
  const fplRecord = fplHome?.hasActualResults ? fplHome : fplAway ?? fplHome;

  const sourcesUsed = ['ESPN Public Soccer API (site.api.espn.com)'];
  if (homeCollected.usedUnderstatXg || awayCollected.usedUnderstatXg) {
    sourcesUsed.push('API.SH Understat (xG / xGA)');
  }
  if (fplRecord?.hasActualResults) {
    sourcesUsed.push('Official Premier League (FPL API)');
  }
  for (const feedName of [
    'ESPN Team News (آخر 7 أيام)',
    'BBC Sport (آخر 7 أيام)',
    'The Guardian (آخر 7 أيام)',
    'Sky Sports (آخر 7 أيام)',
  ]) {
    const recH = home.verificationSourcesChecked.find((s) => s.name === feedName);
    const recA = away.verificationSourcesChecked.find((s) => s.name === feedName);
    if (recH?.hasActualResults || recA?.hasActualResults) {
      sourcesUsed.push(feedName);
    }
  }
  if (process.env.API_FOOTBALL_KEY?.trim()) {
    sourcesUsed.push('API-Football v3 (Injuries)');
  }

  const sourceRecords: DataSourceRecord[] = [
    {
      name: 'ESPN Schedule & Team Stats',
      scope: 'آخر 5 مباريات ونتائج الأرض والخارج والراحة',
      status: home.last5Matches.length === 5 && away.last5Matches.length === 5 ? 'بيانات مسترجعة' : 'جزئي',
      articlesCount: home.last5Matches.length + away.last5Matches.length,
      updatedAt: homeCollected.scheduleFetchedAt || nowIso,
    },
    {
      name: 'ESPN Match Summary & Rosters',
      scope: 'التسديدات، الاستحواذ، xG (إن وجد)، والتشكيلات',
      status:
        homeCollected.boxscoreFetchedCount > 0 || awayCollected.boxscoreFetchedCount > 0
          ? 'بيانات مسترجعة'
          : 'غير متاح',
      articlesCount: homeCollected.boxscoreFetchedCount + awayCollected.boxscoreFetchedCount,
      updatedAt: homeCollected.summaryFetchedAt || awayCollected.summaryFetchedAt || nowIso,
    },
    {
      name: 'ESPN League Standings',
      scope: 'جدول الترتيب ومعدل نقاط الخصوم',
      status: standingsMap.size > 0 ? 'بيانات مسترجعة' : 'غير متاح',
      articlesCount: standingsMap.size,
      updatedAt: standingsRes?.fetchedAt || nowIso,
    },
    {
      name: process.env.API_FOOTBALL_KEY?.trim() ? 'ESPN + API-Football v3' : 'ESPN Injuries Feed',
      scope: 'الإصابات والإيقافات',
      status:
        (home.verificationSourcesChecked.find((s) => s.name === 'ESPN Injuries Feed')?.hasActualResults ||
          away.verificationSourcesChecked.find((s) => s.name === 'ESPN Injuries Feed')?.hasActualResults)
          ? 'بيانات مسترجعة'
          : espnInjuriesFeedHasData
            ? 'متصل بلا نتائج'
            : 'غير متاح',
      articlesCount:
        (home.verificationSourcesChecked.find((s) => s.name === 'ESPN Injuries Feed')?.playerMatchesCount ?? 0) +
        (away.verificationSourcesChecked.find((s) => s.name === 'ESPN Injuries Feed')?.playerMatchesCount ?? 0),
      updatedAt: injuriesRes?.fetchedAt || nowIso,
    },
  ];

  if (fplRecord) {
    sourceRecords.push({
      name: fplRecord.name,
      scope: 'قائمة الدوري الإنجليزي (تُدمج مع مصادر أخرى ولا تُعتمد منفردة)',
      status: fplRecord.hasActualResults
        ? 'بيانات مسترجعة'
        : fplRecord.status === 'متصل بلا نتائج للفريق'
          ? 'متصل بلا نتائج'
          : 'غير متاح',
      articlesCount: (fplHome?.playerMatchesCount ?? 0) + (fplAway?.playerMatchesCount ?? 0),
      updatedAt: fplRecord.updatedAt,
    });
  }
  for (const feedName of [
    'ESPN Team News (آخر 7 أيام)',
    'BBC Sport (آخر 7 أيام)',
    'The Guardian (آخر 7 أيام)',
    'Sky Sports (آخر 7 أيام)',
  ]) {
    const recH = home.verificationSourcesChecked.find((s) => s.name === feedName);
    const recA = away.verificationSourcesChecked.find((s) => s.name === feedName);
    const rec = recH ?? recA;
    if (rec) {
      const totalArts = (recH?.articlesFetchedCount ?? 0) + (recA?.articlesFetchedCount ?? 0);
      sourceRecords.push({
        name: rec.name,
        scope: 'أخبار الفريق والعودة للتدريبات خلال آخر 7 أيام',
        status:
          totalArts > 0
            ? 'بيانات مسترجعة'
            : rec.status === 'غير متوفر'
              ? 'غير متاح'
              : 'متصل بلا نتائج',
        articlesCount: totalArts,
        updatedAt: rec.updatedAt,
      });
    }
  }

  const dataQualityReport = {
    score: qualityScore,
    reliabilityLabel,
    cappedByMissingInjuryOrLineup,
    capReason,
    checks,
  };

  let aiAnalysis: AiBettingAnalysisReport | undefined;
  let aiStatus: HtFtAiStatus | undefined;
  if (!options?.skipAiAnalysis) {
    try {
      aiAnalysis = await analyzeMatchWithGeminiAI({
        league,
        home,
        away,
        headToHead,
        leagueAvgHomeGoals,
        leagueAvgAwayGoals,
        usedLeagueBaselineFallback,
        warnings,
        eventId: upcomingMatchId,
        matchDate: upcomingMatchDate,
        baselinePoisson: poisson,
        dataQualityScore: dataQualityReport.score,
        dataQualityLabel: dataQualityReport.reliabilityLabel,
        // Poisson values are supplied only for deterministic report rendering; the AI prompt receives factual inputs only.
      });
      // Do not replace the mathematical Poisson engine with AI-derived estimates.
      const usedProvider = aiAnalysis.provider ?? 'gemini';
      aiStatus = {
        available: true,
        provider: usedProvider,
        modelName: aiAnalysis.modelName,
        fallbackOccurred: usedProvider !== 'gemini',
        fallbackReason: aiAnalysis.fallbackReason ?? null,
        errorMessage: null,
      };
      const analystSourceTitle = `${getAiProviderLabel(usedProvider)} Football Analyst (${aiAnalysis.modelName})`;
      sourcesUsed.unshift(analystSourceTitle);
      sourceRecords.unshift({
        name: analystSourceTitle,
        scope: 'التحليل الكروي وتقدير الأهداف المتوقعة وتقييم الأسواق الثلاثة',
        status: 'بيانات مسترجعة',
        updatedAt: aiAnalysis.generatedAt,
      });

    } catch (err) {
      const geminiErr =
        err instanceof GeminiAnalystError
          ? err
          : new GeminiAnalystError(
              err instanceof Error ? err.message : 'تعذر الاتصال بمحرك الذكاء الاصطناعي',
              'UPSTREAM_ERROR'
            );
      console.error('[Match Analysis Service] AI engines unavailable (returning verified Poisson analysis + aiStatus):', {
        slug,
        homeId,
        awayId,
        eventId: upcomingMatchId,
        code: geminiErr.code,
        message: geminiErr.message,
      });
      aiStatus = {
        available: false,
        provider: 'poisson',
        modelName: null,
        fallbackOccurred: true,
        errorCode: geminiErr.code,
        errorMessage: geminiErr.message,
      };
      warnings.unshift({
        code: 'GEMINI_AI_UNAVAILABLE',
        title: 'تم استخدام نموذج Poisson الرياضي فقط (تعذر التحليل عبر جميع محركات الذكاء الاصطناعي)',
        message: `${geminiErr.message} تم حساب وعرض التوقعات بالاعتماد على محرك Poisson الرياضي وإحصائيات الفريقين الحقيقية دون تدخل الذكاء الاصطناعي.`,
        severity: 'warning',
      });
    }
  }

  const backtestRecords = loadBacktestStore().records;
  const historicalMarketStats = computeHistoricalMarketStats(backtestRecords);
  const targetKickoffMs = Date.parse(upcomingMatchDate ?? nowIso);
  const dixonColesSamples = backtestRecords
    .filter((record) =>
      record.recordOrigin === 'pre_kickoff_saved' &&
      record.status === 'completed' &&
      record.actualResult &&
      record.leagueSlug === league.slug &&
      Number.isFinite(Date.parse(record.matchDate)) &&
      Date.parse(record.matchDate) < (Number.isFinite(targetKickoffMs) ? targetKickoffMs : Date.now())
    )
    .map((record) => ({
      lambdaHome: record.adjustedPoisson.lambdaHome,
      lambdaAway: record.adjustedPoisson.lambdaAway,
      homeGoals: record.actualResult!.homeGoals,
      awayGoals: record.actualResult!.awayGoals,
    }));
  const enhancedMarketModel = buildDixonColesMarketModel(
    poisson.lambdaHome,
    poisson.lambdaAway,
    dixonColesSamples
  );

  const { bestBet, probabilityValidation } = analyzeBestBet({
    leagueNameAr: league.nameAr,
    home,
    away,
    poisson,
    baselinePoisson,
    absenceAdjustmentApplied: recalculation.recalculated,
    dataQuality: dataQualityReport,
    uncertainKeyPlayerScenarios,
    historicalMarketStats,
    generatedAt: nowIso,
  });

  if (probabilityValidation.haltBestBet && probabilityValidation.haltReason) {
    warnings.push({
      code: 'VALIDATION_HALT',
      title: aiAnalysis ? 'تم إيقاف ترشيح Best Bet AI احترازياً' : 'تم إيقاف ترشيح Best Bet (Poisson) احترازياً',
      message: probabilityValidation.haltReason,
      severity: 'warning',
    });
  }

  // Separated 5 Pure-Football Confidence Dimensions (100% independent of betting odds)
  const matchesRatio = Math.min(1, (home.last5Matches.length + away.last5Matches.length) / 10);
  const matchQualityRaw = Math.round(
    matchesRatio * 65 + (standingsMap.size > 0 ? 35 : 0)
  );
  const lineupQualityScore = hasOfficialUpcomingLineups
    ? 100
    : hasPartialUpcomingLineup
      ? 55
      : hasLineups
        ? 25
        : 0;
  const hasXGBothOrAny = homeCollected.hasAnyXG || awayCollected.hasAnyXG;
  const hasShotsBoth =
    home.avgShots !== null && away.avgShots !== null;
  const hasScheduleGap =
    home.congestion.daysSinceLastMatch !== null && away.congestion.daysSinceLastMatch !== null;
  const footballMetricsScore = Math.min(
    100,
    Math.round(
      (hasXGBothOrAny ? 40 : 0) +
        (hasShotsBoth ? 35 : 15) +
        (hasScheduleGap ? 25 : 10)
    )
  );

  let finalReliabilityScore = qualityScore;
  if (probabilityValidation.haltBestBet) {
    finalReliabilityScore = Math.min(finalReliabilityScore, 45);
  } else if (!hasOfficialUpcomingLineups || injuryDataQuality.levelLabel !== 'جودة عالية') {
    finalReliabilityScore = Math.min(finalReliabilityScore, 74);
  }
  const finalRelLabel =
    finalReliabilityScore >= 80 && !probabilityValidation.haltBestBet
      ? 'موثوقية عالية'
      : finalReliabilityScore >= 55
        ? 'موثوقية متوسطة'
        : 'موثوقية محدودة';

  const confidenceBreakdown: SeparatedConfidenceReport = {
    matchDataQuality: {
      score: matchQualityRaw,
      label: matchQualityRaw >= 80 ? 'عالية' : matchQualityRaw >= 55 ? 'متوسطة' : 'محدودة',
      detail: `استناداً إلى ${home.last5Matches.length}/5 و${away.last5Matches.length}/5 مباريات${standingsMap.size > 0 ? ' + جدول الترتيب وقوة الخصوم' : ' (دون جدول ترتيب)'}`,
    },
    injuryDataQuality: {
      score: injuryDataQuality.score,
      label: injuryDataQuality.levelLabel,
      detail: injuryDataQuality.summary,
    },
    lineupDataQuality: {
      score: lineupQualityScore,
      label: hasOfficialUpcomingLineups
        ? 'رسمية مؤكدة للفريقين'
        : hasPartialUpcomingLineup
          ? 'رسمية جزئية (فريق واحد)'
          : hasLineups
            ? 'مرجعية سابقة فقط (غير رسمية للمباراة)'
            : 'غير متوفرة',
      detail: hasOfficialUpcomingLineups
        ? 'صدرت التشكيلات الرسمية للمباراة القادمة للطرفين.'
        : 'التشكيلة الرسمية لمباراة اليوم لم تُنشر بعد؛ الأسماء المعروضة مرجع لآخر مباراة مكتملة.',
    },
    footballMetricsQuality: {
      score: footballMetricsScore,
      label:
        footballMetricsScore >= 80
          ? 'عالية (xG + تسديدات + راحة)'
          : footballMetricsScore >= 55
            ? 'متوسطة (أهداف + تسديدات + إرهاق)'
            : 'أساسية',
      detail: `${hasXGBothOrAny ? 'تتوفر قيم xG/xGA' : 'دون xG من المصدر'} · ${hasShotsBoth ? 'تتوفر التسديدات' : 'تسديدات جزئية'} · ${hasScheduleGap ? 'جدول الإرهاق والراحة محسوب' : 'راحة غير مكتملة'}.`,
    },
    finalPredictionReliability: {
      score: finalReliabilityScore,
      label: finalRelLabel,
      detail: probabilityValidation.haltBestBet
        ? 'مقيدة بسبب فشل أحد اختبارات الاتساق الرياضي.'
        : capReason || 'مقياس لاكتمال بيانات كرة القدم واتساق النماذج — مستقل تماماً عن الكوط.',
    },
    explicitDisclaimer:
      'تنبيه منهجي: جميع مؤشرات الجودة والموثوقية تقيس اكتمال بيانات كرة القدم (المباريات، الإصابات، التشكيلات، xG والإرهاق) دون أي اعتماد على الكوط، ولا تعني ضمان نجاح أي توقع.',
  };

  // Independent shadow ledger: capture every eligible fixture, including first-pass
  // homepage/market inspections that intentionally skip the legacy backtest store.
  if (upcomingMatchId && upcomingMatchDate) {
    const learningSnapshotSaved = captureLearningPrediction({
      schemaVersion: 1,
      id: makeBacktestRecordId(slug, upcomingMatchId),
      leagueSlug: slug,
      eventId: upcomingMatchId,
      kickoffAt: upcomingMatchDate,
      predictedAt: nowIso,
      homeTeamId: home.team.id,
      homeTeamName: home.team.nameAr,
      awayTeamId: away.team.id,
      awayTeamName: away.team.nameAr,
      source: 'poisson_raw_pre_learning',
      status: 'pending',
      actualResult: null,
      baselinePoisson,
      rawAdjustedPoisson,
      markets: {
        homeWin: rawAdjustedPoisson.homeWinProb,
        draw: rawAdjustedPoisson.drawProb,
        awayWin: rawAdjustedPoisson.awayWinProb,
        over25: rawAdjustedPoisson.over25Prob,
        under25: rawAdjustedPoisson.unifiedMarkets?.under25Prob ?? 100 - rawAdjustedPoisson.over25Prob,
        bttsYes: rawAdjustedPoisson.bttsYesProb,
        bttsNo: rawAdjustedPoisson.bttsNoProb,
      },
    });
    if (!learningSnapshotSaved.saved && !learningSnapshotSaved.alreadyTracked) {
      console.warn('[Learning Ledger] Eligible fixture snapshot was rejected:', upcomingMatchId);
    }
  }

  let backtestSaved: BacktestSavedNotice;
  if (options?.skipBacktestSave) {
    backtestSaved = {
      saved: false,
      alreadyTracked: false,
      eventId: upcomingMatchId,
      matchDate: upcomingMatchDate,
      note: 'هذا المسار مستثنى من سجل التقييم؛ تُحفظ توقعات الصفحة الرئيسية وأفضل 5 والتحليل الفردي فقط.',
    };
  } else if (upcomingMatchId && upcomingMatchDate) {
    const kickoffMs = new Date(upcomingMatchDate).getTime();
    if (Number.isFinite(kickoffMs) && kickoffMs > Date.now()) {
      const hasAbsAdj = recalculation.recalculated;
      const absNote = hasAbsAdj
        ? recalculation.reason
        : 'دون تعديل غيابات (النموذج الأساسي والمعدل متطابقان)';
      const preKickoffRecord: BacktestPredictionRecord = {
        id: makeBacktestRecordId(slug, upcomingMatchId),
        recordOrigin: 'pre_kickoff_saved',
        leagueSlug: slug,
        leagueNameAr: league.nameAr,
        leagueNameEn: league.nameEn,
        eventId: upcomingMatchId,
        matchDate: upcomingMatchDate,
        predictedAt: nowIso,
        homeTeamId: home.team.id,
        homeTeamNameAr: home.team.nameAr,
        homeTeamNameEn: home.team.nameEn,
        homeLogo: home.team.logo,
        awayTeamId: away.team.id,
        awayTeamNameAr: away.team.nameAr,
        awayTeamNameEn: away.team.nameEn,
        awayLogo: away.team.logo,
        baselinePoisson,
        adjustedPoisson: prePlattPoisson,
        rawAdjustedPoisson,
        learningCalibration: learningProfile.active ? {
          version: 1,
          homeFactor: learningProfile.homeFactor,
          awayFactor: learningProfile.awayFactor,
          sampleSize: learningProfile.sampleSize,
          appliedAt: nowIso,
        } : null,
        hasAbsenceAdjustment: hasAbsAdj,
        attackUnreplacedFactor: ABSENCE_ATTACK_UNREPLACED_FACTOR,
        defenseUnreplacedFactor: ABSENCE_DEFENSE_UNREPLACED_FACTOR,
        absenceSummaryNote: absNote,
        bestBet: buildBestBetSnapshot(
          options && Object.prototype.hasOwnProperty.call(options, 'homepageSelectedMarket')
            ? {
                ...bestBet,
                hasClearBet: Boolean(options.homepageSelectedMarket),
                supportTier: options.homepageSelectedMarket ? bestBet.supportTier : 'لا يوجد اختيار مناسب',
                selectedMarketKey: options.homepageSelectedMarket?.marketKey ?? null,
                selectedMarketLabel: options.homepageSelectedMarket?.marketLabel ?? null,
                headline: options.homepageSelectedMarket?.marketLabel ?? 'لا يوجد سوق Poisson متاح',
                poissonProbPct: options.homepageSelectedMarket?.poissonProbPct ?? null,
              }
            : bestBet,
          nowIso
        ),
        status: 'pending',
        actualResult: null,
        evaluation: null,
      };
      const saveOutcome = upsertPreKickoffPrediction(preKickoffRecord);
      if (saveOutcome.saved) {
        await persistBacktestStoreToCloud().catch((error) => {
          console.error('[Backtest Store] Cloud persistence failed after saving a pre-kickoff prediction:', error);
        });
      }
      backtestSaved = {
        saved: saveOutcome.saved,
        alreadyTracked: saveOutcome.alreadyTracked,
        eventId: upcomingMatchId,
        matchDate: upcomingMatchDate,
        note: saveOutcome.saved
          ? 'تم حفظ أول توقع وأفضل اختيار قبل انطلاق المباراة لمقارنتهما لاحقاً بالنتيجة الرسمية.'
          : saveOutcome.alreadyTracked
            ? 'المباراة محفوظة مسبقاً؛ تم الحفاظ على أول توقع قبل الانطلاق دون استبداله أو احتسابه مرة أخرى.'
            : 'لم يُحفظ التوقع لأن موعد انطلاق المباراة قد حلّ بالفعل أو تعذر التحقق من توقيتها.',
      };
    } else {
      backtestSaved = {
        saved: false,
        alreadyTracked: false,
        eventId: upcomingMatchId,
        matchDate: upcomingMatchDate,
        note: 'لم يُحفظ التوقع في اختبار الدقة لأن موعد انطلاق المباراة قد حلّ بالفعل (يُشترط الحفظ قبل الانطلاق).',
      };
    }
  } else {
    backtestSaved = {
      saved: false,
      alreadyTracked: false,
      eventId: null,
      matchDate: null,
      note: options?.allowFixtureDiscovery === false
        ? 'هذه مواجهة غير رسمية بدون eventId موثق؛ تم التحليل للعرض فقط ولم تُحفظ في سجل التوقعات الرسمي أو اختبار الدقة.'
        : 'هذه مواجهة مقارنة اختيارية وليست مباراة رسمية مجدولة قادمة في جدول الدوري، لذلك لم تُدرج في سجل اختبار الدقة.',
    };
  }

  return {
    league,
    home,
    away,
    poisson,
    enhancedMarketModel,
    recalculation,
    uncertainKeyPlayerScenarios,
    bestBet,
    probabilityValidation,
    confidenceBreakdown,
    dataQuality: dataQualityReport,
    injuryDataQuality,
    warnings,
    generatedAt: nowIso,
    sourcesUsed,
    sourceRecords,
    backtestSaved,
    poissonLearning: {
      active: learningProfile.active,
      sampleSize: learningProfile.sampleSize,
      homeFactor: learningProfile.homeFactor,
      awayFactor: learningProfile.awayFactor,
      baselineValidationMae: learningProfile.baselineValidationMae,
      calibratedValidationMae: learningProfile.calibratedValidationMae,
      note: learningProfile.note,
    },
    headToHead,
    ...(aiAnalysis ? { aiAnalysis } : {}),
    ...(aiStatus ? { aiStatus } : {}),
  };
}

function parseCompletedHeaderResult(
  summary: EspnSummaryResponse | null,
  homeTeamId: string,
  awayTeamId: string,
  fetchedAt: string
): BacktestActualResult | null {
  const comp = summary?.header?.competitions?.[0];
  if (!comp?.status?.type?.completed) return null;
  const hComp = comp.competitors?.find((c) => String(c.id) === String(homeTeamId))
    ?? comp.competitors?.find((c) => c.homeAway === 'home');
  const aComp = comp.competitors?.find((c) => String(c.id) === String(awayTeamId))
    ?? comp.competitors?.find((c) => c.homeAway === 'away');
  if (!hComp || !aComp) return null;

  const hg = Number.parseInt(String(hComp.score ?? ''), 10);
  const ag = Number.parseInt(String(aComp.score ?? ''), 10);
  if (!Number.isFinite(hg) || !Number.isFinite(ag) || hg < 0 || ag < 0) return null;

  const halfSplit = extractHalfTimeGoalsFromSummary(
    summary,
    String(hComp.id),
    String(aComp.id),
    hg,
    ag
  );

  const outcome: '1' | 'X' | '2' = hg > ag ? '1' : hg < ag ? '2' : 'X';
  return {
    homeGoals: hg,
    awayGoals: ag,
    totalGoals: hg + ag,
    outcome,
    btts: hg > 0 && ag > 0,
    homeFirstHalfGoals: halfSplit.firstHalfGoalsFor,
    awayFirstHalfGoals: halfSplit.firstHalfGoalsAgainst,
    homeSecondHalfGoals: halfSplit.secondHalfGoalsFor,
    awaySecondHalfGoals: halfSplit.secondHalfGoalsAgainst,
    fetchedAt,
    source: 'ESPN Official Match Summary',
  };
}

export async function syncCompletedBacktestResults(): Promise<{
  checked: number;
  newlyCompleted: number;
  stillIncomplete: number;
  stillPending: number;
}> {
  const state = loadBacktestStore();
  const nowMs = Date.now();
  let checked = 0;
  let newlyCompleted = 0;
  let stillIncomplete = 0;
  let stillPending = 0;

  const targets = state.records.filter(
    (r) => r.status === 'pending' || r.status === 'incomplete'
  );

  await Promise.all(
    targets.map(async (rec) => {
      const kickoffMs = new Date(rec.matchDate).getTime();
      if (Number.isFinite(kickoffMs) && kickoffMs > nowMs) {
        rec.status = 'pending';
        stillPending++;
        return;
      }

      checked++;
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${rec.leagueSlug}/summary?event=${rec.eventId}`;
      const sumWrap = await fetchJsonCached<EspnSummaryResponse>(url, undefined, true).catch(() => null);
      const actual = sumWrap
        ? parseCompletedHeaderResult(sumWrap.data, rec.homeTeamId, rec.awayTeamId, sumWrap.fetchedAt)
        : null;

      if (actual) {
        rec.actualResult = actual;
        rec.status = 'completed';
        rec.evaluation = {
          baseline: evaluateSingleModel(rec.baselinePoisson, actual),
          adjusted: evaluateSingleModel(rec.adjustedPoisson, actual),
          bestBet: evaluateBestBetOutcome(rec.bestBet, actual),
        };
        newlyCompleted++;
      } else {
        rec.status = 'incomplete';
        rec.actualResult = null;
        rec.evaluation = null;
        stillIncomplete++;
      }
    })
  );

  state.lastSyncedAt = new Date().toISOString();
  saveBacktestStore(state);
  await persistBacktestStoreToCloud().catch((error) => {
    console.error('[Backtest Store] Cloud persistence failed after official-result sync:', error);
  });

  return { checked, newlyCompleted, stillIncomplete, stillPending };
}

function buildPreMatchRecordsFromSchedule(
  events: EspnScheduleEvent[],
  teamId: string,
  cutoffMs: number,
  opponentPpgByTeamId: ReadonlyMap<string, number> = new Map(),
  limit = 5,
  priorBufferMs = BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS,
  auditCounts?: Record<string, Set<string>>
): MatchRecord[] {
  const prior = events
    .filter((ev) => {
      const comp = ev.competitions?.[0];
      if (!comp?.status?.type?.completed) return false;
      const t = new Date(ev.date).getTime();
      const statusLabel = [comp.status?.type?.detail, comp.status?.type?.shortDetail].filter(Boolean).join(' ');
      return isEligibleCompletedPriorFixture(t, cutoffMs, true, statusLabel, priorBufferMs);
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const safeLimit = Math.max(1, limit);
  if (auditCounts && prior.length > safeLimit) {
    for (const event of prior.slice(0, prior.length - safeLimit)) auditCounts.cap?.add(String(event.id));
  }
  const selectedPrior = prior.slice(-safeLimit);

  const records: MatchRecord[] = [];
  for (const ev of selectedPrior) {
    const comp = ev.competitions?.[0];
    if (!comp?.competitors) continue;
    const ourComp = comp.competitors.find((c) => String(c.id) === String(teamId));
    const oppComp = comp.competitors.find((c) => String(c.id) !== String(teamId));
    if (!ourComp || !oppComp) continue;
    const goalsFor = Number(ourComp.score?.value ?? ourComp.score?.displayValue ?? 0);
    const goalsAgainst = Number(oppComp.score?.value ?? oppComp.score?.displayValue ?? 0);
    if (!Number.isFinite(goalsFor) || !Number.isFinite(goalsAgainst)) continue;
    const result: 'W' | 'D' | 'L' =
      goalsFor > goalsAgainst ? 'W' : goalsFor < goalsAgainst ? 'L' : 'D';
    const oppId = String(oppComp.id);
    const oppNameEn = oppComp.team?.displayName || 'Unknown';
    records.push({
      id: String(ev.id),
      date: ev.date,
      isHome: ourComp.homeAway === 'home',
      opponentId: oppId,
      opponentNameEn: oppNameEn,
      opponentNameAr: translateTeamName(oppNameEn),
      opponentLogo: oppComp.team?.logos?.[0]?.href ?? null,
      opponentRank: null,
      opponentPPG: opponentPpgByTeamId.get(oppId) ?? null,
      goalsFor,
      goalsAgainst,
      result,
      xG: null,
      xGA: null,
      shots: null,
      shotsOnTarget: null,
      possession: null,
      redCards: null,
    });
  }
  return records;
}

function buildAsOfLeagueContext(
  events: EspnScheduleEvent[],
  cutoffMs: number,
  leagueSizeHint: number,
  priorBufferMs = BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS
): {
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  usedLeagueBaselineFallback: boolean;
  opponentPpgByTeamId: Map<string, number>;
  rankByTeamId: Map<string, number>;
  leagueSize: number;
} {
  const teamStats = new Map<string, { played: number; points: number; goalsFor: number; goalsAgainst: number }>();
  let homeGoals = 0;
  let awayGoals = 0;
  let fixtures = 0;

  for (const event of events) {
    const comp = event.competitions?.[0];
    const kickoff = new Date(event.date).getTime();
    const statusLabel = [comp?.status?.type?.detail, comp?.status?.type?.shortDetail].filter(Boolean).join(' ');
    if (!comp || !isEligibleCompletedPriorFixture(kickoff, cutoffMs, Boolean(comp.status?.type?.completed), statusLabel, priorBufferMs)) continue;
    const home = comp.competitors?.find((c) => c.homeAway === 'home');
    const away = comp.competitors?.find((c) => c.homeAway === 'away');
    if (!home || !away) continue;
    const hg = Number(home.score?.value ?? home.score?.displayValue ?? NaN);
    const ag = Number(away.score?.value ?? away.score?.displayValue ?? NaN);
    if (!Number.isFinite(hg) || !Number.isFinite(ag) || hg < 0 || ag < 0) continue;

    homeGoals += hg;
    awayGoals += ag;
    fixtures++;

    const homeId = String(home.id);
    const awayId = String(away.id);
    const h = teamStats.get(homeId) ?? { played: 0, points: 0, goalsFor: 0, goalsAgainst: 0 };
    const a = teamStats.get(awayId) ?? { played: 0, points: 0, goalsFor: 0, goalsAgainst: 0 };
    h.played++;
    a.played++;
    h.points += hg > ag ? 3 : hg === ag ? 1 : 0;
    a.points += ag > hg ? 3 : ag === hg ? 1 : 0;
    h.goalsFor += hg;
    h.goalsAgainst += ag;
    a.goalsFor += ag;
    a.goalsAgainst += hg;
    teamStats.set(homeId, h);
    teamStats.set(awayId, a);
  }

  const opponentPpgByTeamId = new Map<string, number>();
  for (const [teamId, stats] of teamStats) {
    if (stats.played > 0) {
      opponentPpgByTeamId.set(teamId, stats.points / stats.played);
    }
  }

  const rankedTeams = Array.from(teamStats.entries())
    .filter(([, stats]) => stats.played > 0)
    .sort((a, b) =>
      b[1].points - a[1].points ||
      (b[1].goalsFor - b[1].goalsAgainst) - (a[1].goalsFor - a[1].goalsAgainst) ||
      b[1].goalsFor - a[1].goalsFor
    );
  const rankByTeamId = new Map<string, number>();
  rankedTeams.forEach(([teamId], index) => rankByTeamId.set(teamId, index + 1));

  const usedLeagueBaselineFallback = fixtures < 20;
  return {
    leagueAvgHomeGoals: usedLeagueBaselineFallback ? 1.48 : Number((homeGoals / fixtures).toFixed(3)),
    leagueAvgAwayGoals: usedLeagueBaselineFallback ? 1.18 : Number((awayGoals / fixtures).toFixed(3)),
    usedLeagueBaselineFallback,
    opponentPpgByTeamId,
    rankByTeamId,
    leagueSize: Math.max(leagueSizeHint, teamStats.size),
  };
}

async function computePreMatchRedCardMultiplier(
  slug: string,
  teamId: string,
  priorMatches: MatchRecord[]
): Promise<{
  attackMultiplier: number;
  defenseMultiplier: number;
  note: string | null;
}> {
  if (priorMatches.length === 0) {
    return { attackMultiplier: 1.0, defenseMultiplier: 1.0, note: null };
  }
  const latestPrior = priorMatches[priorMatches.length - 1];
  const base = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}`;
  const sumWrap = await fetchJsonCached<EspnSummaryResponse>(
    `${base}/summary?event=${latestPrior.id}`
  ).catch(() => null);
  const rosters = sumWrap?.data.rosters;
  if (!rosters) return { attackMultiplier: 1.0, defenseMultiplier: 1.0, note: null };

  const ourRoster = rosters.find((r) => String(r.team?.id) === String(teamId));
  if (!ourRoster?.roster) return { attackMultiplier: 1.0, defenseMultiplier: 1.0, note: null };

  let attMult = 1.0;
  let defMult = 1.0;
  const notes: string[] = [];

  for (const player of ourRoster.roster) {
    const rc = player.stats?.find((s) => s.name === 'redCards')?.value ?? 0;
    const name = player.athlete?.displayName;
    if (rc > 0 && name) {
      const posAbbr = (player.position?.abbreviation || '').toUpperCase();
      const isAtt = /F|ST|LW|RW|CF|SS|AM/.test(posAbbr);
      const isDef = /D|CB|LB|RB|WB|GK/.test(posAbbr);
      const startShare = player.starter ? 0.85 : 0.4;
      if (isAtt) {
        const drop = Math.min(0.12, startShare * 0.22 * ABSENCE_ATTACK_UNREPLACED_FACTOR);
        attMult *= 1 - drop;
        notes.push(`${name} (طرد سابق قبل المباراة ← هجوم -${(drop * 100).toFixed(1)}%)`);
      } else if (isDef) {
        const inc = Math.min(0.12, startShare * 0.2 * ABSENCE_DEFENSE_UNREPLACED_FACTOR);
        defMult *= 1 + inc;
        notes.push(`${name} (طرد سابق قبل المباراة ← دفاع +${(inc * 100).toFixed(1)}%)`);
      } else {
        const drop = Math.min(0.12, startShare * 0.12 * ABSENCE_ATTACK_UNREPLACED_FACTOR);
        const inc = Math.min(0.12, startShare * 0.1 * ABSENCE_DEFENSE_UNREPLACED_FACTOR);
        attMult *= 1 - drop;
        defMult *= 1 + inc;
        notes.push(`${name} (طرد سابق قبل المباراة)`);
      }
    }
  }

  return {
    attackMultiplier: Number(Math.max(0.82, Math.min(1.0, attMult)).toFixed(3)),
    defenseMultiplier: Number(Math.max(1.0, Math.min(1.2, defMult)).toFixed(3)),
    note: notes.length > 0 ? notes.join(' · ') : null,
  };
}

/**
 * Runs an authentic strictly out-of-sample walk-forward historical backtest on finished league fixtures.
 * Uses ONLY matches played strictly BEFORE each fixture's kickoff time (zero future leakage) and never counts any match twice.
 */
export async function runHistoricalWalkForwardBacktest(
  slug: string,
  maxMatches = 8,
  options?: { targetEventId?: string; persist?: boolean; audit?: { priorBufferMs: number; homeHistoryLimit: number; excludedByReason: Record<string, Set<string>> } }
): Promise<{
  league: LeagueInfo;
  addedCount: number;
  skippedDuplicateCount: number;
  evaluatedFixtures: number;
  previewRecord?: BacktestPredictionRecord | null;
  previewRecords?: BacktestPredictionRecord[];
}> {
  if (!isValidLeagueSlug(slug)) {
    throw new Error('الدوري المختار غير صالح');
  }
  const safeLimit = options?.targetEventId ? 1 : Math.max(1, Math.min(120, Math.floor(maxMatches)));
  const league = getLeagueInfo(slug)!;
  const base = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}`;

  const teamsData = await getLeagueTeamsAndFixtures(slug);

  const teamInfoMap = new Map(teamsData.teams.map((t) => [t.id, t]));
  const sampleTeams = teamsData.teams;
  const scheduleEntries = await Promise.all(
    sampleTeams.map(async (t) => {
      const s = await fetchJsonCached<EspnScheduleResponse>(`${base}/teams/${t.id}/schedule`).catch(
        () => null
      );
      return [t.id, s?.data.events ?? []] as const;
    })
  );

  const teamSchedules = new Map<string, EspnScheduleEvent[]>(scheduleEntries);
  const existingRecords = new Map(loadBacktestStore().records.map((r) => [r.id, r]));

  // Collect unique completed events
  const candidateMap = new Map<string, EspnScheduleEvent>();
  for (const events of teamSchedules.values()) {
    for (const ev of events) {
      if (ev.competitions?.[0]?.status?.type?.completed ||
          (options?.targetEventId && String(ev.id) === options.targetEventId)) {
        candidateMap.set(String(ev.id), ev);
      }
    }
  }

  const sortedCompleted = Array.from(candidateMap.values())
    .filter((event) => !options?.targetEventId || String(event.id) === options.targetEventId)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const newRecords: BacktestPredictionRecord[] = [];
  let skippedDuplicateCount = 0;

  for (const ev of sortedCompleted) {
    if (newRecords.length >= safeLimit) break;
    const eventId = String(ev.id);
    const recId = makeBacktestRecordId(slug, eventId);
    const existingRecord = existingRecords.get(recId);
    if (!options?.targetEventId && existingRecord?.recordOrigin === 'pre_kickoff_saved') {
      skippedDuplicateCount++;
      continue;
    }

    const comp = ev.competitions?.[0];
    const hComp = comp?.competitors?.find((c) => c.homeAway === 'home');
    const aComp = comp?.competitors?.find((c) => c.homeAway === 'away');
    if (!hComp || !aComp) continue;

    const homeId = String(hComp.id);
    const awayId = String(aComp.id);
    // Do not read the target fixture's live or final score before forecasting.
    // Its result is parsed only after the historical Poisson forecast is complete.
    const targetCompleted = comp?.status?.type?.completed === true;
    if (!targetCompleted && !options?.targetEventId) continue;

    // Ensure both schedules are fetched
    for (const tid of [homeId, awayId]) {
      if (!teamSchedules.has(tid)) {
        const s = await fetchJsonCached<EspnScheduleResponse>(`${base}/teams/${tid}/schedule`).catch(
          () => null
        );
        teamSchedules.set(tid, s?.data.events ?? []);
      }
    }

    const kickoffMs = new Date(ev.date).getTime();
    if (!Number.isFinite(kickoffMs)) continue;
    // ESPN exposes completion state but not a trustworthy final-whistle timestamp.
    // Keep a conservative six-hour gap so fixtures that may still have been in progress
    // at the target kickoff are excluded from every historical input.
    const priorBufferMs = options?.audit?.priorBufferMs ?? BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS;
    const strictCutoffMs = kickoffMs - priorBufferMs;
    if (options?.audit) {
      for (const events of teamSchedules.values()) for (const candidate of events) {
        const candidateComp = candidate.competitions?.[0];
        const candidateId = String(candidate.id);
        const label = [candidateComp?.status?.type?.detail, candidateComp?.status?.type?.shortDetail].filter(Boolean).join(' ');
        const candidateTime = new Date(candidate.date).getTime();
        if (/postpon|suspend|abandon|cancel/i.test(label)) options.audit.excludedByReason.delayed?.add(candidateId);
        else if (!candidateComp?.status?.type?.completed) options.audit.excludedByReason.incomplete?.add(candidateId);
        else if (!Number.isFinite(candidateTime)) options.audit.excludedByReason.invalid_date?.add(candidateId);
        else if (candidateTime < kickoffMs && candidateTime >= kickoffMs - priorBufferMs) options.audit.excludedByReason.time_buffer?.add(candidateId);
      }
    }

    const historicalContext = buildAsOfLeagueContext(
      selectHistoricalContextFixtures(Array.from(candidateMap.values()), eventId, kickoffMs, priorBufferMs),
      kickoffMs,
      // Targeted previews must not inherit the current season's team count.
      options?.targetEventId ? 0 : teamsData.teams.length,
      priorBufferMs
    );
    const homePriorAll = buildPreMatchRecordsFromSchedule(
      teamSchedules.get(homeId) ?? [],
      homeId,
      kickoffMs,
      historicalContext.opponentPpgByTeamId,
      options?.audit?.homeHistoryLimit ?? 1000,
      priorBufferMs,
      options?.audit?.excludedByReason
    );
    const awayPriorAll = buildPreMatchRecordsFromSchedule(
      teamSchedules.get(awayId) ?? [],
      awayId,
      kickoffMs,
      historicalContext.opponentPpgByTeamId,
      1000,
      priorBufferMs,
      options?.audit?.excludedByReason
    );
    const homePrior5 = homePriorAll.slice(-5);
    const awayPrior5 = awayPriorAll.slice(-5);
    if (homePrior5.length < 3 || awayPrior5.length < 3) {
      options?.audit?.excludedByReason.insufficient_prior_history?.add(eventId);
      continue;
    }

    const homeSeasonOverall = computeSplitStats(homePriorAll);
    const awaySeasonOverall = computeSplitStats(awayPriorAll);
    const homeSeasonVenue = computeSplitStats(homePriorAll.filter((m) => m.isHome));
    const awaySeasonVenue = computeSplitStats(awayPriorAll.filter((m) => !m.isHome));
    const {
      leagueAvgHomeGoals,
      leagueAvgAwayGoals,
      usedLeagueBaselineFallback,
    } = historicalContext;

    const homeStrength = computeTeamStrengths({
      last5Matches: homePrior5,
      venueMatchesLast5: homePrior5.filter((m) => m.isHome),
      seasonVenueSplit: homeSeasonVenue,
      seasonOverallSplit: homeSeasonOverall,
      leagueAvgScoredForVenue: leagueAvgHomeGoals,
      leagueAvgConcededForVenue: leagueAvgAwayGoals,
      congestionPenaltyFactor: 1.0,
      venue: 'home',
    });
    const awayStrength = computeTeamStrengths({
      last5Matches: awayPrior5,
      venueMatchesLast5: awayPrior5.filter((m) => !m.isHome),
      seasonVenueSplit: awaySeasonVenue,
      seasonOverallSplit: awaySeasonOverall,
      leagueAvgScoredForVenue: leagueAvgAwayGoals,
      leagueAvgConcededForVenue: leagueAvgHomeGoals,
      congestionPenaltyFactor: 1.0,
      venue: 'away',
    });

    const homeRank = historicalContext.rankByTeamId.get(homeId) ?? null;
    const awayRank = historicalContext.rankByTeamId.get(awayId) ?? null;
    const shrunkPrediction = calculateShrunkPoissonPrediction({
      homeAttackStrength: homeStrength.rawAttackStrength,
      homeDefenseStrength: homeStrength.rawDefenseStrength,
      awayAttackStrength: awayStrength.rawAttackStrength,
      awayDefenseStrength: awayStrength.rawDefenseStrength,
      homeSampleMatches: homeSeasonOverall.played,
      awaySampleMatches: awaySeasonOverall.played,
      homeRank,
      awayRank,
      leagueSize: historicalContext.leagueSize,
      leagueAvgHomeGoals,
      leagueAvgAwayGoals,
      usedLeagueBaselineFallback,
    });
    const rankAdjustedHome = shrunkPrediction.homeStrengths;
    const rankAdjustedAway = shrunkPrediction.awayStrengths;
    const baselinePoisson = shrunkPrediction.poisson;

    const [homeRed, awayRed] = await Promise.all([
      computePreMatchRedCardMultiplier(slug, homeId, homePrior5),
      computePreMatchRedCardMultiplier(slug, awayId, awayPrior5),
    ]);

    const hasAbsAdj =
      homeRed.attackMultiplier !== 1.0 ||
      homeRed.defenseMultiplier !== 1.0 ||
      awayRed.attackMultiplier !== 1.0 ||
      awayRed.defenseMultiplier !== 1.0;

    const adjustedPoisson = hasAbsAdj
      ? calculatePoissonPrediction({
          homeAttackStrength: Number((rankAdjustedHome.attackStrength * homeRed.attackMultiplier).toFixed(3)),
          homeDefenseStrength: Number((rankAdjustedHome.defenseStrength * homeRed.defenseMultiplier).toFixed(3)),
          awayAttackStrength: Number((rankAdjustedAway.attackStrength * awayRed.attackMultiplier).toFixed(3)),
          awayDefenseStrength: Number((rankAdjustedAway.defenseStrength * awayRed.defenseMultiplier).toFixed(3)),
          leagueAvgHomeGoals,
          leagueAvgAwayGoals,
          usedLeagueBaselineFallback,
        })
      : baselinePoisson;

    // The forecast above is now fully calculated from pre-kickoff records.
    // Only at this point may the finished target score be read, strictly for evaluation.
    const hg = targetCompleted
      ? Number.parseInt(String(hComp.score?.value ?? hComp.score?.displayValue ?? ''), 10)
      : Number.NaN;
    const ag = targetCompleted
      ? Number.parseInt(String(aComp.score?.value ?? aComp.score?.displayValue ?? ''), 10)
      : Number.NaN;
    const hasValidFinalScore = Number.isFinite(hg) && Number.isFinite(ag) && hg >= 0 && ag >= 0;
    const actualResult: BacktestActualResult | null = targetCompleted && hasValidFinalScore ? {
      homeGoals: hg,
      awayGoals: ag,
      totalGoals: hg + ag,
      outcome: hg > ag ? '1' : hg < ag ? '2' : 'X',
      btts: hg > 0 && ag > 0,
      fetchedAt: new Date().toISOString(),
      source: 'ESPN Official Match Result',
    } : null;

    const homeTeam = teamInfoMap.get(homeId);
    const awayTeam = teamInfoMap.get(awayId);
    const homeEn = homeTeam?.nameEn || hComp.team?.displayName || 'Home';
    const awayEn = awayTeam?.nameEn || aComp.team?.displayName || 'Away';
    const homeNameAr = homeTeam?.nameAr || translateTeamName(homeEn);
    const awayNameAr = awayTeam?.nameAr || translateTeamName(awayEn);

    // Compute authentic Walk-Forward Best Bet snapshot using strictly pre-match records
    const wfScore = Math.round(
      ((homePrior5.length + awayPrior5.length) / 10) * 45 + (usedLeagueBaselineFallback ? 15 : 30)
    );
    const averageAvailable = (values: Array<number | null | undefined>): number | null => {
      const available = values.filter((value): value is number => value !== null && value !== undefined && Number.isFinite(value));
      return available.length > 0
        ? Number((available.reduce((sum, value) => sum + value, 0) / available.length).toFixed(2))
        : null;
    };
    const wfMinimalAnalysis = (
      tid: string,
      tEn: string,
      tAr: string,
      tLogo: string | null,
      mList: MatchRecord[],
      str: { attackStrength: number; defenseStrength: number; opponentQualityScore: number | null; opponentQualityLabel: string },
      seasonOverall: SplitStats,
      seasonHome: SplitStats,
      seasonAway: SplitStats,
      last10: MatchRecord[]
    ): TeamDetailedAnalysis => ({
      team: {
        id: tid,
        nameEn: tEn,
        nameAr: tAr,
        shortName: tAr,
        abbreviation: tEn.slice(0, 3).toUpperCase(),
        logo: tLogo,
        color: null,
      },
      leagueRank: null,
      leaguePoints: null,
      last5Matches: mList,
      last5Overall: computeSplitStats(mList),
      last5Home: computeSplitStats(mList.filter((m) => m.isHome)),
      last5Away: computeSplitStats(mList.filter((m) => !m.isHome)),
      seasonHome,
      seasonAway,
      seasonOverall,
      avgXG: averageAvailable(mList.map((m) => m.xG)),
      avgXGA: averageAvailable(mList.map((m) => m.xGA)),
      avgShots: averageAvailable(mList.map((m) => m.shots)),
      avgShotsOnTarget: averageAvailable(mList.map((m) => m.shotsOnTarget)),
      avgPossession: averageAvailable(mList.map((m) => m.possession)),
      attackStrength: str.attackStrength,
      defenseStrength: str.defenseStrength,
      opponentQualityScore: str.opponentQualityScore,
      opponentQualityLabel: str.opponentQualityLabel,
      recentFormSequence: mList.map((m) => m.result),
      recentFormPoints: mList.reduce((s, m) => s + (m.result === 'W' ? 3 : m.result === 'D' ? 1 : 0), 0),
      congestion: {
        daysSinceLastMatch: null,
        restDaysBetweenLastTwo: null,
        matchesInLast14Days: 0,
        daysToNextMatch: null,
        nextMatchDate: null,
        level: 'غير متاح',
        fatigueLabel: 'غير متاح',
      },
      injuriesAndSuspensions: [],
      injuriesFeedAvailable: false,
      lineup: null,
      verifiedPlayers: [],
      historicalAndReturnedPlayers: [],
      newlyDiscoveredAbsences: [],
      officialLineupVerification: {
        officialConfirmed: false,
        verificationLabel: 'اختبار رجعي',
        formation: null,
        starters: [],
        missingPreviousStarters: [],
        source: null,
        publishedAt: null,
        previousMatchLineup: null,
      },
      absenceImpact: {
        verified: false,
        verificationStatusText: 'اختبار رجعي',
        confirmedOutCount: 0,
        suspendedCount: 0,
        doubtfulCount: 0,
        insufficientDataCount: 0,
        oldInjuryUnknownCount: 0,
        returnedToPlayCount: 0,
        conflictCount: 0,
        attackMultiplier: 1,
        defenseMultiplier: 1,
        summaryText: 'اختبار رجعي',
        calculationMethodTitle: '',
        calculationMethodology: [],
        keyAbsencesImpactNotes: [],
      },
      relevantNews: [],
      fetchedTeamNews: [],
      fetchedNewsCount: 0,
      verificationSourcesChecked: [],
      playerReadinessTable: [],
      last10Matches: last10,
      last10Overall: computeSplitStats(last10),
      last10Home: computeSplitStats(last10.filter((m) => m.isHome)),
      last10Away: computeSplitStats(last10.filter((m) => !m.isHome)),
      lineupChangesReport: {
        expectedLineupIsOfficial: false,
        expectedLineupLabel: 'غير متاح',
        expectedLineupUpdatedAt: new Date(strictCutoffMs).toISOString(),
        actualRecentLineupsCount: 0,
        expectedStarters: [],
        expectedFormation: null,
        consistentStarters: [],
        missedLastMatchPlayers: [],
        minutesDropPlayers: [],
        returnedAfterAbsencePlayers: [],
        tacticallyOmittedCount: 0,
        substituteRoleCount: 0,
        injuredCount: 0,
        noInfoCount: 0,
      },
      halfTimeStats: null,
    });

    const wfHomeAnalysis = wfMinimalAnalysis(
      homeId, homeEn, homeNameAr, homeTeam?.logo || null, homePrior5, {
        ...rankAdjustedHome,
        opponentQualityScore: homeStrength.opponentQualityScore,
        opponentQualityLabel: homeStrength.opponentQualityLabel,
      },
      homeSeasonOverall,
      computeSplitStats(homePriorAll.filter((m) => m.isHome)),
      computeSplitStats(homePriorAll.filter((m) => !m.isHome)),
      homePriorAll.slice(-10)
    );
    const wfAwayAnalysis = wfMinimalAnalysis(
      awayId, awayEn, awayNameAr, awayTeam?.logo || null, awayPrior5, {
        ...rankAdjustedAway,
        opponentQualityScore: awayStrength.opponentQualityScore,
        opponentQualityLabel: awayStrength.opponentQualityLabel,
      },
      awaySeasonOverall,
      computeSplitStats(awayPriorAll.filter((m) => m.isHome)),
      computeSplitStats(awayPriorAll.filter((m) => !m.isHome)),
      awayPriorAll.slice(-10)
    );

    const { bestBet: wfBestBetAnalysis } = analyzeBestBet({
      leagueNameAr: league.nameAr,
      home: wfHomeAnalysis,
      away: wfAwayAnalysis,
      poisson: adjustedPoisson,
      baselinePoisson,
      absenceAdjustmentApplied: hasAbsAdj,
      dataQuality: {
        score: wfScore,
        reliabilityLabel: wfScore >= 55 ? 'موثوقية متوسطة' : 'موثوقية محدودة',
        checks: [],
      },
      uncertainKeyPlayerScenarios: [],
      generatedAt: new Date(strictCutoffMs).toISOString(),
    });
    const wfBestBetSnap = buildBestBetSnapshot(
      wfBestBetAnalysis,
      new Date(strictCutoffMs).toISOString()
    );
    const absParts = [homeRed.note, awayRed.note].filter((x): x is string => Boolean(x));

    newRecords.push({
      id: recId,
      recordOrigin: 'historical_walk_forward',
      leagueSlug: slug,
      leagueNameAr: league.nameAr,
      leagueNameEn: league.nameEn,
      eventId,
      matchDate: ev.date,
      predictedAt: new Date(strictCutoffMs).toISOString(),
      homeTeamId: homeId,
      homeTeamNameAr: homeNameAr,
      homeTeamNameEn: homeEn,
      homeLogo: homeTeam?.logo || hComp.team?.logos?.[0]?.href || null,
      awayTeamId: awayId,
      awayTeamNameAr: awayNameAr,
      awayTeamNameEn: awayEn,
      awayLogo: awayTeam?.logo || aComp.team?.logos?.[0]?.href || null,
      historicalSnapshot: {
        league: {
          slug,
          nameAr: league.nameAr,
          nameEn: league.nameEn,
          countryAr: league.countryAr,
        },
        home: wfHomeAnalysis,
        away: wfAwayAnalysis,
        bestBet: wfBestBetAnalysis,
        dataQualityScore: wfScore,
      },
      strengthSnapshot: {
        homeAttackStrength: homeStrength.rawAttackStrength,
        homeDefenseStrength: homeStrength.rawDefenseStrength,
        awayAttackStrength: awayStrength.rawAttackStrength,
        awayDefenseStrength: awayStrength.rawDefenseStrength,
        homeSampleMatches: homeSeasonOverall.played,
        awaySampleMatches: awaySeasonOverall.played,
        homeRank,
        awayRank,
        leagueSize: historicalContext.leagueSize,
        leagueAvgHomeGoals,
        leagueAvgAwayGoals,
        usedLeagueBaselineFallback,
      },
      baselinePoisson,
      adjustedPoisson,
      hasAbsenceAdjustment: hasAbsAdj,
      attackUnreplacedFactor: ABSENCE_ATTACK_UNREPLACED_FACTOR,
      defenseUnreplacedFactor: ABSENCE_DEFENSE_UNREPLACED_FACTOR,
      absenceSummaryNote:
        absParts.length > 0
          ? absParts.join(' | ')
          : 'اختبار رجعي (بيانات ما قبل المباراة فقط — دون إصابات تاريخية غير موثقة)',
      bestBet: wfBestBetSnap,
      status: actualResult ? 'completed' : 'pending',
      actualResult,
      evaluation: actualResult ? {
        baseline: evaluateSingleModel(baselinePoisson, actualResult),
        adjusted: evaluateSingleModel(adjustedPoisson, actualResult),
        bestBet: evaluateBestBetOutcome(wfBestBetSnap, actualResult),
      } : null,
    });
  }

  let addedCount = 0;
  if (options?.persist !== false) {
    addedCount = insertHistoricalWalkForwardRecords(newRecords);
    if (addedCount > 0) {
      await persistBacktestStoreToCloud().catch((error) => {
        console.error('[Backtest Store] Cloud persistence failed after historical backtest:', error);
      });
    }
  }
  return {
    league,
    addedCount,
    skippedDuplicateCount,
    evaluatedFixtures: newRecords.length,
    ...(options?.persist === false ? { previewRecord: newRecords[0] ?? null, previewRecords: newRecords } : {}),
  };
}

export function getBacktestReport(filters: BacktestFilterOptions): BacktestSummaryMetrics {
  const state = loadBacktestStore();
  const filtered = filterBacktestRecords(state.records, filters);
  return computeBacktestMetrics(filtered, state.lastSyncedAt);
}

const DAILY_HOME_TIMEZONE = 'Africa/Casablanca';
const DAILY_HOME_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const dailyTop4Cache = new Map<string, { expiresAt: number; report: DailyTop4Report }>();
const dailyTop4InFlight = new Map<string, Promise<DailyTop4Report>>();

async function runWithTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout analyzing ${label}`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function findNearestFutureDateWithMatches(
  startDate: string,
  maxDays = 14
): Promise<{ date: string; data: DailyMatchesResponse } | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    throw new Error('صيغة التاريخ غير صحيحة للبحث عن أقرب مباريات');
  }
  const start = new Date(`${startDate}T12:00:00.000Z`);
  for (let offset = 1; offset <= maxDays; offset += 1) {
    const candidate = new Date(start);
    candidate.setUTCDate(candidate.getUTCDate() + offset);
    const date = candidate.toISOString().slice(0, 10);
    try {
      const data = await getDailyMatchesByDate(date);
      if (data.matches.length + data.unverifiedItems.length > 0) return { date, data };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('ما لقيناش مباريات فمصدر البيانات')) continue;
      throw error;
    }
  }
  return null;
}

export async function generateDailyTop4Report(
  dateInput?: string,
  bypassCache = false
): Promise<DailyTop4Report> {
  const moroccoDateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DAILY_HOME_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const todayInMorocco = `${moroccoDateParts.find((part) => part.type === 'year')?.value}-${moroccoDateParts.find((part) => part.type === 'month')?.value}-${moroccoDateParts.find((part) => part.type === 'day')?.value}`;
  const cleanDate =
    dateInput && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
      ? dateInput
      : todayInMorocco;

  if (!bypassCache) {
    const cached = dailyTop4Cache.get(cleanDate);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.report;
    }
    const existing = dailyTop4InFlight.get(cleanDate);
    if (existing) {
      return existing;
    }
  }

  const job = (async (): Promise<DailyTop4Report> => {
    const dailyData = await getDailyMatchesByDate(cleanDate);

    // Deduplicate verified and unverified fixtures by event ID.
    const seenEventIds = new Set<string>();
    const uniqueMatches: DailyMatchItem[] = [];
    for (const m of dailyData.matches) {
      const id = String(m.eventId);
      if (seenEventIds.has(id)) continue;
      seenEventIds.add(id);
      uniqueMatches.push(m);
    }

    // Inspect every upcoming fixture for the requested Morocco date, regardless of kickoff time.
    // Data quality is displayed as metadata, never used as an exclusion gate.

    const unverifiedPreMatchMatches: DailyTop4ExcludedMatch[] = [];
    const unavailableMatches: DailyMatchItem[] = [];
    const finishedOrLiveMatches: DailyTop4ExcludedMatch[] = [];
    let finishedMatchesCount = 0;
    let liveMatchesCount = 0;
    for (const uv of dailyData.unverifiedItems) {
      const uvId = uv.eventId ? String(uv.eventId) : `uv-${unverifiedPreMatchMatches.length}`;
      if (uv.eventId && seenEventIds.has(uvId)) continue;
      if (uv.eventId) seenEventIds.add(uvId);
      if (uv.match && uv.match.statusState !== 'pre') {
        if (uv.match.statusState === 'post') finishedMatchesCount += 1;
        else liveMatchesCount += 1;
        finishedOrLiveMatches.push({
          eventId: uvId,
          date: uv.match.date,
          matchTitleAr: `${uv.match.homeTeamNameAr} ضد ${uv.match.awayTeamNameAr}`,
          competitionSlug: uv.match.competitionSlug,
          competitionNameAr: uv.match.competitionNameAr,
          statusState: uv.match.statusState,
          exclusionCategory: 'finished_or_live',
          inspectedDeeply: false,
          qualityScore: null,
          qualityTier: null,
          bestMarketAttempted: null,
          poissonProbPct: null,
          exclusionReasons: ['المباراة جارية أو منتهية؛ لا تُعرض كتوقع قبل المباراة.'],
        });
        continue;
      }
      if (uv.match) unavailableMatches.push(uv.match);
      unverifiedPreMatchMatches.push({
        eventId: uvId,
        date: uv.match?.date ?? cleanDate,
        matchTitleAr: uv.match ? `${uv.match.homeTeamNameAr} ضد ${uv.match.awayTeamNameAr}` : uv.matchName,
        competitionSlug: uv.match?.competitionSlug ?? 'unknown',
        competitionNameAr: uv.match?.competitionNameAr ?? 'مسابقة غير محددة',
        statusState: 'pre',
        exclusionCategory: 'unverified',
        inspectedDeeply: false,
        qualityScore: null,
        qualityTier: null,
        bestMarketAttempted: null,
        poissonProbPct: null,
        exclusionReasons: [uv.reason],
      });
    }

    const inspectableMatches: DailyMatchItem[] = [];

    for (const match of uniqueMatches) {
      if (match.statusState !== 'pre') {
        if (match.statusState === 'post') finishedMatchesCount++;
        else liveMatchesCount++;
        finishedOrLiveMatches.push({
          eventId: match.eventId,
          date: match.date,
          matchTitleAr: `${match.homeTeamNameAr} ضد ${match.awayTeamNameAr}`,
          competitionSlug: match.competitionSlug,
          competitionNameAr: match.competitionNameAr,
          statusState: match.statusState,
          exclusionCategory: 'finished_or_live',
          inspectedDeeply: false,
          qualityScore: null,
          qualityTier: null,
          bestMarketAttempted: null,
          poissonProbPct: null,
          exclusionReasons: [
            match.statusState === 'post'
              ? 'المباراة منتهية بالفعل — مفصولة عن عداد المباريات القادمة'
              : 'المباراة جارية حالياً — مفصولة عن عداد المباريات القادمة',
          ],
        });
        continue;
      }

      if (!match.verifiedTeamsData || match.competitionSlug.toLowerCase() === 'unknown' || !isValidLeagueSlug(match.competitionSlug)) {
        unavailableMatches.push(match);
        unverifiedPreMatchMatches.push({
          eventId: match.eventId,
          date: match.date,
          matchTitleAr: `${match.homeTeamNameAr} ضد ${match.awayTeamNameAr}`,
          competitionSlug: match.competitionSlug,
          competitionNameAr: match.competitionNameAr,
          statusState: match.statusState,
          exclusionCategory: 'unverified',
          inspectedDeeply: false,
          qualityScore: null,
          qualityTier: null,
          bestMarketAttempted: null,
          poissonProbPct: null,
          exclusionReasons: ['بيانات الفريقين أو معرّف المسابقة غير صالحة للتحليل التفصيلي'],
        });
        continue;
      }

      inspectableMatches.push(match);
    }

    // First-pass Poisson/data inspection of every verified upcoming fixture; no AI calls or backtest writes.
    const evaluatedMatches: DailyTop4EvaluatedInput[] = [];
    const failedFetchMatches: DailyTop4ExcludedMatch[] = [];
    const CONCURRENCY = 5;
    let cursor = 0;

    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= inspectableMatches.length) break;
        const m = inspectableMatches[idx];
        try {
          const prediction = await runWithTimeout(
            analyzeMatchPrediction(m.competitionSlug, m.homeTeamId, m.awayTeamId, {
              skipAiAnalysis: true,
              skipBacktestSave: true,
              knownUpcomingMatchId: m.eventId,
              knownUpcomingMatchDate: m.date,
            }),
            20000,
            `${m.homeTeamNameEn} vs ${m.awayTeamNameEn}`
          );
          evaluatedMatches.push({ match: m, prediction });
        } catch (err) {
          unavailableMatches.push(m);
          const errMsg = err instanceof Error ? err.message : 'فشل جلب البيانات التفصيلية';
          failedFetchMatches.push({
            eventId: m.eventId,
            date: m.date,
            matchTitleAr: `${m.homeTeamNameAr} ضد ${m.awayTeamNameAr}`,
            competitionSlug: m.competitionSlug,
            competitionNameAr: m.competitionNameAr,
            statusState: m.statusState,
            exclusionCategory: 'failed_fetch',
            inspectedDeeply: false,
            qualityScore: null,
            qualityTier: null,
            bestMarketAttempted: null,
            poissonProbPct: null,
            exclusionReasons: [`فشل جلب البيانات التفصيلية من المصدر (${errMsg})`],
          });
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(CONCURRENCY, Math.max(1, inspectableMatches.length)) },
      () => worker()
    );
    await Promise.all(workers);

    const totalMatchesFound =
      finishedMatchesCount +
      liveMatchesCount +
      unverifiedPreMatchMatches.length +
      inspectableMatches.length;

    const reportInput = {
      date: cleanDate,
      totalMatchesFound,
      finishedMatchesCount,
      liveMatchesCount,
      unverifiedPreMatchCount: unverifiedPreMatchMatches.length,
      upcomingMatchesCount: inspectableMatches.length + unavailableMatches.length,
      evaluatedMatches,
      unavailableMatches,
      failedFetchMatches,
      finishedOrLiveMatches,
      unverifiedPreMatchMatches,
    };

    // Select up to 15 fixtures by their highest available Poisson market probability.
    const report = buildDailyTop4Report(reportInput);

    // Save only the exact market displayed on the homepage. The backtest store keeps its first snapshot immutable.
    await Promise.all(report.selectedMatches
      .filter((selected) => selected.canOpenDetailedAnalysis && selected.poissonAudit !== null)
      .map(async (selected) => {
        try {
          await runWithTimeout(
            analyzeMatchPrediction(selected.competitionSlug, selected.homeTeamId, selected.awayTeamId, {
              skipAiAnalysis: true,
              knownUpcomingMatchId: selected.eventId,
              knownUpcomingMatchDate: selected.date,
              homepageSelectedMarket:
                selected.selectedMarketKey && selected.selectedMarketLabel && selected.poissonProbPct !== null
                  ? {
                      marketKey: selected.selectedMarketKey,
                      marketLabel: selected.selectedMarketLabel,
                      poissonProbPct: selected.poissonProbPct,
                    }
                  : null,
            }),
            20000,
            `homepage snapshot ${selected.homeTeamNameEn} vs ${selected.awayTeamNameEn}`
          );
        } catch (error) {
          console.error('[Daily Home] Failed to save selected pre-kickoff market snapshot:', {
            eventId: selected.eventId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }));

    dailyTop4Cache.set(cleanDate, {
      expiresAt: Date.now() + DAILY_HOME_CACHE_TTL_MS,
      report,
    });
    return report;
  })();

  if (!bypassCache) {
    dailyTop4InFlight.set(cleanDate, job);
  }
  try {
    return await job;
  } finally {
    dailyTop4InFlight.delete(cleanDate);
  }
}

const bettingSlipCache = new Map<string, { expiresAt: number; report: BettingSlipReport }>();
const bettingSlipInFlight = new Map<string, Promise<BettingSlipReport>>();

export async function generateBettingSlipReport(
  dateInput?: string,
  bypassCache = false,
  deferAiAnalysis = false
): Promise<BettingSlipReport> {
  const cleanDate =
    dateInput && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
      ? dateInput
      : new Date().toISOString().slice(0, 10);

  if (!bypassCache) {
    const cached = bettingSlipCache.get(cleanDate);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ...cached.report,
        geminiUsage: cached.report.geminiUsage
          ? {
              ...cached.report.geminiUsage,
              sessionStats: getGeminiUsageSnapshot(),
            }
          : undefined,
      };
    }
    const existing = bettingSlipInFlight.get(cleanDate);
    if (existing) {
      return existing;
    }
  }

  const job = (async (): Promise<BettingSlipReport> => {
    const dailyData = await getDailyMatchesByDate(cleanDate);

    const seenEventIds = new Set<string>();
    const uniqueMatches: DailyMatchItem[] = [];
    for (const m of dailyData.matches) {
      const id = String(m.eventId);
      if (seenEventIds.has(id)) continue;
      seenEventIds.add(id);
      uniqueMatches.push(m);
    }

    let finishedOrLiveSkipped = 0;
    let unverifiedCount = dailyData.unverifiedItems.length;
    const inspectableMatches: DailyMatchItem[] = [];

    for (const match of uniqueMatches) {
      if (match.statusState !== 'pre') {
        finishedOrLiveSkipped++;
        continue;
      }
      if (!isBettingSlipKickoffEligible(match.date)) {
        finishedOrLiveSkipped++;
        continue;
      }
      if (!match.verifiedTeamsData || !isValidLeagueSlug(match.competitionSlug)) {
        unverifiedCount++;
        continue;
      }
      inspectableMatches.push(match);
    }

    const rawCollectedMatches: BettingSlipEvaluatedInput[] = [];
    let failedFetchCount = 0;
    const RAW_CONCURRENCY = 8;
    let rawCursor = 0;

    const rawWorker = async () => {
      while (true) {
        const idx = rawCursor++;
        if (idx >= inspectableMatches.length) break;
        const m = inspectableMatches[idx];
        try {
          const prediction = await runWithTimeout(
            analyzeMatchPrediction(m.competitionSlug, m.homeTeamId, m.awayTeamId, {
              skipBacktestSave: true,
              skipAiAnalysis: true,
              knownUpcomingMatchId: m.eventId,
              knownUpcomingMatchDate: m.date,
            }),
            12000,
            `${m.homeTeamNameEn} vs ${m.awayTeamNameEn}`
          );
          rawCollectedMatches.push({ match: m, prediction });
        } catch {
          failedFetchCount++;
        }
      }
    };

    const rawWorkers = Array.from(
      { length: Math.min(RAW_CONCURRENCY, Math.max(1, inspectableMatches.length)) },
      () => rawWorker()
    );
    await Promise.all(rawWorkers);

    // Shortlist generation never populates the full-analysis cache; match analysis is on demand.
    // Pre-screen and rank eligible matches before analyzing each selected match independently.
    const candidatePool: Array<{
      item: BettingSlipEvaluatedInput;
      preScore: number;
    }> = [];
    const nonCandidatePool: BettingSlipEvaluatedInput[] = [];

    for (const item of rawCollectedMatches) {
      const { match, prediction } = item;
      const { home, away, dataQuality, poisson, uncertainKeyPlayerScenarios } = prediction;
      const hasSevereConflict =
        uncertainKeyPlayerScenarios.some((s) => !s.canMergeScenarios) ||
        home.absenceImpact.conflictCount + away.absenceImpact.conflictCount >= 2;
      const isUnconfirmedFriendly =
        match.category === 'friendly' &&
        (!home.officialLineupVerification.officialConfirmed ||
          !away.officialLineupVerification.officialConfirmed);
      const eligibleRaw =
        home.last5Matches.length >= 4 &&
        away.last5Matches.length >= 4 &&
        dataQuality.score >= 55 &&
        !isUnconfirmedFriendly &&
        !hasSevereConflict;

      if (!eligibleRaw) {
        nonCandidatePool.push(item);
        continue;
      }

      const topRawMarketProb = Math.max(
        0,
        ...prediction.bestBet.allAnalyzedMarkets
          .filter((market) => market.available && Number.isFinite(market.poissonProbPct))
          .map((market) => market.poissonProbPct)
      );
      const tenMatchesBonus =
        Math.min(10, home.last10Matches?.length ?? home.last5Matches.length) +
        Math.min(10, away.last10Matches?.length ?? away.last5Matches.length);
      const xgBonus =
        (home.avgXG !== null ? 4 : 0) + (away.avgXG !== null ? 4 : 0);
      const h2hBonus =
        (prediction.headToHead?.matchesCount ?? 0) >= 2 ? 3 : 0;
      const preScore =
        dataQuality.score * 0.45 +
        topRawMarketProb * 0.45 +
        tenMatchesBonus * 0.5 +
        xgBonus +
        h2hBonus;

      candidatePool.push({ item, preScore });
    }

    candidatePool.sort((a, b) => b.preScore - a.preScore);

    let evaluatedMatches: BettingSlipEvaluatedInput[] = [
      ...nonCandidatePool,
      ...candidatePool.map((c) => c.item),
    ];
    let requireAiForSlip = false;
    let aiStatus: HtFtAiStatus = { available: true, provider: deferAiAnalysis ? 'poisson' : 'gemini', errorMessage: null };
    let geminiUsage: BettingSlipReport['geminiUsage'] = {
      totalCandidateMatches: 0,
      cacheHitsCount: 0,
      sentInBatchCount: 0,
      geminiApiCallsMade: 0,
      groqApiCallsMade: 0,
      cloudflareApiCallsMade: 0,
      aiProviderUsed: 'poisson',
      modelUsed: null,
      fallbackOccurred: false,
      fallbackReason: null,
      callOutcome: 'not_needed',
      callMessage: deferAiAnalysis ? 'تم الفرز الإحصائي فقط؛ التحليل الذكي الكامل يبدأ عند فتح المباراة.' : 'لا توجد مباريات مرشحة مؤهلة لإرسالها إلى محرك التحليل الذكي.',
      sessionStats: getGeminiUsageSnapshot(),
    };

    if (candidatePool.length > 0 && !deferAiAnalysis) {
      const AI_CANDIDATE_LIMIT = 6;
      const aiTargets = candidatePool.slice(0, AI_CANDIDATE_LIMIT).map((c) => c.item);
      const overflowPool = candidatePool.slice(AI_CANDIDATE_LIMIT).map((c) => c.item);
      const aiEvaluated: BettingSlipEvaluatedInput[] = [...nonCandidatePool, ...overflowPool];

      const batchInputs = aiTargets.map(({ match, prediction }) => ({
        league: prediction.league,
        home: prediction.home,
        away: prediction.away,
        headToHead: prediction.headToHead,
        leagueAvgHomeGoals: prediction.poisson.leagueAvgHomeGoals,
        leagueAvgAwayGoals: prediction.poisson.leagueAvgAwayGoals,
        usedLeagueBaselineFallback: prediction.poisson.usedLeagueBaselineFallback,
        warnings: prediction.warnings,
        eventId: match.eventId,
        matchDate: match.date,
        baselinePoisson: prediction.poisson,
      }));

      const batchResult = await analyzeBettingSlipBatchWithGeminiAI(batchInputs);
      geminiUsage = batchResult.usage;

      const backtestRecords = loadBacktestStore().records;
      const historicalStats = computeHistoricalMarketStats(backtestRecords);
      let aiSuccessCount = 0;

      for (const item of aiTargets) {
        const { match, prediction } = item;
        const aiReport = batchResult.reportsByEventId.get(String(match.eventId));
        if (!aiReport) {
          aiEvaluated.push(item);
          continue;
        }

        const updatedBestBet = analyzeBestBet({
          leagueNameAr: prediction.league.nameAr,
          home: prediction.home,
          away: prediction.away,
          poisson: aiReport.aiPoisson,
          baselinePoisson: prediction.recalculation.baselinePoisson,
          absenceAdjustmentApplied: prediction.recalculation.recalculated,
          dataQuality: prediction.dataQuality,
          uncertainKeyPlayerScenarios: prediction.uncertainKeyPlayerScenarios,
          historicalMarketStats: historicalStats,
          generatedAt: prediction.generatedAt,
        });

        aiEvaluated.push({
          match,
          prediction: {
            ...prediction,
            poisson: aiReport.aiPoisson,
            bestBet: updatedBestBet.bestBet,
            probabilityValidation: updatedBestBet.probabilityValidation,
            aiAnalysis: aiReport,
          },
        });
        aiSuccessCount += 1;
      }

      if (aiSuccessCount > 0) {
        evaluatedMatches = aiEvaluated;
        requireAiForSlip = true;
        const resolvedProvider =
          geminiUsage.aiProviderUsed === 'cloudflare' || aiEvaluated.some((e) => e.prediction.aiAnalysis?.provider === 'cloudflare')
            ? 'cloudflare'
            : geminiUsage.aiProviderUsed === 'groq' || aiEvaluated.some((e) => e.prediction.aiAnalysis?.provider === 'groq')
              ? 'groq'
              : 'gemini';
        aiStatus = {
          available: true,
          provider: resolvedProvider,
          modelName: geminiUsage.modelUsed ?? null,
          fallbackOccurred: Boolean(geminiUsage.fallbackOccurred),
          fallbackReason: geminiUsage.fallbackReason ?? null,
          errorMessage: null,
        };
      } else {
        requireAiForSlip = false;
        aiStatus = {
          available: false,
          provider: 'poisson',
          modelName: null,
          fallbackOccurred: Boolean(geminiUsage.fallbackOccurred),
          fallbackReason: geminiUsage.fallbackReason ?? null,
          errorCode: batchResult.errorCode || 'UPSTREAM_ERROR',
          errorMessage:
            batchResult.errorMessage ||
            'تعذر الحصول على تحليل عبر Gemini أو Groq أو cloudflare؛ تم عرض نتائج محرك Poisson الرياضي فقط.',
        };
        console.warn('[BettingSlip Service] Batch AI engines unavailable (using verified Poisson slip):', {
          date: cleanDate,
          errorCode: aiStatus.errorCode,
          errorMessage: aiStatus.errorMessage,
          geminiApiCallsMade: geminiUsage.geminiApiCallsMade,
          groqApiCallsMade: geminiUsage.groqApiCallsMade ?? 0,
        });
      }
    }

    const report = buildBettingSlipReport({
      date: cleanDate,
      totalMatchesFound: uniqueMatches.length + dailyData.unverifiedItems.length,
      finishedOrLiveSkipped,
      failedFetchCount,
      evaluatedMatches,
      unverifiedCount,
      requireAi: requireAiForSlip,
    });
    report.aiStatus = aiStatus;
    report.geminiUsage = geminiUsage;

    // Do not cache shortlist Poisson snapshots as full predictions. Opening a selected match performs fresh analysis.
    bettingSlipCache.set(cleanDate, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      report,
    });
    return report;
  })();

  if (!bypassCache) {
    bettingSlipInFlight.set(cleanDate, job);
  }
  try {
    return await job;
  } finally {
    bettingSlipInFlight.delete(cleanDate);
  }
}

function toHtFtTeamSnapshot(team: TeamDetailedAnalysis): HtFtTeamSnapshot {
  const last10 = team.last10Matches ?? team.last5Matches;
  return {
    team: team.team,
    leagueRank: team.leagueRank,
    leaguePoints: team.leaguePoints,
    last5Overall: team.last5Overall,
    last10Overall: team.last10Overall ?? team.last5Overall,
    halfTimeStats: team.halfTimeStats ?? null,
    congestion: team.congestion,
    recentHalfRecords: last10.map((m) => ({
      date: m.date,
      opponentNameAr: m.opponentNameAr,
      isHome: m.isHome,
      goalsFor: m.goalsFor,
      goalsAgainst: m.goalsAgainst,
      firstHalfGoalsFor: m.firstHalfGoalsFor ?? null,
      firstHalfGoalsAgainst: m.firstHalfGoalsAgainst ?? null,
      secondHalfGoalsFor: m.secondHalfGoalsFor ?? null,
      secondHalfGoalsAgainst: m.secondHalfGoalsAgainst ?? null,
    })),
  };
}

export async function analyzeMatchHtFtPrediction(
  slug: string,
  homeTeamId: string,
  awayTeamId: string,
  options?: {
    knownUpcomingMatchId?: string;
    knownUpcomingMatchDate?: string;
    skipAiAnalysis?: boolean;
  }
): Promise<HtFtPredictionResponse> {
  if (!isValidLeagueSlug(slug)) {
    throw new Error('معرف البطولة غير صالح لتحليل الشوط الأول والنتيجة النهائية');
  }
  if (!isValidNumericId(homeTeamId) || !isValidNumericId(awayTeamId)) {
    throw new Error('معرف الفريق المضيف أو الضيف غير صالح');
  }
  if (homeTeamId === awayTeamId) {
    throw new Error('يجب اختيار فريقين مختلفين لإجراء تحليل الشوط الأول والنهاية');
  }

  let basePrediction: PredictionResponse;
  try {
    basePrediction = await analyzeMatchPrediction(slug, homeTeamId, awayTeamId, {
      skipBacktestSave: true,
      skipAiAnalysis: true,
      knownUpcomingMatchId: options?.knownUpcomingMatchId,
      knownUpcomingMatchDate: options?.knownUpcomingMatchDate,
    });
  } catch (err) {
    console.error('[HT/FT Service] Failed to collect base match stats / Poisson prediction:', {
      slug,
      homeTeamId,
      awayTeamId,
      eventId: options?.knownUpcomingMatchId ?? null,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  const warnings: MissingDataWarning[] = [...basePrediction.warnings];
  const homeHalfCount = basePrediction.home.halfTimeStats?.matchesWithHalfData ?? 0;
  const awayHalfCount = basePrediction.away.halfTimeStats?.matchesWithHalfData ?? 0;
  if (homeHalfCount < 3 || awayHalfCount < 3) {
    warnings.unshift({
      code: 'PARTIAL_HALF_TIME_SPLITS',
      title: 'نقص بيانات تفصيل الشوط الأول والثاني',
      message: `توفرت إحصاءات تفصيل الأشواط في ${homeHalfCount} مباريات للمضيف و${awayHalfCount} للضيف فقط، لذا تم ترجيح نسبة الأشواط جزئياً نحو المعدل المرجعي وتقليص ثقة التوصية.`,
      severity: 'warning',
    });
  }

  const baselineHtFtMatrix = calculateHtFtPoissonPrediction({
    lambdaHomeFullTime: basePrediction.poisson.lambdaHome,
    lambdaAwayFullTime: basePrediction.poisson.lambdaAway,
    homeHalfTimeStats: basePrediction.home.halfTimeStats,
    awayHalfTimeStats: basePrediction.away.halfTimeStats,
    homeNameAr: basePrediction.home.team.nameAr,
    awayNameAr: basePrediction.away.team.nameAr,
  });

  let finalMatrix: HtFtMatrixSummary = baselineHtFtMatrix;
  let aiAnalysis: HtFtAiAnalysis | null = null;
  let aiStatus: HtFtAiStatus = {
    available: true,
    errorMessage: null,
  };
  const sourcesUsed = [...basePrediction.sourcesUsed];

  if (!options?.skipAiAnalysis) {
    try {
      const aiResult = await analyzeHtFtWithGeminiAI({
      league: basePrediction.league,
      home: basePrediction.home,
      away: basePrediction.away,
      headToHead: basePrediction.headToHead,
      leagueAvgHomeGoals: basePrediction.poisson.leagueAvgHomeGoals,
      leagueAvgAwayGoals: basePrediction.poisson.leagueAvgAwayGoals,
      usedLeagueBaselineFallback: basePrediction.poisson.usedLeagueBaselineFallback,
      warnings,
      eventId: options?.knownUpcomingMatchId ?? null,
      matchDate: options?.knownUpcomingMatchDate ?? null,
      baselinePoisson: basePrediction.poisson,
      baselineHtFtMatrix,
    });
    finalMatrix = baselineHtFtMatrix;
    aiAnalysis = aiResult.aiAnalysis;
    const usedHtFtProvider = aiResult.aiAnalysis.provider ?? 'gemini';
    aiStatus = {
      available: true,
      provider: usedHtFtProvider,
      modelName: aiResult.aiAnalysis.modelName,
      fallbackOccurred: usedHtFtProvider !== 'gemini',
      fallbackReason: aiResult.aiAnalysis.fallbackReason ?? null,
      errorMessage: null,
    };
    sourcesUsed.unshift(`${getAiProviderLabel(usedHtFtProvider)} HT/FT Analyst (${aiResult.aiAnalysis.modelName})`);
  } catch (err) {
    const geminiErr =
      err instanceof GeminiAnalystError
        ? err
        : new GeminiAnalystError(
            err instanceof Error ? err.message : 'خطأ غير متوقع في نموذج التحليل الذكي',
            'UPSTREAM_ERROR'
          );
    console.error('[HT/FT Service] AI engines unavailable (returning verified two-half Poisson matrix with explicit aiStatus):', {
      slug,
      homeTeamId,
      awayTeamId,
      code: geminiErr.code,
      message: geminiErr.message,
    });
      aiStatus = {
        available: false,
        provider: 'poisson',
        modelName: null,
        fallbackOccurred: true,
        errorCode: geminiErr.code,
        errorMessage: geminiErr.message,
      };
    }
  }

  return {
    league: basePrediction.league,
    matchDate: options?.knownUpcomingMatchDate ?? null,
    eventId: options?.knownUpcomingMatchId ?? null,
    home: toHtFtTeamSnapshot(basePrediction.home),
    away: toHtFtTeamSnapshot(basePrediction.away),
    headToHead: basePrediction.headToHead,
    htFtMatrix: finalMatrix,
    aiAnalysis,
    aiStatus,
    warnings,
    sourcesUsed,
    generatedAt: new Date().toISOString(),
  };
}




