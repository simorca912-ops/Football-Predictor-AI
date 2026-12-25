import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  CheckCircle2,
  Clock,
  Database,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Target,
  XCircle,
} from 'lucide-react';
import { SafeFetchError, safeFetchJson } from '../shared/safeFetchJson.ts';
import type {
  DailyMatchItem,
  DailyTop4ExcludedMatch,
  DailyTop4Report,
  DailyTop4ScoreBreakdown,
  DailyTop4SelectedMatch,
  DailyTop4TeamAbsenceSummary,
  PredictionResponse,
} from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface DailyTop4PageProps {
  initialDate: string;
  onOpenMatchAnalysis: (match: DailyMatchItem, preparedPrediction?: PredictionResponse) => void;
}

type TransparencyTab = 'runners_up' | 'excluded_inspected' | 'failed_fetch' | 'finished_live';
type HomepageMarketFilter = 'all' | 'win' | 'btts' | 'goals';
type HomepageResultMarker = { marketKey: string | null; hit: boolean | null; status: string };

function getTodayInMorocco(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Casablanca',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return year && month && day ? `${year}-${month}-${day}` : isoFallbackDate();
}

function isoFallbackDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatKickoffAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Casablanca',
      hour: '2-digit',
      minute: '2-digit',
      day: 'numeric',
      month: 'short',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
}

function formatTimestampAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Casablanca',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
}

function formatClockTimeAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-MA', {
      timeZone: 'Africa/Casablanca',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}
