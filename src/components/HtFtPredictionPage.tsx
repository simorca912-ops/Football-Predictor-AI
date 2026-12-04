import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Timer,
} from 'lucide-react';
import { formatKickoffTimeAr, getIsoDateOffset } from '../shared/favoritesAndPrefs.ts';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import type {
  DailyMatchesResponse,
  DailyMatchItem,
  HtFtCode,
  HtFtPredictionResponse,
  HtFtTeamSnapshot,
} from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface HtFtPredictionPageProps {
  initialDate: string;
  initialDailyMatches: DailyMatchesResponse | null;
  showEnglishNames: boolean;
}

function TeamHalfStatsCard({
  snapshot,
  sideLabel,
  showEnglishNames,
}: {
  snapshot: HtFtTeamSnapshot;
  sideLabel: string;
  showEnglishNames: boolean;
}) {
  const hs = snapshot.halfTimeStats;
  const recentWithHalf = snapshot.recentHalfRecords.slice(-6).reverse();

  return (
    <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3.5">
      <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <TeamLogo logo={snapshot.team.logo} name={snapshot.team.nameAr} size="sm" />
          <div className="min-w-0">
            <p className="text-[11px] text-slate-400">{sideLabel}</p>
            <p className="text-sm font-bold text-slate-100 truncate">{snapshot.team.nameAr}</p>
            {showEnglishNames && snapshot.team.nameAr !== snapshot.team.nameEn && (
              <p className="text-[11px] text-slate-500 truncate">{snapshot.team.nameEn}</p>
            )}
          </div>
        </div>

        <div className="text-left shrink-0">
          <p className="text-[11px] text-slate-400">تغطية بيانات الأشواط</p>
          <p
            className={`text-xs font-bold font-num ${
              (hs?.matchesWithHalfData ?? 0) >= 3 ? 'text-emerald-400' : 'text-amber-300'
            }`}
          >
            {hs ? `${hs.matchesWithHalfData} / ${hs.totalMatchesChecked} مباريات` : '0 مباريات'}
          </p>
        </div>
      </div>

      {hs && hs.available ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-2.5">
            <p className="text-[11px] text-slate-400">معدل تسجيل الشوط 1</p>
            <p className="text-sm font-bold font-num text-emerald-400 mt-0.5">
              {hs.avg1HGoalsFor !== null ? hs.avg1HGoalsFor.toFixed(2) : 'غير متاح'}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-2.5">
            <p className="text-[11px] text-slate-400">معدل استقبال الشوط 1</p>
            <p className="text-sm font-bold font-num text-slate-100 mt-0.5">
              {hs.avg1HGoalsAgainst !== null ? hs.avg1HGoalsAgainst.toFixed(2) : 'غير متاح'}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-2.5">
            <p className="text-[11px] text-slate-400">معدل تسجيل الشوط 2</p>
            <p className="text-sm font-bold font-num text-emerald-400 mt-0.5">
              {hs.avg2HGoalsFor !== null ? hs.avg2HGoalsFor.toFixed(2) : 'غير متاح'}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-2.5">
            <p className="text-[11px] text-slate-400">معدل استقبال الشوط 2</p>
            <p className="text-sm font-bold font-num text-slate-100 mt-0.5">
              {hs.avg2HGoalsAgainst !== null ? hs.avg2HGoalsAgainst.toFixed(2) : 'غير متاح'}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-2.5">
            <p className="text-[11px] text-slate-400">تقدم في الشوط 1</p>
            <p className="text-sm font-bold font-num text-slate-100 mt-0.5">
              {hs.firstHalfWonCount} / {hs.matchesWithHalfData}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-2.5">
            <p className="text-[11px] text-slate-400">حصة أهداف الشوط 1</p>
            <p className="text-sm font-bold font-num text-slate-100 mt-0.5">
              {hs.firstHalfScoringShare !== null
                ? `${Math.round(hs.firstHalfScoringShare * 100)}%`
                : 'غير متاح'}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-amber-300 bg-amber-950/20 border border-amber-800/50 rounded-lg p-2.5">
          {hs?.note || 'لم تتوفر إحصاءات مفصلة للأهداف حسب الشوط في سجل آخر المباريات.'}
        </p>
      )}

      {recentWithHalf.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-400">سجل الشوطين في آخر المباريات</p>
          <div className="divide-y divide-slate-800/70 border border-slate-800/80 rounded-lg overflow-hidden">
            {recentWithHalf.map((r, idx) => {
              const hasSplit =
                r.firstHalfGoalsFor !== null &&
                r.firstHalfGoalsAgainst !== null &&
                r.secondHalfGoalsFor !== null &&
                r.secondHalfGoalsAgainst !== null;
              return (
                <div
                  key={`${r.date}-${idx}`}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-[#111827]/70"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 font-num shrink-0">
                      {r.date.slice(5, 10)}
                    </span>
                    <span className="text-slate-300 truncate">
                      {r.isHome ? 'ضد' : 'عند'} {r.opponentNameAr}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-num">
                    <span className="text-[11px] text-slate-400">
                      ش1:{' '}
                      <strong className="text-slate-200">
                        {hasSplit ? `${r.firstHalfGoalsFor}-${r.firstHalfGoalsAgainst}` : '—'}
                      </strong>
                    </span>
                    <span className="text-[11px] text-slate-400">
                      ش2:{' '}
                      <strong className="text-slate-200">
                        {hasSplit ? `${r.secondHalfGoalsFor}-${r.secondHalfGoalsAgainst}` : '—'}
                      </strong>
                    </span>
                    <span className="text-xs font-bold text-emerald-400">
                      {r.goalsFor}-{r.goalsAgainst}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function HtFtPredictionPage({
  initialDate,
  initialDailyMatches,
  showEnglishNames,
}: HtFtPredictionPageProps) {
  const todayIso = useMemo(() => getIsoDateOffset(0), []);
  const tomorrowIso = useMemo(() => getIsoDateOffset(1), []);

  const [selectedDate, setSelectedDate] = useState<string>(initialDate || todayIso);
  const [matchesData, setMatchesData] = useState<DailyMatchesResponse | null>(
    initialDailyMatches && initialDailyMatches.date === (initialDate || todayIso)
      ? initialDailyMatches
      : null
  );
  const [matchesLoading, setMatchesLoading] = useState<boolean>(false);
  const [matchesError, setMatchesError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [topFiveEventIds, setTopFiveEventIds] = useState<string[] | null>(null);
  const [rankingProgress, setRankingProgress] = useState<{ progress: number; total: number } | null>(null);
  const [rankingError, setRankingError] = useState<string | null>(null);

  const [chosenMatch, setChosenMatch] = useState<DailyMatchItem | null>(null);
  const [result, setResult] = useState<HtFtPredictionResponse | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const loadMatchesForDate = useCallback(async (dateStr: string, signal?: AbortSignal) => {
    setMatchesLoading(true);
    setMatchesError(null);
    try {
      const parsed = await safeFetchJson<DailyMatchesResponse>(
        `/api/matches?date=${encodeURIComponent(dateStr)}`,
        { signal },
        `تعذر جلب المباريات المتوفرة ليوم ${dateStr}`
      );
      if (!signal?.aborted) {
        setMatchesData(parsed);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setMatchesData(null);
      setMatchesError(
        err instanceof Error ? err.message : 'تعذر الاتصال بالخادم لجلب المباريات'
      );
    } finally {
      if (!signal?.aborted) {
        setMatchesLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (initialDailyMatches && initialDailyMatches.date === selectedDate) {
      setMatchesData(initialDailyMatches);
      setMatchesError(null);
      return;
    }
    const controller = new AbortController();
    void loadMatchesForDate(selectedDate, controller.signal);
    return () => controller.abort();
  }, [selectedDate, initialDailyMatches, loadMatchesForDate]);

  useEffect(() => {
    setTopFiveEventIds(null);
    setRankingProgress(null);
    setRankingError(null);
  }, [selectedDate]);

  useEffect(() => {
    if (!matchesData || matchesData.date !== selectedDate) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const checkTopFive = async () => {
      try {
        const response = await safeFetchJson<{
          status: 'running' | 'ready';
          progress?: number;
          total?: number;
          rankedMatches?: Array<{ eventId: string; topCode: string; probabilityPct: number }>;
        }>(
          `/api/htft-top-five?date=${encodeURIComponent(selectedDate)}`,
          undefined,
          'تعذر ترتيب أفضل مباريات الشوط الأول والنتيجة النهائية'
        );
        if (cancelled) return;
        if (response.status === 'ready') {
          setTopFiveEventIds((response.rankedMatches ?? []).map((item) => item.eventId));
          setRankingProgress(null);
          setRankingError(null);
          return;
        }
        setRankingProgress({
          progress: response.progress ?? 0,
          total: response.total ?? 0,
        });
        timer = setTimeout(() => void checkTopFive(), 2500);
      } catch (error) {
        if (cancelled) return;
        setRankingError(error instanceof Error ? error.message : 'تعذر ترتيب المباريات');
        setRankingProgress(null);
      }
    };

    void checkTopFive();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [matchesData, selectedDate]);

  const filteredMatches = useMemo(() => {
    const all = matchesData?.matches ?? [];
    if (!topFiveEventIds) return [];
    const rank = new Map(topFiveEventIds.map((eventId, index) => [eventId, index]));
    const q = searchQuery.trim().toLowerCase();
    const list = all.filter((m) => {
      if (!rank.has(m.eventId)) return false;
      if (!q) return true;
      const text = `${m.homeTeamNameAr} ${m.homeTeamNameEn} ${m.awayTeamNameAr} ${m.awayTeamNameEn} ${m.competitionNameAr} ${m.competitionNameEn}`.toLowerCase();
      return text.includes(q);
    });
    return [...list].sort((a, b) => (rank.get(a.eventId) ?? 99) - (rank.get(b.eventId) ?? 99));
  }, [matchesData, searchQuery, topFiveEventIds]);

  const runHtFtAnalysis = useCallback(async (match: DailyMatchItem) => {
    setChosenMatch(match);
    setAnalyzing(true);
    setAnalyzeError(null);
    setResult(null);

    try {
      const params = new URLSearchParams({
        league: match.competitionSlug,
        homeId: match.homeTeamId,
        awayId: match.awayTeamId,
      });
      if (match.eventId && /^\d+$/.test(match.eventId)) {
        params.set('eventId', match.eventId);
      }
      if (match.date) {
        params.set('matchDate', match.date);
      }

      const parsed = await safeFetchJson<HtFtPredictionResponse>(
        `/api/htft-predict?${params.toString()}`,
        undefined,
        'تعذر إكمال توقع الشوط الأول والنتيجة النهائية'
      );
      if (
        !parsed.htFtMatrix ||
        !Array.isArray(parsed.htFtMatrix.combinations) ||
        parsed.htFtMatrix.combinations.length !== 9
      ) {
        console.error('[HT/FT UI] Invalid HT/FT matrix in response:', parsed);
        throw new Error('استجابة الخادم لا تحتوي على مصفوفة التركيبات الـ9 كاملة.');
      }
      if (parsed.aiStatus && !parsed.aiStatus.available) {
        console.warn('[HT/FT UI] Gemini AI unavailable (displaying verified two-half Poisson matrix + AI status notice):', parsed.aiStatus);
      }
      setResult(parsed);
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'تعذر الاتصال بالخادم لإجراء توقع الشوط الأول والنهاية';
      console.error('[HT/FT UI] Analysis execution failed:', {
        matchId: match.eventId,
        league: match.competitionSlug,
        err,
      });
      setAnalyzeError(errMsg);
    } finally {
      setAnalyzing(false);
    }
  }, []);

  const topCombo = useMemo(() => {
    if (!result?.htFtMatrix?.combinations?.length) return null;
    const sorted = [...result.htFtMatrix.combinations].sort(
      (a, b) => b.probabilityPct - a.probabilityPct
    );
    return sorted[0] ?? null;
  }, [result]);

  const topProbCode: HtFtCode | null = useMemo(() => {
    if (!result) return null;
    if (result.aiAnalysis?.stage2Decision?.strongestCode) {
      return result.aiAnalysis.stage2Decision.strongestCode;
    }
    return topCombo?.code ?? null;
  }, [result, topCombo]);

  return (
    <div className="space-y-5">
      {/* Page Title & Match Picker Header */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-50 flex items-center gap-2">
              <Timer className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>توقع الشوط الأول والنتيجة النهائية</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              ميزة مستقلة تحلل أداء الفريقين في كل شوط عبر الذكاء الاصطناعي ونموذج بواسون الثنائي لحساب احتمالات التركيبات الـ9 كاملة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="اختيار تاريخ المباريات"
              className="inline-flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl"
            >
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(todayIso);
                  setChosenMatch(null);
                  setResult(null);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  selectedDate === todayIso
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(tomorrowIso);
                  setChosenMatch(null);
                  setResult(null);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  selectedDate === tomorrowIso
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                غداً
              </button>
            </div>

            <label className="relative flex items-center">
              <span className="sr-only">اختر تاريخاً مخصصاً</span>
              <Calendar
                className="w-4 h-4 text-slate-400 absolute right-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="date"
                value={selectedDate}
                aria-label="تاريخ المباريات"
                onChange={(e) => {
                  if (e.target.value) {
                    setSelectedDate(e.target.value);
                    setChosenMatch(null);
                    setResult(null);
                  }
                }}
                className="min-h-[44px] bg-[#090D16] border border-slate-700/90 focus:border-emerald-400 focus:outline-none rounded-xl pr-9 pl-3 text-xs sm:text-sm text-slate-100 font-num cursor-pointer"
              />
            </label>

            <button
              type="button"
              onClick={() => void loadMatchesForDate(selectedDate)}
              disabled={matchesLoading}
              aria-label="تحديث قائمة المباريات"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#090D16] border border-slate-700/90 hover:border-slate-600 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${matchesLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Search & Match Selector */}
        <div className="pt-3 border-t border-slate-800/80 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="اختر أو ابحث عن مباراة لتحليل الشوط الأول والنتيجة النهائية..."
                aria-label="بحث في المباريات المتوفرة"
                className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/80 focus:border-emerald-400 focus:outline-none rounded-xl pr-10 pl-3 text-sm text-slate-100 placeholder:text-slate-500"
              />
            </div>

            <div className="text-xs text-slate-400 shrink-0 font-num">
              أفضل المباريات: <span className="text-emerald-400 font-bold">{filteredMatches.length} / 5</span>
            </div>
          </div>

          {matchesError && (
            <div
              role="alert"
              className="bg-red-950/30 border border-red-800/70 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <p className="text-xs text-red-200">{matchesError}</p>
              <button
                type="button"
                onClick={() => void loadMatchesForDate(selectedDate)}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-semibold cursor-pointer"
              >
                إعادة المحاولة
              </button>
            </div>
          )}

          {matchesLoading || (topFiveEventIds === null && !rankingError) ? (
            <div className="space-y-3">
              {rankingProgress && (
                <p className="text-xs text-emerald-300 text-center">
                  جار فحص المباريات وترتيب الأقوى: {rankingProgress.total > 0 ? `${rankingProgress.progress} / ${rankingProgress.total}` : 'جاري جلب القائمة'} 
                </p>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-20 rounded-xl bg-[#090D16] border border-slate-800 animate-pulse"
                />
              ))}
              </div>
            </div>
          ) : rankingError ? (
            <p className="text-xs text-red-300 bg-red-950/20 border border-red-800/50 rounded-xl p-4 text-center">
              {rankingError}
            </p>
          ) : filteredMatches.length === 0 ? (
            <p className="text-xs sm:text-sm text-slate-400 bg-[#090D16] border border-slate-800 rounded-xl p-4 text-center">
              لا توجد مباريات متاحة مطابقة لبحثك بتاريخ {selectedDate}.
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto pr-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredMatches.map((m) => {
                const isSelected = chosenMatch?.eventId === m.eventId;
                return (
                  <button
                    key={`${m.competitionSlug}-${m.eventId}-${m.homeTeamId}-${m.awayTeamId}`}
                    type="button"
                    disabled={analyzing}
                    onClick={() => void runHtFtAnalysis(m)}
                    className={`text-right rounded-xl p-3 border transition-colors cursor-pointer flex flex-col gap-2 ${
                      isSelected
                        ? 'bg-emerald-950/30 border-emerald-400'
                        : 'bg-[#090D16] border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-emerald-400 font-semibold truncate">
                        {m.competitionNameAr}
                      </span>
                      <span className="text-slate-400 font-num shrink-0">
                        {m.statusState === 'pre' ? formatKickoffTimeAr(m.date) : m.statusText}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-100">
                      <span className="truncate">{m.homeTeamNameAr}</span>
                      <span className="text-slate-500 font-normal shrink-0">ضد</span>
                      <span className="truncate text-left">{m.awayTeamNameAr}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Selected Match Control & Loading/Error State */}
      {chosenMatch && (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <TeamLogo logo={chosenMatch.homeLogo} name={chosenMatch.homeTeamNameAr} size="sm" />
            <div className="min-w-0">
              <p className="text-xs text-emerald-400 font-semibold">{chosenMatch.competitionNameAr}</p>
              <p className="text-sm sm:text-base font-bold text-slate-100 truncate">
                {chosenMatch.homeTeamNameAr} <span className="text-slate-500 font-normal">ضد</span>{' '}
                {chosenMatch.awayTeamNameAr}
              </p>
              <p className="text-[11px] text-slate-400 font-num">
                {formatKickoffTimeAr(chosenMatch.date)}
              </p>
            </div>
            <TeamLogo logo={chosenMatch.awayLogo} name={chosenMatch.awayTeamNameAr} size="sm" />
          </div>

          <button
            type="button"
            disabled={analyzing}
            onClick={() => void runHtFtAnalysis(chosenMatch)}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-colors shrink-0 cursor-pointer"
          >
            {analyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>جاري تحليل الشوط الأول والنهاية...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>إعادة تحليل الشوط الأول والنهاية</span>
              </>
            )}
          </button>
        </section>
      )}

      {analyzeError && (
        <section
          role="alert"
          className="bg-red-950/30 border border-red-800/70 rounded-2xl p-4 sm:p-5 space-y-2"
        >
          <div className="flex items-center gap-2 text-red-300 font-bold text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>تعذر إتمام تحليل الشوط الأول والنتيجة النهائية</span>
          </div>
          <p className="text-xs sm:text-sm text-red-200/85">{analyzeError}</p>
        </section>
      )}

      {analyzing && (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-emerald-400 mx-auto" aria-hidden="true" />
          <p className="text-sm font-bold text-slate-100">
            يتم الآن جمع إحصاءات الشوط الأول والثاني للفريقين وحساب احتمالات التركيبات الـ9...
          </p>
          <p className="text-xs text-slate-400">
            يراجع النموذج سجل الأهداف في كل شوط وقوة المنافسين قبل إصدار القرار النهائي.
          </p>
        </section>
      )}

      {/* Results View */}
      {result && !analyzing && (
        <div className="space-y-5">
          {result.aiStatus && result.aiStatus.available && (result.aiStatus.provider === 'groq' || result.aiStatus.provider === 'cloudflare') && (
            <section
              role="status"
              className="bg-sky-950/25 border border-sky-700/60 rounded-2xl p-4 flex items-start gap-2.5 text-xs text-sky-200"
            >
              <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold text-sky-300">
                  تم تفسير مصفوفة HT/FT عبر محرك {result.aiStatus.provider === 'cloudflare' ? 'Cloudflare Workers AI' : 'Groq الاحتياطي'} ({result.aiStatus.modelName || 'AI'})
                </p>
                {result.aiStatus.fallbackReason && (
                  <p className="text-sky-100/85 mt-0.5">{result.aiStatus.fallbackReason}</p>
                )}
              </div>
            </section>
          )}

          {/* Transparent AI Error Alert (never hidden when both Gemini and Groq fail) */}
          {result.aiStatus && !result.aiStatus.available && result.aiStatus.errorMessage && (
            <section
              role="alert"
              className="bg-red-950/25 border border-red-700/70 rounded-2xl p-4 flex items-start gap-2.5 text-xs text-red-200"
            >
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold text-red-300">
                  تنبيه محرك الذكاء الاصطناعي ({result.aiStatus.errorCode || 'ERROR'})
                </p>
                <p className="text-red-100/85 mt-0.5">{result.aiStatus.errorMessage}</p>
                <p className="text-slate-300 mt-1">
                  تحذير: تعذر التحليل عبر Gemini وGroq وCloudflare Workers AI — تم عرض مصفوفة احتمالات الشوط الأول والنتيجة النهائية باستخدام نموذج Poisson الرياضي فقط من إحصاءات الأشواط الحقيقية للفريقين.
                </p>
              </div>
            </section>
          )}

          {/* Warnings when half-time data is limited */}
          {result.warnings.filter((w) => w.severity === 'warning').length > 0 && (
            <section className="bg-amber-950/25 border border-amber-700/60 rounded-2xl p-4 space-y-2">
              {result.warnings
                .filter((w) => w.severity === 'warning')
                .map((w) => (
                  <div key={w.code} className="flex items-start gap-2.5 text-xs text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-bold text-amber-300">{w.title}</p>
                      <p className="text-amber-100/80 mt-0.5">{w.message}</p>
                    </div>
                  </div>
                ))}
            </section>
          )}

          {/* Strongest Recommendation / Mathematical Leader OR Honest Refusal Notice */}
          {result.aiAnalysis ? (
            <section
              className={`rounded-2xl p-5 sm:p-6 border space-y-4 ${
                result.aiAnalysis.stage2Decision.hasStrongRecommendation
                  ? 'bg-[#111827] border-emerald-500/60'
                  : 'bg-[#111827] border-amber-600/60'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold">
                    {result.aiAnalysis.stage2Decision.hasStrongRecommendation ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                        <span className="text-emerald-400">الترشيح الأقوى للشوط الأول والنتيجة النهائية</span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                        <span className="text-amber-300">تنبيه: بيانات غير كافية لإصدار ترشيح مضمون</span>
                      </>
                    )}
                  </div>

                  {result.aiAnalysis.stage2Decision.hasStrongRecommendation ? (
                    <div className="flex flex-wrap items-baseline gap-3">
                      <span className="text-2xl sm:text-3xl font-black font-num text-emerald-400" dir="ltr">
                        {result.aiAnalysis.stage2Decision.strongestCode}
                      </span>
                      <h2 className="text-lg sm:text-xl font-bold text-slate-50">
                        {result.aiAnalysis.stage2Decision.strongestLabelAr}
                      </h2>
                    </div>
                  ) : (
                    <h2 className="text-base sm:text-lg font-bold text-amber-200">
                      تم حجب التوصية النهائية التزاماً بموثوقية البيانات
                    </h2>
                  )}
                </div>

                {/* Separate Prob vs Data Confidence Indicators (Zero-Pill Typography) */}
                <div className="flex items-center gap-5 shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-800">
                  {result.aiAnalysis.stage2Decision.strongestProbPct !== null && (
                    <div>
                      <p className="text-[11px] text-slate-400">الاحتمال الحسابي</p>
                      <p className="text-2xl font-black font-num text-emerald-400">
                        {result.aiAnalysis.stage2Decision.strongestProbPct.toFixed(1)}%
                      </p>
                    </div>
                  )}
                  <div>
                    <p className="text-[11px] text-slate-400">ثقة البيانات (منفصلة)</p>
                    <p className="text-sm font-bold font-num text-slate-100 mt-1">
                      {result.aiAnalysis.stage1HalfAnalysis.dataConfidenceScore}/100 ·{' '}
                      <span
                        className={
                          result.aiAnalysis.stage1HalfAnalysis.dataConfidenceLabel === 'عالية'
                            ? 'text-emerald-400'
                            : result.aiAnalysis.stage1HalfAnalysis.dataConfidenceLabel === 'متوسطة'
                              ? 'text-amber-300'
                              : 'text-red-300'
                        }
                      >
                        {result.aiAnalysis.stage1HalfAnalysis.dataConfidenceLabel}
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-sm text-slate-200 leading-relaxed">
                {result.aiAnalysis.stage2Decision.hasStrongRecommendation
                  ? result.aiAnalysis.stage2Decision.shortSummaryAr
                  : result.aiAnalysis.stage2Decision.noPickReasonAr ||
                    result.aiAnalysis.stage2Decision.shortSummaryAr}
              </p>

              <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-1.5">
                <p className="text-xs font-bold text-emerald-400">تعليل الذكاء الاصطناعي للتركيبة المختارة</p>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {result.aiAnalysis.stage2Decision.reasoningAr}
                </p>
              </div>
            </section>
          ) : (
            topCombo && (
              <section className="rounded-2xl p-5 sm:p-6 border bg-[#111827] border-emerald-500/50 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>أعلى تركيبة احتمالاً وفق محرك بواسون الثنائي (1H/2H)</span>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-3">
                      <span className="text-2xl sm:text-3xl font-black font-num text-emerald-400" dir="ltr">
                        {topCombo.code}
                      </span>
                      <h2 className="text-lg sm:text-xl font-bold text-slate-50">
                        {topCombo.descriptionAr}
                      </h2>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <p className="text-[11px] text-slate-400">الاحتمال الحسابي لبواسون</p>
                    <p className="text-2xl font-black font-num text-emerald-400">
                      {topCombo.probabilityPct.toFixed(1)}%
                    </p>
                  </div>
                </div>
              </section>
            )
          )}

          {/* All 9 HT/FT Combinations Grid */}
          <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-50">
                  مصفوفة احتمالات الشوط الأول / النتيجة النهائية (التركيبات الـ9)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  الرمز الأول = نتيجة الشوط الأول · الرمز الثاني = النتيجة النهائية (1: {result.home.team.nameAr} · X: تعادل · 2: {result.away.team.nameAr})
                </p>
              </div>
              <span className="text-xs text-slate-400 font-num shrink-0">
                المجموع: 100.0%
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {result.htFtMatrix.combinations.map((combo) => {
                const isBest = combo.code === topProbCode;
                const isRecommended = Boolean(
                  result.aiAnalysis?.stage2Decision?.hasStrongRecommendation &&
                    result.aiAnalysis?.stage2Decision?.strongestCode === combo.code
                );
                return (
                  <div
                    key={combo.code}
                    className={`rounded-xl p-4 border transition-colors space-y-2.5 ${
                      isRecommended
                        ? 'bg-emerald-950/30 border-emerald-400'
                        : isBest
                          ? 'bg-[#090D16] border-emerald-500/50'
                          : 'bg-[#090D16] border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        dir="ltr"
                        className={`text-lg font-black font-num ${
                          isBest ? 'text-emerald-400' : 'text-slate-100'
                        }`}
                      >
                        {combo.code}
                      </span>
                      <span
                        className={`text-base font-extrabold font-num ${
                          isBest ? 'text-emerald-400' : 'text-slate-200'
                        }`}
                      >
                        {combo.probabilityPct.toFixed(1)}%
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-slate-200">{combo.labelAr}</p>
                    <p className="text-[11px] text-slate-400 leading-snug">{combo.descriptionAr}</p>

                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isBest ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(2, combo.probabilityPct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 1H vs 2H Expected Goals & Marginal Splits */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
              <h3 className="text-base font-bold text-slate-50">
                توزيع الأهداف المتوقعة والنتائج حسب كل شوط
              </h3>

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3">
                  <p className="text-[11px] text-slate-400">الشوط الأول (λ 1H)</p>
                  <p className="text-sm font-bold font-num text-slate-100 mt-1" dir="ltr">
                    {result.htFtMatrix.lambdaHome1H.toFixed(2)} - {result.htFtMatrix.lambdaAway1H.toFixed(2)}
                  </p>
                </div>
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3">
                  <p className="text-[11px] text-slate-400">الشوط الثاني (λ 2H)</p>
                  <p className="text-sm font-bold font-num text-slate-100 mt-1" dir="ltr">
                    {result.htFtMatrix.lambdaHome2H.toFixed(2)} - {result.htFtMatrix.lambdaAway2H.toFixed(2)}
                  </p>
                </div>
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3">
                  <p className="text-[11px] text-slate-400">الإجمالي (λ FT)</p>
                  <p className="text-sm font-bold font-num text-emerald-400 mt-1" dir="ltr">
                    {result.htFtMatrix.lambdaHomeTotal.toFixed(2)} - {result.htFtMatrix.lambdaAwayTotal.toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-2">
                  <p className="font-bold text-slate-200">احتمالات الشوط الأول (1H 1X2)</p>
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="truncate">{result.home.team.nameAr}</span>
                    <span className="font-bold font-num text-emerald-400">
                      {result.htFtMatrix.htProbs.homeWin.toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span>تعادل الشوط الأول</span>
                    <span className="font-bold font-num">{result.htFtMatrix.htProbs.draw.toFixed(1)}%</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="truncate">{result.away.team.nameAr}</span>
                    <span className="font-bold font-num">{result.htFtMatrix.htProbs.awayWin.toFixed(1)}%</span>
                  </div>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-2">
                  <p className="font-bold text-slate-200">احتمالات نهاية المباراة (FT 1X2)</p>
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="truncate">{result.home.team.nameAr}</span>
                    <span className="font-bold font-num text-emerald-400">
                      {result.htFtMatrix.ftProbs.homeWin.toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span>تعادل نهائي</span>
                    <span className="font-bold font-num">{result.htFtMatrix.ftProbs.draw.toFixed(1)}%</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="truncate">{result.away.team.nameAr}</span>
                    <span className="font-bold font-num">{result.htFtMatrix.ftProbs.awayWin.toFixed(1)}%</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3 text-xs sm:text-sm">
              <h3 className="text-base font-bold text-slate-50">
                {result.aiAnalysis
                  ? 'قراءة الذكاء الاصطناعي لسلوك الشوطين'
                  : 'حالة التحليل النصي (تم الحساب عبر Poisson فقط)'}
              </h3>
              {result.aiAnalysis ? (
                <div className="space-y-2.5 text-slate-300 leading-relaxed">
                  {result.aiAnalysis.stage1HalfAnalysis.teamStrengthEvaluationAr && (
                    <div>
                      <span className="font-bold text-emerald-400">قوة الفريقين: </span>
                      {result.aiAnalysis.stage1HalfAnalysis.teamStrengthEvaluationAr}
                    </div>
                  )}
                  <div>
                    <span className="font-bold text-emerald-400">الشوط الأول: </span>
                    {result.aiAnalysis.stage1HalfAnalysis.firstHalfTempoAnalysisAr}
                  </div>
                  <div>
                    <span className="font-bold text-emerald-400">الشوط الثاني: </span>
                    {result.aiAnalysis.stage1HalfAnalysis.secondHalfDynamicsAnalysisAr}
                  </div>
                  <div>
                    <span className="font-bold text-slate-100">{result.home.team.nameAr}: </span>
                    {result.aiAnalysis.stage1HalfAnalysis.homeHalfProfileAr}
                  </div>
                  <div>
                    <span className="font-bold text-slate-100">{result.away.team.nameAr}: </span>
                    {result.aiAnalysis.stage1HalfAnalysis.awayHalfProfileAr}
                  </div>
                  {result.aiAnalysis.stage1HalfAnalysis.combinationsAnalysisAr && (
                    <div>
                      <span className="font-bold text-emerald-400">تفسير التركيبات الـ9: </span>
                      {result.aiAnalysis.stage1HalfAnalysis.combinationsAnalysisAr}
                    </div>
                  )}
                  {result.aiAnalysis.stage1HalfAnalysis.dataGapsAr && (
                    <div className="text-xs text-slate-400 pt-1 border-t border-slate-800">
                      <span className="font-semibold text-slate-300">فجوات البيانات: </span>
                      {result.aiAnalysis.stage1HalfAnalysis.dataGapsAr}
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 text-xs text-slate-300 leading-relaxed space-y-1.5">
                  <p className="font-bold text-amber-300">التعليل النصي عبر Gemini وGroq غير متاح حالياً</p>
                  <p className="text-slate-400">
                    تم احتساب جميع قيم λ للشوط الأول والثاني ومصفوفة التركيبات الـ9 رياضياً بالاعتماد على محرك بواسون وإحصاءات الأشواط الحقيقية للفريقين دون أي نسب ثابتة أو تقدير وهمي.
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* Verified Half-Time Stats Comparison */}
          <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
            <h3 className="text-base sm:text-lg font-bold text-slate-50">
              إحصاءات الشوط الأول والثاني الفعلية للفريقين
            </h3>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <TeamHalfStatsCard
                snapshot={result.home}
                sideLabel="الفريق المضيف"
                showEnglishNames={showEnglishNames}
              />
              <TeamHalfStatsCard
                snapshot={result.away}
                sideLabel="الفريق الضيف"
                showEnglishNames={showEnglishNames}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
