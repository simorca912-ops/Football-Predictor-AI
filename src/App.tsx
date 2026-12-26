import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { BacktestTrackerPage } from './components/BacktestTrackerPage.tsx';
import { BettingAnalysisPage } from './components/BettingAnalysisPage.tsx';
import { LiveMatchRadar } from './components/LiveMatchRadar.tsx';
import { BettingMarketsPage } from './components/BettingMarketsPage.tsx';
import { BettingSlipPage } from './components/BettingSlipPage.tsx';
import { BottomNav, type BottomNavTab } from './components/BottomNav.tsx';
import { DailyTop4Page } from './components/DailyTop4Page.tsx';
import { FavoritesPage } from './components/FavoritesPage.tsx';
import { Header } from './components/Header.tsx';
import { Over25TopFivePage } from './components/Over25TopFivePage.tsx';
import { LeaguesPage } from './components/LeaguesPage.tsx';
import { MarketIntelligencePage } from './components/MarketIntelligencePage.tsx';
import {
  MatchSelectionPage,
  type SelectedMatchContext,
} from './components/MatchSelectionPage.tsx';
import { MatchBacktestPanel } from './components/MatchBacktestPanel.tsx';
import { PredictionResults } from './components/PredictionResults.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { buildCompetitionMeta, SUPPORTED_LEAGUES } from './shared/arabicNames.ts';
import { SafeFetchError, safeFetchJson } from './shared/safeFetchJson.ts';
import { ANALYSIS_DATA_MIGRATIONS, CURRENT_ANALYSIS_DATA_VERSION, migrateAnalysisData } from './shared/analysisDataMigrations.ts';
import {
  getIsoDateOffset,
  loadFavoriteLeagues,
  loadFavoriteMatches,
  loadUserPreferences,
  saveFavoriteLeagues,
  saveFavoriteMatches,
  saveUserPreferences,
  type FavoriteLeagueItem,
  type UserPreferences,
} from './shared/favoritesAndPrefs.ts';
import type { ThreeMarketPrediction } from './shared/threeMarketSelector.ts';
import type {
  DailyMatchesResponse,
  DailyMatchItem,
  BacktestPredictionRecord,
  LeagueInfo,
  PredictionResponse,
} from './shared/types.ts';

type SubView = 'none' | 'match-analysis' | 'deep-audit' | 'betting-markets' | 'daily-top4' | 'backtest';

const MATCH_ANALYSIS_LOCAL_CACHE_KEY = 'simou-kora-match-analysis-v1';

function getMoroccoAnalysisDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Casablanca',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getLocalPredictionKey(ctx: SelectedMatchContext): string {
  return ctx.eventId && /^\d+$/.test(ctx.eventId)
    ? `event:${ctx.eventId}`
    : `teams:${ctx.leagueSlug}:${ctx.homeTeamId}:${ctx.awayTeamId}:${ctx.date?.slice(0, 10) ?? 'undated'}`;
}

function migrateLocalPredictionCacheValue(saved: {
  date?: string;
  analyses?: Record<string, PredictionResponse>;
  analysisDataVersion?: number;
}): { date?: string; analyses?: Record<string, PredictionResponse>; analysisDataVersion: number } {
  const previousVersion = saved.analysisDataVersion ?? 0;
  if (previousVersion >= CURRENT_ANALYSIS_DATA_VERSION) {
    return { ...saved, analysisDataVersion: previousVersion };
  }
  const analyses: Record<string, PredictionResponse> = {};
  for (const [key, prediction] of Object.entries(saved.analyses ?? {})) {
    const migrated = migrateAnalysisData(
      { version: previousVersion, value: prediction },
      CURRENT_ANALYSIS_DATA_VERSION,
      ANALYSIS_DATA_MIGRATIONS
    );
    analyses[key] = migrated.value as PredictionResponse;
  }
  const result = { ...saved, analyses, analysisDataVersion: CURRENT_ANALYSIS_DATA_VERSION };
  try {
    localStorage.setItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY, JSON.stringify(result));
  } catch {
    // Keep the in-memory migrated value even if browser storage is unavailable.
  }
  return result;
}