function formatMatchDateLabel(date: string): string {
  try {
    return new Intl.DateTimeFormat('ar-MA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date(`${date}T12:00:00.000Z`));
  } catch {
    return date;
  }
}


function qualityColorClass(score: number): string {
  if (score >= 82) return 'text-emerald-400';
  if (score >= 70) return 'text-sky-400';
  if (score >= 65) return 'text-amber-300';
  return 'text-rose-400';
}

const BREAKDOWN_LABELS: Array<{
  key: keyof DailyTop4ScoreBreakdown;
  label: string;
  max: number;
}> = [
  { key: 'statsAvailability25', label: 'جودة الإحصائيات وتوفرها', max: 25 },
  { key: 'recentFormAndOpponents15', label: 'وضوح آخر 5 مباريات والخصوم', max: 15 },
  { key: 'attackDefenseClarity15', label: 'وضوح الهجوم والدفاع', max: 15 },
  { key: 'injuriesAndLineups15', label: 'الغيابات والتشكيلات', max: 15 },
  { key: 'homeAwayClarity10', label: 'الأداء داخل وخارج الأرض', max: 10 },
  { key: 'modelStabilityAndPoisson10', label: 'استقرار نموذج Poisson', max: 10 },
  { key: 'sourceConsistency10', label: 'تحقق المصادر وعدم التناقض', max: 10 },
];

export function DailyTop4Page({ initialDate, onOpenMatchAnalysis }: DailyTop4PageProps) {
  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [report, setReport] = useState<DailyTop4Report | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorRequest, setErrorRequest] = useState<{ url: string; status: number | null } | null>(null);
  const [activeTab, setActiveTab] = useState<TransparencyTab>('runners_up');
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [marketFilter, setMarketFilter] = useState<HomepageMarketFilter>('all');
  const [predictionResults, setPredictionResults] = useState<Record<string, HomepageResultMarker>>({});
  const showingNearestDate = Boolean(report && report.date !== selectedDate);
  const displayedDateLabel = report?.date ? formatMatchDateLabel(report.date) : '';
  const resultsDate = report?.date ?? selectedDate;

  // Keep an already-open app aligned with Casablanca midnight; this only reloads saved data.
  useEffect(() => {
    const syncMoroccoDate = () => {
      const today = getTodayInMorocco();
      setSelectedDate((current) => (current === today ? current : today));
    };
    syncMoroccoDate();
    const timer = window.setInterval(syncMoroccoDate, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadReport = useCallback(async (dateStr: string, forceRefresh = false) => {
    setLoading(true);
    setErrorMsg(null);
    setErrorRequest(null);
    try {
      const data = await safeFetchJson<DailyTop4Report>(
        forceRefresh ? '/api/daily-top4/refresh' : '/api/daily/initialize',
        forceRefresh
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ date: dateStr }),
            }
          : undefined,
        forceRefresh ? 'تعذر تحديث مباريات اليوم' : 'تعذر قراءة التحليل اليومي المحفوظ'
      );
      setReport(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
      setErrorRequest({
        url: err instanceof SafeFetchError ? err.requestUrl : (forceRefresh ? '/api/daily-top4/refresh' : '/api/daily/initialize'),
        status: err instanceof SafeFetchError ? err.status : null,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReport(selectedDate);
  }, [selectedDate, loadReport]);

  useEffect(() => {
    let active = true;
    fetch(`/api/backtest/homepage-results?date=${encodeURIComponent(resultsDate)}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('تعذر تحميل نتائج التوقعات المحفوظة');
        return response.json() as Promise<{ records?: Array<{ id: string; bestBet?: { marketKey: string | null } | null; evaluation?: { bestBet?: { hit: boolean | null } | null } | null; status: string }> }>;
      })
      .then((data) => {
        if (!active) return;
        const next: Record<string, HomepageResultMarker> = {};
        for (const record of data.records ?? []) {
          next[record.id] = {
            marketKey: record.bestBet?.marketKey ?? null,
            hit: record.evaluation?.bestBet?.hit ?? null,
            status: record.status,
          };
        }
        setPredictionResults(next);
      })
      .catch(() => {
        if (active) setPredictionResults({});
      });
    return () => { active = false; };
  }, [resultsDate, report?.generatedAt]);

  const filteredMatches = report?.selectedMatches.filter((m) => {
    const marketFamily = !m.selectedMarketKey
      ? 'none'
      : m.selectedMarketKey === 'home_win' || m.selectedMarketKey === 'away_win'
        ? 'win'
        : m.selectedMarketKey.startsWith('btts_')
          ? 'btts'
          : 'goals';
    if (marketFilter !== 'all' && marketFamily !== marketFilter) return false;
    const q = searchTerm.trim().toLocaleLowerCase();
    if (!q) return true;
    return [m.homeTeamNameAr, m.awayTeamNameAr, m.homeTeamNameEn, m.awayTeamNameEn, m.competitionNameAr, m.competitionNameEn]
      .some((value) => value?.toLocaleLowerCase().includes(q));
  }) ?? [];

  const handleOpenFull = (m: DailyTop4SelectedMatch) => {
    if (!m.canOpenDetailedAnalysis) return;
    const item: DailyMatchItem = {
      eventId: m.eventId,
      date: m.date,
      competitionSlug: m.competitionSlug,
      competitionNameEn: m.competitionNameEn,
      competitionNameAr: m.competitionNameAr,
      category: m.category,
      categoryLabelAr: m.categoryLabelAr,
      homeTeamId: m.homeTeamId,
      homeTeamNameEn: m.homeTeamNameEn,
      homeTeamNameAr: m.homeTeamNameAr,
      homeLogo: m.homeLogo,
      homeScore: null,
      awayTeamId: m.awayTeamId,
      awayTeamNameEn: m.awayTeamNameEn,
      awayTeamNameAr: m.awayTeamNameAr,
      awayLogo: m.awayLogo,
      awayScore: null,
      statusState: 'pre',
      statusText: formatKickoffAr(m.date),
      verifiedTeamsData: true,
    };
    onOpenMatchAnalysis(item, m.preparedPrediction);
  };

  const getTabRows = (rep: DailyTop4Report): DailyTop4ExcludedMatch[] => {
    switch (activeTab) {
      case 'runners_up':
        return rep.closestExcludedRunnersUp;
      case 'excluded_inspected':
        return rep.allExcludedMatches.filter((m) => m.exclusionCategory === 'failed_inspection');
      case 'failed_fetch':
        return rep.failedFetchMatches;
      case 'finished_live':
        return rep.finishedOrLiveMatches;
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Page Header & Controls */}
      <section className="bg-gradient-to-br from-[#17243a] via-[#111b2d] to-[#0c1422] border border-slate-700/70 rounded-3xl p-5 sm:p-7 space-y-5 shadow-xl shadow-black/20">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
              <Target className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>FOOTBALL PREDICTOR AI · MATCH CENTER</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-50">
              {showingNearestDate ? `مباريات ${displayedDateLabel}` : 'مباريات اليوم'}
            </h1>
            {showingNearestDate && (
              <p className="text-xs font-semibold text-emerald-300">
                ما كايناش مباريات اليوم. هادي أقرب مباريات متاحة بتاريخ {displayedDateLabel}.
              </p>
            )}
            <p className="text-xs sm:text-sm text-slate-400 max-w-3xl leading-relaxed">
              حتى 15 مباراة من {showingNearestDate ? 'التاريخ المعروض' : 'مباريات اليوم'}، مرتبة حسب أعلى احتمال Poisson متاح. جودة البيانات للتوضيح فقط ولا تقصي أي مباراة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => loadReport(selectedDate, true)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{loading ? 'جارٍ تحميل القائمة...' : 'تحديث القائمة'}</span>
            </button>
            {report?.generatedAt && !loading && (
              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs text-slate-300 whitespace-nowrap" title={formatTimestampAr(report.generatedAt)}>
                <Clock className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                <span>آخر تحديث: <b className="text-emerald-300 tabular-nums">{formatClockTimeAr(report.generatedAt)}</b></span>
              </span>
            )}
          </div>
        </div>

        {/* Mutually Exclusive KPI Counter Strip */}
        {report && !loading && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80">
            <div className="bg-[#0b1525]/90 border border-slate-700/70 rounded-2xl p-4 shadow-inner">
              <p className="text-xs text-slate-400">{showingNearestDate ? `إجمالي مباريات ${displayedDateLabel}` : 'إجمالي مباريات اليوم'}</p>
              <p className="text-xl font-bold text-slate-100 tabular-nums mt-1">
                {report.totalMatchesFound}
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                قادمة: {report.upcomingMatchesCount} · منتهية: {report.finishedMatchesCount} · جارية: {report.liveMatchesCount}
                {report.unverifiedPreMatchCount > 0 ? ` · غير مكتملة: ${report.unverifiedPreMatchCount}` : ''}
              </p>
            </div>
            <div className="bg-[#0b1525]/90 border border-slate-700/70 rounded-2xl p-4 shadow-inner">
              <p className="text-xs text-slate-400">فُحصت بعمق / فشل جلبها</p>
              <p className="text-xl font-bold tabular-nums mt-1">
                <span className="text-sky-400">{report.deeplyInspectedCount}</span>
                <span className="text-slate-600 mx-1.5">/</span>
                <span className={report.failedFetchCount > 0 ? 'text-rose-400' : 'text-slate-400'}>
                  {report.failedFetchCount}
                </span>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                المجموع = {report.upcomingMatchesCount} مباراة قادمة
              </p>
            </div>
            <div className="bg-[#0b1525]/90 border border-slate-700/70 rounded-2xl p-4 shadow-inner">
              <p className="text-xs text-slate-400">المحللة + غير القابلة للتحليل</p>
              <p className="text-xl font-bold text-slate-100 tabular-nums mt-1">
                <span className="text-emerald-400">{report.qualifiedCount}</span>
                <span className="text-slate-600 mx-1.5">+</span>
                <span className="text-amber-300">{report.excludedCount}</span>
                <span className="text-slate-500 text-sm mx-1.5">= {report.deeplyInspectedCount}</span>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                خارج أفضل 15: {report.runnersUpOutOfTop4Count}
              </p>
            </div>
            <div className="bg-[#0b1525]/90 border border-slate-700/70 rounded-2xl p-4 shadow-inner">
              <p className="text-xs text-slate-400">المختارة في القائمة (0–15)</p>
              <p className="text-xl font-bold text-emerald-400 tabular-nums mt-1">
                {report.selectedCount} / 15
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                آخر تحديث: {formatTimestampAr(report.generatedAt)}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Loading State */}
      {loading && (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <Loader2 className="w-8 h-8 text-emerald-400 animate-spin mx-auto" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-100">
            جارٍ فرز مباريات تاريخ <span dir="ltr" className="tabular-nums">{selectedDate}</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 max-w-lg mx-auto">
            يتم عرض حتى 15 مباراة مرتبة حسب أعلى احتمال Poisson متاح. جودة البيانات للتوضيح فقط ولا تقصي أي مباراة. التحليل التفصيلي يبدأ عند فتح المباراة، والتوقع المحفوظ قبل البداية لا يُستبدل بعد ذلك.
          </p>
        </section>
      )}

      {/* Error State */}
      {!loading && errorMsg && (
        <section role="alert" className="bg-red-950/30 border border-red-800/70 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <h2 className="text-sm font-bold text-red-300">
              {errorMsg.includes('ما لقيناش مباريات فمصدر البيانات')
                ? 'ما لقيناش مباريات فمصدر البيانات'
                : 'تعذر جلب المباريات'}
            </h2>
            {errorRequest && (
              <div className="rounded-lg border border-red-900/60 bg-black/20 p-3 text-[11px] text-red-100 space-y-1">
                <p><strong>الطلب الذي فشل:</strong> {errorRequest.url}</p>
                <p><strong>HTTP Status:</strong> {errorRequest.status ?? 'غير متاح'}</p>
                <p className="break-all whitespace-pre-wrap"><strong>تفاصيل المصدر:</strong> {errorMsg}</p>
              </div>
            )}
          </div>
          {!errorMsg.includes('ما لقيناش مباريات فمصدر البيانات') && (
            <button
              type="button"
              onClick={() => loadReport(selectedDate, true)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              إعادة المحاولة
            </button>
          )}
        </section>
      )}

      {/* Populated / Empty Daily Prepared Matches */}
      {!loading && !errorMsg && report && (
        <>
          {report.selectedMatches.length === 0 ? (
            <section className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center space-y-3">
              <ShieldAlert className="w-9 h-9 text-amber-300 mx-auto" aria-hidden="true" />
              <h2 className="text-lg font-bold text-slate-100">
                {report.totalMatchesFound === 0 ? (showingNearestDate ? `لا توجد مباريات بتاريخ ${displayedDateLabel}` : 'لا توجد مباريات اليوم') : report.noQualifiedMessage || (showingNearestDate ? 'لا توجد مباريات بجودة تحليل كافية في التاريخ المعروض' : 'لا توجد مباريات بجودة تحليل كافية اليوم')}
              </h2>
              {report.totalMatchesFound > 0 && <p className="text-xs sm:text-sm text-slate-400 max-w-2xl mx-auto leading-relaxed">فحص النظام {report.deeplyInspectedCount} مباراة بعمق ولم تستوفِ أي مباراة جميع معايير الجودة والاتساق الرياضي. لا يتم فرض ترشيح مباريات ضعيفة لإكمال العدد إلى 15.</p>}
            </section>
          ) : (
            <div className="space-y-5">
              <section className="rounded-3xl border border-slate-700/70 bg-gradient-to-r from-[#101d31] via-[#12243a] to-[#0d1828] p-4 sm:p-5 shadow-xl shadow-black/20">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-emerald-300 text-[11px] font-bold tracking-wider"><Target className="w-4 h-4" /> DAILY MATCH CENTER</div>
                    <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1">{showingNearestDate ? `أفضل مباريات ${displayedDateLabel}` : 'أفضل مباريات اليوم'}</h2>
                    <p className="text-xs text-slate-400 mt-1">مرتبة حسب أعلى احتمال Poisson متاح. جودة البيانات تظهر كعلامة فقط.</p>
                  </div>
                  <div className="flex items-center gap-2 rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3">
                    <div className="text-right"><p className="text-[10px] text-slate-400">مباريات في القائمة</p><p className="text-2xl font-black text-emerald-300 tabular-nums">{report.selectedMatches.length}<span className="text-sm text-slate-500"> / 15</span></p></div>
                    <div className="w-10 h-10 rounded-xl bg-emerald-400/15 flex items-center justify-center"><Target className="w-5 h-5 text-emerald-300" /></div>
                  </div>
                </div>
                <div className="mt-4 relative">
                  <input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="بحث باسم الفريق أو الدوري..." className="w-full min-h-[46px] rounded-2xl border border-slate-700 bg-[#091321]/90 px-4 pr-4 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-emerald-400/70" />
                </div>
                <div className="mt-3 flex flex-wrap gap-2" aria-label="تصفية حسب السوق">
                  {([
                    { id: 'all', label: 'الكل' },
                    { id: 'win', label: 'فوز' },
                    { id: 'btts', label: 'BTTS' },
                    { id: 'goals', label: 'أهداف' },
                  ] as const).map((item) => (
                    <button key={item.id} type="button" onClick={() => setMarketFilter(item.id)}
                      className={`min-h-[36px] rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${marketFilter === item.id ? 'bg-emerald-400 text-slate-950 border-emerald-300' : 'bg-[#091321] text-slate-300 border-slate-700 hover:border-slate-500'}`}>
                      {item.label}
                    </button>
                  ))}
                </div>
              </section>
              {filteredMatches.map((m) => {
                const previousPick = report.refreshSummary?.recommendationChanges?.find((item) => item.eventId === m.eventId);
                const hasNewPick = Boolean(previousPick?.probabilityChanged);
                const resultMarker = predictionResults[`${m.competitionSlug}::${m.eventId}`];
                const resultMatchesMarket = Boolean(resultMarker && resultMarker.marketKey === m.selectedMarketKey);
                const showSmallSample = (m.homeVenueSampleSize !== null && m.homeVenueSampleSize < 8) || (m.awayVenueSampleSize !== null && m.awayVenueSampleSize < 8);
                return (
                <article
                  key={m.eventId}
                  className="bg-gradient-to-br from-[#17243a] to-[#101827] border border-slate-700/80 rounded-3xl overflow-hidden shadow-lg shadow-black/20 hover:border-emerald-400/50 transition-all"
                >
                  {/* Card Top Bar */}
                  <div className="px-4 sm:px-5 py-4 border-b border-slate-700/70 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#0b1525]/80">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400/25 to-cyan-400/10 border border-emerald-400/30 flex items-center justify-center text-emerald-300 font-bold text-base tabular-nums shrink-0">
                        #{m.rank}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <span className="font-medium text-slate-200">{m.competitionNameAr}</span>
                          <span>·</span>
                          <span>{m.categoryLabelAr}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            {formatKickoffAr(m.date)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <div className="flex items-center gap-2">
                            <TeamLogo logo={m.homeLogo} name={m.homeTeamNameAr} size="sm" />
                            <span className="text-sm sm:text-base font-bold text-slate-50">
                              {m.homeTeamNameAr}
                            </span>
                          </div>
                          <span className="text-xs text-slate-500 font-semibold">ضد</span>
                          <div className="flex items-center gap-2">
                            <TeamLogo logo={m.awayLogo} name={m.awayTeamNameAr} size="sm" />
                            <span className="text-sm sm:text-base font-bold text-slate-50">
                              {m.awayTeamNameAr}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <button
                        type="button"
                        disabled={!m.poissonAudit}
                        onClick={() => setExpandedMatchId((current) => current === m.eventId ? null : m.eventId)}
                        className="min-h-[42px] px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-slate-600/70 text-xs font-bold text-slate-100 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {expandedMatchId === m.eventId ? 'إخفاء التفاصيل' : 'تفاصيل الجودة'}
                      </button>
                      <button
                        type="button"
                        disabled={!m.canOpenDetailedAnalysis}
                        onClick={() => handleOpenFull(m)}
                        className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 border border-emerald-300 text-xs font-bold text-slate-950 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <span>{m.canOpenDetailedAnalysis ? 'فتح التحليل التفصيلي' : 'بيانات غير كافية للتحليل'}</span>
                        <ArrowUpLeft className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-4 bg-[#0b1525]/70 border-b border-slate-700/70">
                    <div className={`rounded-2xl bg-[#091321] border p-3 ${hasNewPick ? "border-violet-400/60 bg-violet-500/5" : "border-emerald-400/20"}`}><div className="flex items-center justify-between gap-2"><p className="text-[10px] text-slate-500">الاختيار الأقوى</p>{hasNewPick && <span className="text-[10px] font-bold text-violet-300 rounded-md bg-violet-400/10 px-2 py-1 whitespace-nowrap">تحديث جديد</span>}</div><p className={`text-sm font-extrabold mt-1 ${hasNewPick ? "text-violet-200" : "text-emerald-300"}`}>{m.selectedMarketLabel ?? 'لا يتوفر سوق Poisson موثوق'}</p>{hasNewPick && previousPick && <p className="text-[10px] text-slate-500 mt-1">قبل التحديث: {previousPick.previousMarketLabel} · {previousPick.previousPoissonProbPct !== null ? `${previousPick.previousPoissonProbPct.toFixed(1)}%` : 'غير متاح'}</p>}<p className={`text-[11px] mt-1 font-bold ${hasNewPick ? "text-violet-200" : "text-emerald-200"}`}>Poisson: {m.poissonProbPct !== null ? `${m.poissonProbPct}%` : 'غير متاح'}{hasNewPick ? " · النسبة الجديدة" : ""}</p>{m.alternativeMarket && <p className="text-[10px] text-slate-400 mt-1">بديل قريب: {m.alternativeMarket.marketLabel} · {m.alternativeMarket.poissonProbPct}%</p>}{resultMatchesMarket && resultMarker?.status === 'completed' && resultMarker.hit !== null && <p className={`text-[11px] font-black mt-1 ${resultMarker.hit ? 'text-emerald-300' : 'text-rose-300'}`}>{resultMarker.hit ? '✔ التوقع صحيح' : '✘ التوقع غير صحيح'}</p>}</div>
                    <div className="rounded-2xl bg-[#091321] border border-sky-400/20 p-3"><p className="text-[10px] text-slate-500">جودة التحليل والبيانات</p><p className={`text-2xl font-black mt-1 tabular-nums ${qualityColorClass(m.qualityScore)}`}>{m.qualityScore}<span className="text-xs text-slate-500"> / 100</span></p><p className="text-[10px] mt-1 text-slate-400">{m.qualityScore < 70 ? 'جودة ضعيفة' : m.qualityScore < 85 ? 'جودة متوسطة' : 'جودة جيدة'}</p>{showSmallSample && <span className="inline-flex mt-1 rounded-md bg-amber-400/10 text-amber-200 px-2 py-1 text-[10px] font-semibold">عينة صغيرة (&lt; 8 مباريات)</span>}</div>
                    <div className="rounded-2xl bg-[#091321] border border-violet-400/20 p-3"><p className="text-[10px] text-slate-500">السجل التاريخي للسوق</p><p className="text-sm font-bold text-sky-300 mt-1">{m.historicalSampleSize >= 10 && m.historicalHitRatePct !== null ? `${m.historicalHitRatePct}%` : `عينة ${m.historicalSampleSize}/10`}</p><p className="text-[10px] text-slate-500 mt-1">{m.historicalSampleSize >= 10 ? m.historicalSampleNote : 'لا نعرض نسبة قبل اكتمال العينة'}</p></div>
                  </div>
                  {expandedMatchId === m.eventId && m.poissonAudit !== null && (
                  <>
                  {/* Strictly Separated 3 Core Metrics Strip */}
                  <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-700/70 border-b border-slate-700/70">
                    {/* Metric 1: Selected Best Market + Exact Poisson Probability */}
                    <div className="p-4 sm:p-5 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400">
                        السوق المختار (Best Bet AI) واحتمال Poisson
                      </div>
                      <div className="text-base font-bold text-emerald-400">
                        {m.selectedMarketLabel ?? 'لا يتوفر سوق Poisson موثوق'}
                      </div>
                      <div className="flex flex-wrap items-baseline gap-3 text-xs">
                        <span className="text-slate-200 font-bold tabular-nums">
                          احتمال Poisson: <span className="text-emerald-300 text-sm">{m.poissonProbPct !== null ? `${m.poissonProbPct}%` : 'غير متاح'}</span>
                        </span>
                        {m.empiricalProbPct !== null && (
                          <span className="text-slate-400 tabular-nums">
                            الفعلي (آخر 5): {m.empiricalProbPct}%
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        توافق النموذج والنتائج: {m.modelFormAlignmentPct}% · ({m.selectedCategoryLabel ?? 'غير متاح'})
                      </div>
                    </div>

                    {/* Metric 2: Data & Analysis Quality Score (/100) */}
                    <div className="p-4 sm:p-5 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400">
                        درجة جودة البيانات والتحليل (مستقلة عن الاحتمال)
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className={`text-2xl font-bold tabular-nums ${qualityColorClass(m.qualityScore)}`}>
                          {m.qualityScore}
                          <span className="text-sm text-slate-500"> / 100</span>
                        </span>
                        <span className="text-xs font-semibold text-slate-200">
                          ({m.qualityTier})
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        تقيس توفر الإحصائيات ومصادر الغيابات والتشكيلة وتناسق المصادر — ولا تمثل نسبة نجاح الرهان.
                      </p>
                    </div>

                    {/* Metric 3: Historical Market Backtest Rate */}
                    <div className="p-4 sm:p-5 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400">
                        معدل النجاح التاريخي للسوق (Backtest)
                      </div>
                      {m.historicalSampleSize >= 10 && m.historicalHitRatePct !== null ? (
                        <>
                          <div className="text-xl font-bold text-sky-400 tabular-nums">
                            {m.historicalHitRatePct}%
                          </div>
                          <p className="text-[11px] text-slate-400 leading-relaxed tabular-nums">
                            {m.historicalSampleNote}
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="text-sm font-semibold text-slate-300 tabular-nums">
                            عينة غير كافية ({m.historicalSampleSize} / 10)
                          </div>
                          <p className="text-[11px] text-slate-400 leading-relaxed">
                            لا يُعرض معدل نجاح تاريخي قبل اكتمال 10 مباريات على الأقل لهذا السوق في سجل الاختبارات.
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Unified Poisson Audit Bar */}
                  <div className="px-5 py-3 bg-[#0B111D]/50 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-[11px] tabular-nums">
                    {m.poissonAudit ? (
                      <>
                        <div className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>مصفوفة بواسون الموحدة متطابقة (فحص ذاتي ناجح)</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-300">
                          <span>1X2: {m.poissonAudit.homeWinProb}% / {m.poissonAudit.drawProb}% / {m.poissonAudit.awayWinProb}%</span>
                          <span>O/U 2.5: {m.poissonAudit.over25Prob}% / {m.poissonAudit.under25Prob}%</span>
                          <span>BTTS: {m.poissonAudit.bttsYesProb}% / {m.poissonAudit.bttsNoProb}%</span>
                          <span>تسجيل 1+: {m.poissonAudit.homeScore1PlusProb}% / {m.poissonAudit.awayScore1PlusProb}%</span>
                          <span>متوقع الأهداف: {m.poissonAudit.expectedTotalGoalsMatrix} (λ={m.poissonAudit.expectedTotalGoalsLambdaSum})</span>
                        </div>
                      </>
                    ) : (
                      <span className="text-amber-200">مصفوفة Poisson غير متاحة بسبب نقص بيانات المباراة. لم تُسند أي نسب افتراضية.</span>
                    )}
                  </div>

                  {/* Body Grid: Breakdown, Rationale, Stats, Separated Team Absences, Risks */}
                  <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
                    {/* Left Column (7 cols): 7-Factor Breakdown + Reasons + Stats */}
                    <div className="lg:col-span-7 space-y-5">
                      <div className="space-y-2.5">
                        <h3 className="text-xs font-bold text-slate-300">
                          تفصيل نقاط جودة التحليل (100 نقطة)
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {BREAKDOWN_LABELS.map((item) => {
                            const val = m.scoreBreakdown[item.key];
                            const pct = Math.round((val / item.max) * 100);
                            return (
                              <div
                                key={item.key}
                                className="bg-[#0B111D] border border-slate-800/80 rounded-lg px-3 py-2 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="text-slate-300">{item.label}</span>
                                  <span className="font-bold text-slate-100 tabular-nums">
                                    {val}/{item.max}
                                  </span>
                                </div>
                                <div className="h-1.5 bg-slate-800 rounded-sm overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-400/80"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Persisted AI analysis from the background daily job */}
                      <div className="rounded-xl border border-slate-800 bg-[#0B111D] p-4 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-bold text-slate-200">خلاصة التحليل الذكي المحفوظ</h3>
                          <span className={`text-[11px] font-semibold ${m.aiPowered ? 'text-emerald-300' : 'text-amber-300'}`}>
                            {m.aiPowered
                              ? `محرك: ${m.aiProvider === 'gemini' ? 'Gemini' : m.aiProvider === 'groq' ? 'Groq' : 'cloudflare'} · ${m.aiModelName ?? ''}`
                              : 'Poisson فقط · المحركات غير متاحة'}
                          </span>
                        </div>
                        {m.aiShortExplanationAr ? (
                          <p className="text-xs text-slate-300 leading-relaxed">{m.aiShortExplanationAr}</p>
                        ) : (
                          <p className="text-xs text-slate-400 leading-relaxed">
                            لم تتوفر خلاصة من محرك الذكاء الاصطناعي لهذه المباراة؛ تم الاحتفاظ بالتحليل الإحصائي فقط.
                          </p>
                        )}
                        {m.aiDetailedReasoningAr && (
                          <p className="text-xs text-slate-400 leading-relaxed">{m.aiDetailedReasoningAr}</p>
                        )}
                        {m.aiDataConfidenceScore !== null && (
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            ثقة بيانات المحرك: {m.aiDataConfidenceScore}/100
                          </p>
                        )}
                      </div>

                      {/* Selection Reasons */}
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold text-slate-300">
                          سبب اختيار المباراة والسوق
                        </h3>
                        <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                          {m.selectionReasons.map((r, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                              <span>{r}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Supporting Key Stats */}
                      <div className="space-y-2">
                        <h3 className="text-xs font-bold text-slate-300">
                          أهم الإحصائيات الداعمة
                        </h3>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="bg-[#0B111D] border border-slate-800/80 rounded-lg p-2.5">
                            <div className="text-[11px] text-slate-400">متوسط أهداف بواسون</div>
                            <div className="font-bold text-slate-100 tabular-nums mt-0.5">
                              {m.lambdaHome !== null && m.lambdaAway !== null ? `${m.lambdaHome} — ${m.lambdaAway}` : 'غير متاح'}
                            </div>
                          </div>
                          <div className="bg-[#0B111D] border border-slate-800/80 rounded-lg p-2.5">
                            <div className="text-[11px] text-slate-400">أهداف آخر 5 (له/عليه)</div>
                            <div className="font-bold text-slate-100 tabular-nums mt-0.5">
                              {m.supportingStats.homeLast5GoalsFor}:{m.supportingStats.homeLast5GoalsAgainst} | {m.supportingStats.awayLast5GoalsFor}:{m.supportingStats.awayLast5GoalsAgainst}
                            </div>
                          </div>
                          <div className="bg-[#0B111D] border border-slate-800/80 rounded-lg p-2.5">
                            <div className="text-[11px] text-slate-400">قوة الهجوم (مضيف/ضيف)</div>
                            <div className="font-bold text-slate-100 tabular-nums mt-0.5">
                              {m.supportingStats.homeAttackStrength} / {m.supportingStats.awayAttackStrength}
                            </div>
                          </div>
                          <div className="bg-[#0B111D] border border-slate-800/80 rounded-lg p-2.5">
                            <div className="text-[11px] text-slate-400">xG (المصدر المجاني)</div>
                            <div className="font-semibold text-slate-200 tabular-nums mt-0.5">
                              {m.supportingStats.homeXG !== null && m.supportingStats.awayXG !== null
                                ? `${m.supportingStats.homeXG} / ${m.supportingStats.awayXG}`
                                : 'غير متوفر'}
                            </div>
                          </div>
                        </div>
                        <div className="text-xs text-slate-400 space-y-1 pt-1">
                          <p>
                            <strong className="text-slate-300">الدافع التنافسي:</strong> {m.supportingStats.motivationNote}
                          </p>
                          <p>
                            <strong className="text-slate-300">ضغط المباريات والراحة:</strong> {m.supportingStats.fatigueNote}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Right Column (5 cols): Independent Per-Team Absences & Lineups + Risks + Sources */}
                    <div className="lg:col-span-5 space-y-4">
                      {/* Injuries & Lineups Transparency Box */}
                      <div className="bg-[#0B111D] border border-slate-800/80 rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
                            <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                            <span>الغيابات والتشكيلات (مستقلة لكل فريق)</span>
                          </div>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {m.injuryAndLineupSummary.articlesRetrievedCount} مقال · {m.injuryAndLineupSummary.independentInjurySourcesCount} مصدر إصابات
                          </span>
                        </div>

                        <div className="space-y-1 text-xs">
                          <p className={m.injuryAndLineupSummary.hasReliableInjurySource ? 'text-emerald-300' : 'text-amber-300'}>
                            • {m.injuryAndLineupSummary.injuryNewsStatus}
                          </p>
                          <p className={m.injuryAndLineupSummary.hasOfficialLineups ? 'text-emerald-300' : 'text-amber-300'}>
                            • {m.injuryAndLineupSummary.lineupStatus}
                          </p>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 pt-1">
                          <TeamAbsenceBox label="المضيف" data={m.injuryAndLineupSummary.homeAbsences} />
                          <TeamAbsenceBox label="الضيف" data={m.injuryAndLineupSummary.awayAbsences} />
                        </div>

                        {m.injuryAndLineupSummary.keyAbsencesNotes.length > 0 && (
                          <p className="text-[11px] text-slate-300 pt-2 border-t border-slate-800 leading-relaxed">
                            {m.injuryAndLineupSummary.keyAbsencesNotes.join(' · ')}
                          </p>
                        )}
                      </div>

                      {/* Risks & Weaknesses */}
                      <div className="bg-[#0B111D] border border-slate-800/80 rounded-xl p-4 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>المخاطر ونقاط الضعف</span>
                        </div>
                        {m.risksAndWeaknesses.length === 0 ? (
                          <p className="text-xs text-slate-400">لا توجد مخاطر جوهرية مرصودة في بيانات هذه المباراة.</p>
                        ) : (
                          <ul className="space-y-1.5 text-xs text-slate-300 leading-relaxed">
                            {m.risksAndWeaknesses.map((rk, i) => (
                              <li key={i}>• {rk}</li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Sources & Last Updated */}
                      <div className="bg-[#0B111D] border border-slate-800/80 rounded-xl p-4 space-y-1.5 text-xs">
                        <div className="flex items-center gap-2 font-bold text-slate-300">
                          <Database className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                          <span>المصادر المستخدمة وآخر تحديث</span>
                        </div>
                        <p className="text-slate-400 leading-relaxed">
                          {m.sourcesUsed.join(' · ')}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          وقت التحليل والتحديث: {formatTimestampAr(m.lastUpdatedAt)}
                        </p>
                      </div>
                    </div>
                  </div>
                  </>
                  )}
                </article>
                );
              })}
            </div>
          )}

          {/* Mutually Exclusive Transparency Section */}
          <section className="bg-gradient-to-br from-[#17243a] via-[#111b2d] to-[#0c1422] border border-slate-700/70 rounded-3xl p-5 sm:p-7 space-y-5 shadow-xl shadow-black/20">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-100">
                  التدقيق الكامل لجميع مباريات اليوم ({report.totalMatchesFound})
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                  مباريات اليوم القادمة ({report.upcomingMatchesCount}) · محللة بعمق ({report.deeplyInspectedCount}) · بيانات غير كافية ({report.unverifiedPreMatchCount}) · فشل الجلب ({report.failedFetchCount}) · المنتهية/الجارية ({report.finishedMatchesCount + report.liveMatchesCount})
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    {
                      id: 'runners_up',
                      label: `أقرب المنافسين (${report.closestExcludedRunnersUp.length})`,
                    },
                    {
                      id: 'excluded_inspected',
                      label: `المستبعدة بعد الفحص (${report.excludedCount})`,
                    },
                    {
                      id: 'failed_fetch',
                      label: `فشل الجلب (${report.failedFetchCount})`,
                    },
                    {
                      id: 'finished_live',
                      label: `منتهية/جارية (${report.finishedOrLiveMatches.length})`,
                    },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                      activeTab === t.id
                        ? 'bg-emerald-400 text-slate-950 border-emerald-400'
                        : 'bg-[#0B111D] text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {activeTab === 'excluded_inspected' && report.excludedSummaryByReason.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {report.excludedSummaryByReason.slice(0, 6).map((item, idx) => (
                  <div
                    key={idx}
                    className="bg-[#0B111D] border border-slate-800/80 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="text-slate-300 leading-snug">{item.reason}</span>
                    <span className="font-bold text-amber-300 tabular-nums shrink-0">
                      {item.count}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <ExcludedMatchesTable
              rows={getTabRows(report)}
              emptyText="لا توجد مباريات في هذا القسم."
            />
          </section>
        </>
      )}
    </div>
  );
}

function TeamAbsenceBox({
  label,
  data,
}: {
  label: string;
  data: DailyTop4TeamAbsenceSummary;
}) {
  return (
    <div className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-1.5 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-slate-200">
          {label}: {data.teamNameAr}
        </span>
        <span className="text-slate-400 tabular-nums">
          هجوم ×{data.attackMultiplier.toFixed(3)} · دفاع ×{data.defenseMultiplier.toFixed(3)}
        </span>
      </div>
      <div className="text-slate-400 tabular-nums">
        التشكيلة الرسمية: {data.officialLineupConfirmed ? `مؤكدة (${data.startersCount} لاعباً)` : 'غير صادرة بعد'} · {data.fetchedNewsArticlesCount} مقال · {data.independentInjurySourcesCount} مصدر إصابات
      </div>
      <div className="text-slate-300 tabular-nums">
        إصابات مؤكدة ({data.confirmedOutCount}): {data.confirmedOutNames.length > 0 ? data.confirmedOutNames.join('، ') : 'لا يوجد'}
      </div>
      <div className="text-slate-300 tabular-nums">
        إيقافات ({data.suspendedCount}): {data.suspendedNames.length > 0 ? data.suspendedNames.join('، ') : 'لا يوجد'}
      </div>
      {data.doubtfulOrConflictCount > 0 && (
        <div className="text-amber-300 tabular-nums">
          شكوك/تعارض ({data.doubtfulOrConflictCount}): {data.doubtfulOrConflictNames.join('، ')}
        </div>
      )}
      {data.missedLastMatchNotInjuredCount > 0 && (
        <div className="text-slate-400 tabular-nums">
          غابوا عن آخر مباراة دون إثبات إصابة: {data.missedLastMatchNotInjuredCount} (غير محتسبين كإصابات)
        </div>
      )}
    </div>
  );
}

function ExcludedMatchesTable({
  rows,
  emptyText,
}: {
  rows: DailyTop4ExcludedMatch[];
  emptyText: string;
}) {
  if (rows.length === 0) {
    return <p className="text-xs text-slate-500 py-2">{emptyText}</p>;
  }

  return (
    <div className="overflow-x-auto border border-slate-800/80 rounded-xl">
      <table className="w-full text-right text-xs">
        <thead className="bg-[#0B111D] text-slate-400 border-b border-slate-800">
          <tr>
            <th className="py-2.5 px-3 font-semibold">المباراة</th>
            <th className="py-2.5 px-3 font-semibold">المسابقة</th>
            <th className="py-2.5 px-3 font-semibold">الجودة / 100</th>
            <th className="py-2.5 px-3 font-semibold">أقرب سوق</th>
            <th className="py-2.5 px-3 font-semibold">الحالة / السبب</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70">
          {rows.map((row) => (
            <tr key={`${row.eventId}-${row.exclusionCategory}`} className="hover:bg-slate-800/25">
              <td className="py-2.5 px-3 font-semibold text-slate-200 whitespace-nowrap">
                {row.matchTitleAr}
              </td>
              <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                {row.competitionNameAr}
              </td>
              <td className="py-2.5 px-3 font-bold tabular-nums whitespace-nowrap">
                {row.qualityScore !== null ? (
                  <span className={qualityColorClass(row.qualityScore)}>
                    {row.qualityScore} / 100
                  </span>
                ) : (
                  <span className="text-slate-500">—</span>
                )}
              </td>
              <td className="py-2.5 px-3 text-slate-300 whitespace-nowrap tabular-nums">
                {row.bestMarketAttempted
                  ? `${row.bestMarketAttempted}${row.poissonProbPct !== null ? ` (${row.poissonProbPct}%)` : ''}`
                  : '—'}
              </td>
              <td className="py-2.5 px-3 text-slate-300">
                <div className="flex items-start gap-1.5">
                  <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{row.exclusionReasons.join(' · ')}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