function migrateLocalPredictionCache(): void {
  try {
    const raw = localStorage.getItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as {
      date?: string;
      analyses?: Record<string, PredictionResponse>;
      analysisDataVersion?: number;
    };
    if (saved.date !== getMoroccoAnalysisDate()) {
      localStorage.removeItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY);
      return;
    }
    migrateLocalPredictionCacheValue(saved);
  } catch {
    // A malformed browser cache is ignored; the server-side saved analysis remains available.
  }
}

function loadLocalPrediction(ctx: SelectedMatchContext): PredictionResponse | null {
  try {
    const today = getMoroccoAnalysisDate();
    const raw = localStorage.getItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { date?: string; analyses?: Record<string, PredictionResponse>; analysisDataVersion?: number };
    if (saved.date !== today) {
      localStorage.removeItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY);
      return null;
    }
    const migrated = migrateLocalPredictionCacheValue(saved);
    return migrated.analyses?.[getLocalPredictionKey(ctx)] ?? null;
  } catch {
    return null;
  }
}

function saveLocalPrediction(ctx: SelectedMatchContext, prediction: PredictionResponse): void {
  try {
    const today = getMoroccoAnalysisDate();
    const raw = localStorage.getItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY);
    const saved = raw
      ? JSON.parse(raw) as { date?: string; analyses?: Record<string, PredictionResponse>; analysisDataVersion?: number }
      : {};
    const analyses: Record<string, PredictionResponse> =
      saved.date === today && saved.analyses ? saved.analyses : {};
    analyses[getLocalPredictionKey(ctx)] = prediction;
    localStorage.setItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY, JSON.stringify({ date: today, analyses, analysisDataVersion: CURRENT_ANALYSIS_DATA_VERSION }));
  } catch {
    // The server-side same-day cache remains available if browser storage is unavailable.
  }
}

function removeLocalPrediction(ctx: SelectedMatchContext): void {
  try {
    const raw = localStorage.getItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as {
      date?: string;
      analyses?: Record<string, PredictionResponse>;
      analysisDataVersion?: number;
    };
    if (saved.date !== getMoroccoAnalysisDate() || !saved.analyses) return;
    delete saved.analyses[getLocalPredictionKey(ctx)];
    localStorage.setItem(MATCH_ANALYSIS_LOCAL_CACHE_KEY, JSON.stringify(saved));
  } catch {
    // Ignore browser-storage failures; the server still blocks finished fixtures.
  }
}

export default function App() {
  useEffect(() => {
    migrateLocalPredictionCache();
  }, []);
  const [preferences, setPreferences] = useState<UserPreferences>(() => loadUserPreferences());
  const [activeTab, setActiveTab] = useState<BottomNavTab>('home');
  const [subView, setSubView] = useState<SubView>('none');
  const [activeLeagueSlug, setActiveLeagueSlug] = useState<string | null>(null);

  const [selectedDate, setSelectedDate] = useState<string>(() => getIsoDateOffset(0));
  useEffect(() => {
    const syncMoroccoDate = () => {
      const today = getIsoDateOffset(0);
      setSelectedDate((current) => current === today ? current : today);
    };
    syncMoroccoDate();
    const timer = window.setInterval(syncMoroccoDate, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const [dailyMatches, setDailyMatches] = useState<DailyMatchesResponse | null>(null);
  const [dailyLoading, setDailyLoading] = useState<boolean>(true);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [independentMarketFeed, setIndependentMarketFeed] = useState<{ forecasts: unknown[]; excludedEventIds: string[]; scheduleRevisionLedgerAvailable: boolean | null }>({ forecasts: [], excludedEventIds: [], scheduleRevisionLedgerAvailable: null });
  const [independentMarketFeedError, setIndependentMarketFeedError] = useState<string | null>(null);
  const [independentMarketFeedLoading, setIndependentMarketFeedLoading] = useState(false);\n  const [threeMarketPredictions, setThreeMarketPredictions] = useState<ThreeMarketPrediction[]>([]);\n  const [threeMarketLoading, setThreeMarketLoading] = useState(false);\n  const [threeMarketError, setThreeMarketError] = useState<string | null>(null);

  const [selectedMatch, setSelectedMatch] = useState<SelectedMatchContext | null>(null);
  const [prediction, setPrediction] = useState<PredictionResponse | null>(null);
  const [predictLoading, setPredictLoading] = useState<boolean>(false);
  const [predictError, setPredictError] = useState<string | null>(null);
  const [refreshConfirmation, setRefreshConfirmation] = useState<string | null>(null);
  const [savedPreKickoffRecord, setSavedPreKickoffRecord] = useState<BacktestPredictionRecord | null>(null);
  const [savedPreKickoffLoading, setSavedPreKickoffLoading] = useState(false);
  const [historicalBacktestRecord, setHistoricalBacktestRecord] = useState<BacktestPredictionRecord | null>(null);
  const [historicalBacktestLoading, setHistoricalBacktestLoading] = useState(false);
  const [historicalBacktestError, setHistoricalBacktestError] = useState<string | null>(null);

  const [favoriteMatches, setFavoriteMatches] = useState<DailyMatchItem[]>(() =>
    loadFavoriteMatches()
  );
  const [favoriteLeagues, setFavoriteLeagues] = useState<FavoriteLeagueItem[]>(() =>
    loadFavoriteLeagues()
  );

  const favoriteMatchIds = useMemo(
    () => new Set(favoriteMatches.map((m) => m.eventId)),
    [favoriteMatches]
  );
  const favoriteLeagueSlugs = useMemo(
    () => new Set(favoriteLeagues.map((l) => l.slug)),
    [favoriteLeagues]
  );

  const backtestLeagues = useMemo<LeagueInfo[]>(() => {
    const map = new Map<string, LeagueInfo>();
    for (const l of SUPPORTED_LEAGUES) {
      map.set(l.slug, l);
    }
    for (const c of dailyMatches?.competitions ?? []) {
      if (!map.has(c.slug)) {
        map.set(c.slug, {
          slug: c.slug,
          nameAr: c.nameAr,
          nameEn: c.nameEn,
          countryAr: c.countryAr,
          category: c.category,
          categoryLabelAr: c.categoryLabelAr,
        });
      }
    }
    return Array.from(map.values());
  }, [dailyMatches]);

  const loadDailyMatches = useCallback(async (dateStr: string, signal?: AbortSignal, forceRefresh = false) => {
    setDailyLoading(true);
    setDailyError(null);
    try {
      const data = await safeFetchJson<DailyMatchesResponse>(
        `/api/matches?date=${encodeURIComponent(dateStr)}&refresh=${forceRefresh ? '1' : '0'}`,
        { signal },
        `تعذر تحميل مباريات يوم ${dateStr}`
      );
      if (!signal?.aborted) {
        setDailyMatches(data);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      // Keep the last known-good fixtures for this same date during a transient
      // provider outage; never show another date's fixtures as if they were current.
      setDailyMatches((current) => current?.date === dateStr ? current : null);
      setDailyError(
        err instanceof Error ? err.message : 'حدث خطأ في الشبكة أثناء جلب المباريات'
      );
    } finally {
      if (!signal?.aborted) {
        setDailyLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    // The prepared homepage fetches its own filtered daily report.
    // Load the broad fixture list only when a page that needs it is opened.
    if (activeTab !== 'leagues' && activeTab !== 'intelligence') return;
    const controller = new AbortController();
    void loadDailyMatches(selectedDate, controller.signal);
    return () => controller.abort();
  }, [activeTab, selectedDate, loadDailyMatches]);

  useEffect(() => {
    if (activeTab !== 'intelligence') return;
    const controller = new AbortController();
    setIndependentMarketFeedLoading(true);
    setIndependentMarketFeedError(null);
    void safeFetchJson<{ forecasts: unknown[]; excludedEventIds: string[]; scheduleRevisionLedgerAvailable?: boolean }>(
      '/api/market-intelligence/prospective',
      { signal: controller.signal },
      'تعذر تحميل سجل التوقعات المستقل'
    ).then((data) => {
      if (!controller.signal.aborted) {
        setIndependentMarketFeed({
          forecasts: Array.isArray(data.forecasts) ? data.forecasts : [],
          excludedEventIds: Array.isArray(data.excludedEventIds) ? data.excludedEventIds.filter((id): id is string => typeof id === 'string') : [],
          scheduleRevisionLedgerAvailable: data.scheduleRevisionLedgerAvailable === true,
        });
      }
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setIndependentMarketFeed({ forecasts: [], excludedEventIds: [], scheduleRevisionLedgerAvailable: false });
      setIndependentMarketFeedError(error instanceof Error ? error.message : 'تعذر تحميل سجل استبعادات المواعيد');
    }).finally(() => {
      if (!controller.signal.aborted) setIndependentMarketFeedLoading(false);
    });
    return () => controller.abort();
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'intelligence' || !dailyMatches || independentMarketFeed.scheduleRevisionLedgerAvailable !== true) {
      setThreeMarketPredictions([]);
      setThreeMarketError(null);
      setThreeMarketLoading(false);
      return;
    }
    const excluded = new Set(independentMarketFeed.excludedEventIds);
    const fixtures = dailyMatches.matches.filter((match) =>
      match.statusState === 'pre' && match.verifiedTeamsData && !excluded.has(match.eventId));
    if (fixtures.length === 0) {
      setThreeMarketPredictions([]);
      setThreeMarketError(null);
      setThreeMarketLoading(false);
      return;
    }
    const controller = new AbortController();
    setThreeMarketLoading(true);
    setThreeMarketError(null);
    void safeFetchJson<{ forecasts: ThreeMarketPrediction[] }>(
      '/api/market-intelligence/predict',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fixtures: fixtures.map((match) => ({
          eventId: match.eventId,
          kickoffUtc: match.date,
          competitionId: match.competitionSlug,
          homeTeamId: match.homeTeamId,
          awayTeamId: match.awayTeamId,
        })) }),
        signal: controller.signal,
      },
      'تعذر توليد توقعات الأسواق المستقلة'
    ).then((data) => {
      if (!controller.signal.aborted) setThreeMarketPredictions(Array.isArray(data.forecasts) ? data.forecasts : []);
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setThreeMarketPredictions([]);
      setThreeMarketError(error instanceof Error ? error.message : 'تعذر جلب سجل النتائج السابق');
    }).finally(() => {
      if (!controller.signal.aborted) setThreeMarketLoading(false);
    });
    return () => controller.abort();
  }, [activeTab, dailyMatches, independentMarketFeed.scheduleRevisionLedgerAvailable, independentMarketFeed.excludedEventIds]);

  const runPredictionForMatch = useCallback(
    async (ctx: SelectedMatchContext, forceRefresh = false) => {
      if (!ctx.homeTeamId || !ctx.awayTeamId || ctx.homeTeamId === ctx.awayTeamId) return;
      setPredictLoading(true);
      setPredictError(null);
      setRefreshConfirmation(null);

      try {
        if (ctx.statusState === 'post' || ctx.statusState === 'in') {
          setHistoricalBacktestLoading(true);
          setHistoricalBacktestError(null);
          setHistoricalBacktestRecord(null);
          const historical = await safeFetchJson<{
            record: BacktestPredictionRecord;
            prediction: PredictionResponse;
          }>(
            '/api/backtest/fixture',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                league: ctx.leagueSlug,
                eventId: ctx.eventId,
                homeId: ctx.homeTeamId,
                awayId: ctx.awayTeamId,
              }),
            },
            'تعذر إنشاء توقع ما قبل المباراة من البيانات التاريخية'
          );
          setHistoricalBacktestRecord(historical.record);
          setPrediction(historical.prediction);
          return;
        }
        const params = new URLSearchParams({
          league: ctx.leagueSlug,
          homeId: ctx.homeTeamId,
          awayId: ctx.awayTeamId,
        });
        if (ctx.eventId && /^\d+$/.test(ctx.eventId)) {
          params.set('eventId', ctx.eventId);
        }
        if (ctx.date) {
          params.set('matchDate', ctx.date);
        }
        // Normal opens reuse the saved analysis for this Morocco day. Explicit refresh actions bypass it.
        if (forceRefresh) params.set('refresh', 'true');

        let cacheStatus = '';
        const data = await safeFetchJson<PredictionResponse>(
          `/api/predict?${params.toString()}`,
          undefined,
          'تعذر إتمام تحليل المباراة',
          (response) => {
            cacheStatus = response.headers.get('X-Match-Analysis-Cache') ?? '';
          }
        );
        setPrediction(data);
        saveLocalPrediction(ctx, data);
        if (forceRefresh) {
          const refreshedAt = new Date().toLocaleString('ar-MA');
          setRefreshConfirmation(
            cacheStatus === 'refreshed'
              ? `أكد الخادم إعادة الحساب بنجاح. وقت التحديث: ${refreshedAt}`
              : `وصلت استجابة التحليل، لكن الخادم لم يؤكد تجاوز النتيجة المحفوظة. وقت الاستجابة: ${refreshedAt}`
          );
        }
      } catch (err) {
        if (ctx.statusState === 'post' || ctx.statusState === 'in') {
          setHistoricalBacktestError(err instanceof Error ? err.message : 'تعذر إنشاء التوقع التاريخي');
        } else {
          setPredictError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم لإجراء التحليل');
        }
      } finally {
        setHistoricalBacktestLoading(false);
        setPredictLoading(false);
      }
    },
    []
  );

  const openMatchContext = useCallback(
    (ctx: SelectedMatchContext, preparedPrediction?: PredictionResponse) => {
      setSelectedMatch(ctx);
      setSavedPreKickoffRecord(null);
      setSavedPreKickoffLoading((ctx.statusState === 'post' || ctx.statusState === 'in') && Boolean(ctx.eventId));
      setHistoricalBacktestRecord(null);
      setHistoricalBacktestError(null);
      setHistoricalBacktestLoading(false);
      if ((ctx.statusState === 'post' || ctx.statusState === 'in') && ctx.eventId && /^\d+$/.test(ctx.eventId)) {
        void safeFetchJson<{ record: BacktestPredictionRecord | null }>(
          '/api/backtest/fixture?league=' + encodeURIComponent(ctx.leagueSlug) + '&eventId=' + encodeURIComponent(ctx.eventId),
          undefined,
          'تعذر تحميل التوقع الأصلي المحفوظ'
        ).then((saved) => setSavedPreKickoffRecord(saved.record)).catch(() => setSavedPreKickoffRecord(null)).finally(() => setSavedPreKickoffLoading(false));
      }
      // A prepared daily prediction is already the canonical saved analysis for today.
      // Reopening it must not trigger another provider request or analysis run.
      const restoredPrediction = ctx.statusState === 'post' || ctx.statusState === 'in'
        ? null
        : preparedPrediction ?? loadLocalPrediction(ctx);
      setPrediction(restoredPrediction);
      if (preparedPrediction) saveLocalPrediction(ctx, preparedPrediction);
      setPredictError(null);
      // Selecting a fixture only opens its details. AI analysis starts only
      // after the user explicitly presses "بدء تحليل الرهان".
      setPredictLoading(false);
      setSubView('match-analysis');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const handleSelectDailyMatch = useCallback(
    (match: DailyMatchItem, preparedPrediction?: PredictionResponse) => {
      const compMeta = dailyMatches?.competitions.find((c) => c.slug === match.competitionSlug);
      const fallbackMeta = buildCompetitionMeta(match.competitionSlug, match.competitionNameEn);
      openMatchContext({
        eventId: match.eventId,
        leagueSlug: match.competitionSlug,
        leagueNameAr: match.competitionNameAr,
        leagueNameEn: match.competitionNameEn,
        countryAr: compMeta?.countryAr ?? fallbackMeta.countryAr,
        date: match.date,
        homeTeamId: match.homeTeamId,
        homeTeamNameAr: match.homeTeamNameAr,
        homeTeamNameEn: match.homeTeamNameEn,
        homeLogo: match.homeLogo,
        awayTeamId: match.awayTeamId,
        awayTeamNameAr: match.awayTeamNameAr,
        awayTeamNameEn: match.awayTeamNameEn,
        awayLogo: match.awayLogo,
        statusState: match.statusState,
        statusText: match.statusText,
        rawDailyMatch: match,
      }, preparedPrediction);
    },
    [dailyMatches, openMatchContext]
  );



  const runFixtureHistoricalBacktest = useCallback(async () => {
    if (!selectedMatch || (selectedMatch.statusState !== 'post' && selectedMatch.statusState !== 'in') || !selectedMatch.eventId || !/^\d+$/.test(selectedMatch.eventId)) return;
    setHistoricalBacktestLoading(true);
    setHistoricalBacktestError(null);
    setHistoricalBacktestRecord(null);
    try {
      const data = await safeFetchJson<{ record: BacktestPredictionRecord }>(
        '/api/backtest/fixture',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            league: selectedMatch.leagueSlug,
            eventId: selectedMatch.eventId,
            homeId: selectedMatch.homeTeamId,
            awayId: selectedMatch.awayTeamId,
          }),
        },
        'تعذر إنشاء توقع ما قبل المباراة من البيانات التاريخية'
      );
      setHistoricalBacktestRecord(data.record);
    } catch (err) {
      setHistoricalBacktestError(err instanceof Error ? err.message : 'تعذر إنشاء التوقع التاريخي');
    } finally {
      setHistoricalBacktestLoading(false);
    }
  }, [selectedMatch]);

  const handleSwapMatchTeams = useCallback(() => {
    if (!selectedMatch) return;
    const swapped: SelectedMatchContext = {
      ...selectedMatch,
      homeTeamId: selectedMatch.awayTeamId,
      homeTeamNameAr: selectedMatch.awayTeamNameAr,
      homeTeamNameEn: selectedMatch.awayTeamNameEn,
      homeLogo: selectedMatch.awayLogo,
      awayTeamId: selectedMatch.homeTeamId,
      awayTeamNameAr: selectedMatch.homeTeamNameAr,
      awayTeamNameEn: selectedMatch.homeTeamNameEn,
      awayLogo: selectedMatch.homeLogo,
      rawDailyMatch: undefined,
    };
    setSelectedMatch(swapped);
    setPrediction(null);
    setSavedPreKickoffRecord(null);
    setHistoricalBacktestRecord(null);
    setHistoricalBacktestError(null);
    setPredictError(null);
    setPredictLoading(false);
    setRefreshConfirmation(null);
  }, [selectedMatch]);

  const handleToggleFavoriteMatch = useCallback((match: DailyMatchItem) => {
    setFavoriteMatches((prev) => {
      const exists = prev.some((m) => m.eventId === match.eventId);
      const next = exists
        ? prev.filter((m) => m.eventId !== match.eventId)
        : [...prev, match];
      saveFavoriteMatches(next);
      return next;
    });
  }, []);

  const handleToggleFavoriteLeague = useCallback((league: FavoriteLeagueItem) => {
    setFavoriteLeagues((prev) => {
      const exists = prev.some((l) => l.slug === league.slug);
      const next = exists
        ? prev.filter((l) => l.slug !== league.slug)
        : [...prev, league];
      saveFavoriteLeagues(next);
      return next;
    });
  }, []);

  const handleUpdatePreferences = useCallback((next: UserPreferences) => {
    setPreferences(next);
    saveUserPreferences(next);
  }, []);

  const handleSelectTab = useCallback((tab: BottomNavTab) => {
    setActiveTab(tab);
    setSubView('none');
    if (tab !== 'leagues') {
      setActiveLeagueSlug(null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenFavoriteLeague = useCallback((slug: string) => {
    setActiveTab('leagues');
    setActiveLeagueSlug(slug);
    setSubView('none');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const totalFavoritesCount = favoriteMatches.length + favoriteLeagues.length;

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#090D16] text-slate-100">
      <Header
        activeTab={activeTab}
        isSubView={subView !== 'none'}
        onSelectTab={handleSelectTab}
        onOpenDailyTop4={() => {
          setSubView('daily-top4');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-7 pb-24 space-y-5">
        {subView === 'daily-top4' ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setSubView('none')}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowRight className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <span>العودة</span>
            </button>
            <DailyTop4Page
              initialDate={selectedDate}
              onOpenMatchAnalysis={handleSelectDailyMatch}
            />
          </div>
        ) : subView === 'backtest' ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setSubView('none')}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowRight className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <span>العودة</span>
            </button>
            <BacktestTrackerPage leagues={backtestLeagues} defaultLeague="eng.1" />
          </div>
        ) : subView === 'betting-markets' && prediction ? (
          <BettingMarketsPage data={prediction} onBack={() => setSubView('match-analysis')} />
        ) : subView === 'deep-audit' && prediction ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setSubView('match-analysis')}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#111827] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowRight className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <span>العودة إلى تحليل الرهان المختصر</span>
            </button>
            <PredictionResults
              data={prediction}
              onOpenBacktest={() => setSubView('backtest')}
            />
          </div>
        ) : subView === 'match-analysis' && selectedMatch ? (
          <div className="space-y-5">
            {/* PAGE 3: MATCH SELECTION (Only the two selected teams & match info) */}
            <MatchSelectionPage
              match={selectedMatch}
              loading={predictLoading}
              error={predictError}
              hasPrediction={Boolean(prediction)}
              isFinished={selectedMatch.statusState === 'post' || selectedMatch.statusState === 'in'}
              backtestLoading={historicalBacktestLoading}
              onRunBacktest={() => void runFixtureHistoricalBacktest()}
              refreshConfirmation={refreshConfirmation}
              isFavorite={favoriteMatchIds.has(selectedMatch.eventId)}
              onToggleFavorite={() => {
                if (selectedMatch.rawDailyMatch) {
                  handleToggleFavoriteMatch(selectedMatch.rawDailyMatch);
                }
              }}
              onBack={() => setSubView('none')}
              onSwapTeams={handleSwapMatchTeams}
              onRunAnalysis={() => void runPredictionForMatch(selectedMatch, false)}
              onRefreshAnalysis={() => void runPredictionForMatch(selectedMatch, true)}
              showEnglishNames={preferences.showEnglishNames}
            />

            {(selectedMatch.statusState === 'post' || selectedMatch.statusState === 'in') && prediction && (
              <div
                role="status"
                className="rounded-xl border border-sky-700/50 bg-sky-950/25 px-4 py-3 text-sm text-sky-100"
              >
                <p className="font-semibold">تحليل تاريخي، ماشي توقع حي</p>
                <p className="mt-1 text-xs text-sky-200/85">
                  بُنيت احتمالات Poisson باستعمال البيانات المكتملة قبل انطلاق المباراة فقط. النتيجة الحالية أو النهائية مستعملة للمقارنة فقط، وما دخلاتش فالحساب.
                </p>
              </div>
            )}

            {(selectedMatch.statusState === 'post' || selectedMatch.statusState === 'in') && (
              <MatchBacktestPanel
                savedRecord={savedPreKickoffRecord}
                savedRecordLoading={savedPreKickoffLoading}
                historicalRecord={historicalBacktestRecord}
                error={historicalBacktestError}
              />
            )}

            {/* PAGE 4: BETTING ANALYSIS & FINAL PREDICTION DISPLAY */}
            {prediction && !predictLoading && (
              <>
                <BettingAnalysisPage
                  data={prediction}
                  showDeepAuditLink={preferences.showDeepAuditLink}
                  historicalMode={selectedMatch.statusState !== 'pre'}
                  onOpenBettingMarkets={() => {
                    setSubView('betting-markets');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onOpenDeepAudit={() => {
                    setSubView('deep-audit');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                />
                {(selectedMatch.statusState === 'post' || selectedMatch.statusState === 'in') && (
                  <PredictionResults
                    data={prediction}
                    onOpenBacktest={() => setSubView('backtest')}
                  />
                )}
                {selectedMatch.statusState === 'pre' && (
                  <LiveMatchRadar match={selectedMatch} prediction={prediction} />
                )}
              </>
            )}
          </div>
        ) : activeTab === 'intelligence' ? (
          <MarketIntelligencePage
            fixtures={dailyMatches?.matches ?? []}
            livePredictions={threeMarketPredictions}
            excludedEventIds={independentMarketFeed.excludedEventIds}
            scheduleRevisionLedgerAvailable={independentMarketFeed.scheduleRevisionLedgerAvailable}
            loading={dailyLoading || independentMarketFeedLoading || threeMarketLoading}
            loadError={dailyError || independentMarketFeedError || threeMarketError}
          />
        ) : activeTab === 'betting-slip' ? (
          /* NEW PAGE: BETTING SLIP GENERATOR ("ورقة الرهانات") */
          <BettingSlipPage
            initialDate={selectedDate}
            onOpenMatchAnalysis={handleSelectDailyMatch}
            showEnglishNames={preferences.showEnglishNames}
          />
        ) : activeTab === 'over25' ? (
          <Over25TopFivePage
            initialDate={selectedDate}
            onOpenMatchAnalysis={handleSelectDailyMatch}
          />
        ) : activeTab === 'leagues' ? (
          /* PAGE 2: LEAGUES */
          <LeaguesPage
            dailyMatches={dailyMatches}
            dailyLoading={dailyLoading}
            dailyError={dailyError}
            onRetryDaily={() => void loadDailyMatches(selectedDate, undefined, true)}
            activeLeagueSlug={activeLeagueSlug}
            onSelectLeagueSlug={setActiveLeagueSlug}
            onSelectMatch={handleSelectDailyMatch}
            favoriteLeagueSlugs={favoriteLeagueSlugs}
            onToggleFavoriteLeague={handleToggleFavoriteLeague}
            favoriteMatchIds={favoriteMatchIds}
            onToggleFavoriteMatch={handleToggleFavoriteMatch}
            showEnglishNames={preferences.showEnglishNames}
          />
        ) : activeTab === 'favorites' ? (
          /* FAVORITES TAB */
          <FavoritesPage
            favoriteMatches={favoriteMatches}
            favoriteLeagues={favoriteLeagues}
            onSelectMatch={handleSelectDailyMatch}
            onRemoveMatch={(eventId) => {
              setFavoriteMatches((prev) => {
                const next = prev.filter((m) => m.eventId !== eventId);
                saveFavoriteMatches(next);
                return next;
              });
            }}
            onSelectLeague={handleOpenFavoriteLeague}
            onRemoveLeague={(slug) => {
              setFavoriteLeagues((prev) => {
                const next = prev.filter((l) => l.slug !== slug);
                saveFavoriteLeagues(next);
                return next;
              });
            }}
            onGoHome={() => handleSelectTab('home')}
            onGoLeagues={() => handleSelectTab('leagues')}
            showEnglishNames={preferences.showEnglishNames}
          />
        ) : activeTab === 'settings' ? (
          /* SETTINGS TAB */
          <SettingsPage
            preferences={preferences}
            onUpdatePreferences={handleUpdatePreferences}
            favoritesCount={totalFavoritesCount}
            onClearFavorites={() => {
              setFavoriteMatches([]);
              setFavoriteLeagues([]);
              saveFavoriteMatches([]);
              saveFavoriteLeagues([]);
            }}
            onOpenDailyTop4={() => {
              setSubView('daily-top4');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenBacktest={() => {
              setSubView('backtest');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        ) : (
          /* HOME: DAILY PREPARED MATCHES */
          <DailyTop4Page
            initialDate={selectedDate}
            onOpenMatchAnalysis={handleSelectDailyMatch}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        favoritesCount={totalFavoritesCount}
        onSelectTab={handleSelectTab}
      />
    </div>
  );
}
