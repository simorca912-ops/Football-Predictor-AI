import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Filter,
  History,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Unlock,
  XCircle,
} from 'lucide-react';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import type {
  BacktestMatchStatus,
  BacktestPredictionRecord,
  BacktestSummaryMetrics,
  LeagueInfo,
} from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

type MarketFocus = 'all' | '1x2' | 'over_under' | 'btts' | 'correct_score';
type OriginFilter = 'all' | 'pre_kickoff_saved' | 'historical_walk_forward';
type StatusTab = 'all' | 'completed' | 'unfinished';

interface BacktestTrackerPageProps {
  leagues: LeagueInfo[];
  defaultLeague: string;
}

function formatDateTimeAr(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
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

function formatPct(val: number | null): string {
  return val !== null ? `${val}%` : '—';
}

function formatMetric(val: number | null, decimals = 4): string {
  return val !== null ? val.toFixed(decimals) : '—';
}

function statusArabic(status: BacktestMatchStatus): { label: string; colorClass: string } {
  if (status === 'completed') {
    return { label: 'مكتملة', colorClass: 'text-emerald-400' };
  }
  if (status === 'incomplete') {
    return { label: 'غير مكتملة', colorClass: 'text-amber-300' };
  }
  return { label: 'لم تنطلق بعد', colorClass: 'text-sky-400' };
}

export function BacktestTrackerPage({ leagues, defaultLeague }: BacktestTrackerPageProps) {
  const [leagueFilter, setLeagueFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [marketFocus, setMarketFocus] = useState<MarketFocus>('all');
  const [originFilter, setOriginFilter] = useState<OriginFilter>('all');
  const [statusTab, setStatusTab] = useState<StatusTab>('all');

  const [historicalLeague, setHistoricalLeague] = useState<string>(defaultLeague || 'eng.1');
  const [historicalCount, setHistoricalCount] = useState<number>(100);

  const [report, setReport] = useState<BacktestSummaryMetrics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [runningHistorical, setRunningHistorical] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const buildFilterQuery = useCallback(() => {
    const p = new URLSearchParams();
    p.set('league', leagueFilter);
    if (fromDate) p.set('from', fromDate);
    if (toDate) p.set('to', toDate);
    p.set('origin', originFilter);
    return p.toString();
  }, [leagueFilter, fromDate, toDate, originFilter]);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = buildFilterQuery();
      const data = await safeFetchJson<BacktestSummaryMetrics>(
        `/api/backtest?${qs}`,
        undefined,
        'تعذر تحميل بيانات اختبار الدقة'
      );
      setReport(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setLoading(false);
    }
  }, [buildFilterQuery]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handleSyncRealResults = async () => {
    setSyncing(true);
    setErrorMsg(null);
    setActionBanner(null);
    try {
      const data = await safeFetchJson<{
        report: BacktestSummaryMetrics;
        syncResult: {
          checked: number;
          newlyCompleted: number;
          stillIncomplete: number;
          stillPending: number;
        };
      }>(
        '/api/backtest/sync',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            league: leagueFilter,
            from: fromDate,
            to: toDate,
            origin: originFilter,
          }),
        },
        'تعذر مزامنة النتائج الحقيقية'
      );
      setReport(data.report);
      const s = data.syncResult;
      setActionBanner(
        `تم فحص ${s.checked} مباراة: اكتملت ${s.newlyCompleted} نتائج حقيقية، وبقيت ${s.stillIncomplete} غير مكتملة و${s.stillPending} لم تنطلق بعد.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطأ أثناء جلب النتائج الحقيقية');
    } finally {
      setSyncing(false);
    }
  };

  const handleRunHistoricalBacktest = async () => {
    setRunningHistorical(true);
    setErrorMsg(null);
    setActionBanner(null);
    try {
      const data = await safeFetchJson<{
        report: BacktestSummaryMetrics;
        runResult: {
          league: LeagueInfo;
          addedCount: number;
          skippedDuplicateCount: number;
        };
      }>(
        '/api/backtest/historical',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            league: historicalLeague,
            count: historicalCount,
            filterLeague: leagueFilter,
            from: fromDate,
            to: toDate,
            origin: originFilter,
          }),
        },
        'تعذر تشغيل الاختبار الرجعي'
      );
      try {
        const refreshed = await safeFetchJson<BacktestSummaryMetrics>(
          `/api/backtest?${buildFilterQuery()}`,
          undefined,
          'تعذر تحديث تقرير اختبار الدقة'
        );
        setReport(refreshed);
      } catch {
        setReport(data.report);
      }
      const r = data.runResult as {
        league: LeagueInfo;
        addedCount: number;
        skippedDuplicateCount: number;
      };
      setActionBanner(
        `اكتمل الاختبار الرجعي الحقيقي لبطولة ${r.league.nameAr}: أضيفت ${r.addedCount} مباراة جديدة من نتائج حقيقية (وتم تجاوز ${r.skippedDuplicateCount} مسجلة مسبقاً منعاً للتكرار).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إجراء الاختبار الرجعي');
    } finally {
      setRunningHistorical(false);
    }
  };

  const displayedRecords = useMemo(() => {
    const recs = report?.records ?? [];
    if (statusTab === 'completed') {
      return recs.filter((r) => r.status === 'completed');
    }
    if (statusTab === 'unfinished') {
      return recs.filter((r) => r.status !== 'completed');
    }
    return recs;
  }, [report?.records, statusTab]);

  const marketBars = useMemo(() => {
    if (!report) return [];
    return [
      { key: '1x2', label: 'النتيجة الكاملة (1X2)', value: report.accuracy1X2Pct, group: '1x2' },
      { key: 'win', label: 'توقع الفائز (1 أو 2)', value: report.winPredictionAccuracyPct, group: '1x2' },
      { key: 'draw', label: 'توقع التعادل (X)', value: report.drawPredictionAccuracyPct, group: '1x2' },
      { key: 'o15', label: 'أكثر من 1.5 هدف (Over 1.5)', value: report.over15AccuracyPct, group: 'over_under' },
      { key: 'o25', label: 'أكثر من 2.5 هدف (Over 2.5)', value: report.over25AccuracyPct, group: 'over_under' },
      { key: 'u35', label: 'أقل من 3.5 هدف (Under 3.5)', value: report.under35AccuracyPct, group: 'over_under' },
      { key: 'btts', label: 'كلا الفريقين يسجل (BTTS)', value: report.bttsAccuracyPct, group: 'btts' },
      { key: 'cs5', label: 'ضمن أعلى 5 نتائج دقيقة', value: report.top5ScoreAccuracyPct, group: 'correct_score' },
    ];
  }, [report]);

  const homeVsAwayAgg = useMemo(() => {
    if (!report || report.byTeam.length === 0) return null;
    const completed = report.records.filter(
      (r) => r.status === 'completed' && r.evaluation !== null
    );
    if (completed.length === 0) return null;
    let homePickTotal = 0;
    let homePickHits = 0;
    let awayPickTotal = 0;
    let awayPickHits = 0;
    for (const r of completed) {
      const ev = r.evaluation!.adjusted;
      if (ev.predictedOutcome === '1') {
        homePickTotal++;
        if (ev.hit1X2) homePickHits++;
      } else if (ev.predictedOutcome === '2') {
        awayPickTotal++;
        if (ev.hit1X2) awayPickHits++;
      }
    }
    return {
      homePickTotal,
      homeAccuracy: homePickTotal > 0 ? Number(((homePickHits / homePickTotal) * 100).toFixed(1)) : null,
      awayPickTotal,
      awayAccuracy: awayPickTotal > 0 ? Number(((awayPickHits / awayPickTotal) * 100).toFixed(1)) : null,
      homeMAE: report.homeLambdaMAE,
      awayMAE: report.awayLambdaMAE,
    };
  }, [report]);

  const absComp = report?.beforeVsAfterAbsences;

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Page Title & Actions Header */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-emerald-400">
              نظام التتبع والتحقق الإحصائي (Backtesting & Accuracy Tracker)
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-50">
              اختبار دقة التوقعات
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 max-w-3xl leading-relaxed">
              تُحفظ التوقعات تلقائياً قبل انطلاق كل مباراة وتُقارن بالنتيجة الرسمية النهائية عبر Brier Score وLog Loss، دون تكرار أي مباراة ودون احتساب المباريات غير المكتملة كأخطاء.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={syncing || loading}
              onClick={handleSyncRealResults}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-bold text-xs sm:text-sm flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              {syncing ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              <span>تحديث النتائج الحقيقية</span>
            </button>
          </div>
        </div>

        {/* Filters Grid */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-300 font-semibold">
            <span className="flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>تصفية النتائج</span>
            </span>
            {report?.lastSyncedAt && (
              <span className="text-[11px] text-slate-400 font-normal font-num">
                آخر مزامنة: {formatDateTimeAr(report.lastSyncedAt)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="bt-league" className="block text-[11px] text-slate-400 mb-1">
                الدوري
              </label>
              <select
                id="bt-league"
                value={leagueFilter}
                onChange={(e) => setLeagueFilter(e.target.value)}
                className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/90 rounded-xl px-3 text-xs text-slate-100 focus:border-emerald-400 focus:outline-none cursor-pointer"
              >
                <option value="all">جميع الدوريات</option>
                {leagues.map((l) => (
                  <option key={l.slug} value={l.slug}>
                    {l.nameAr}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="bt-from" className="block text-[11px] text-slate-400 mb-1">
                من تاريخ
              </label>
              <input
                id="bt-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/90 rounded-xl px-3 text-xs text-slate-100 font-num focus:border-emerald-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="bt-to" className="block text-[11px] text-slate-400 mb-1">
                إلى تاريخ
              </label>
              <input
                id="bt-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/90 rounded-xl px-3 text-xs text-slate-100 font-num focus:border-emerald-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="bt-market" className="block text-[11px] text-slate-400 mb-1">
                السوق المراد تتبعه
              </label>
              <select
                id="bt-market"
                value={marketFocus}
                onChange={(e) => setMarketFocus(e.target.value as MarketFocus)}
                className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/90 rounded-xl px-3 text-xs text-slate-100 focus:border-emerald-400 focus:outline-none cursor-pointer"
              >
                <option value="all">جميع الأسواق</option>
                <option value="1x2">نتيجة المباراة (1X2)</option>
                <option value="over_under">أكثر / أقل أهداف (O/U)</option>
                <option value="btts">كلا الفريقين يسجل (BTTS)</option>
                <option value="correct_score">أعلى 5 نتائج دقيقة</option>
              </select>
            </div>

            <div>
              <label htmlFor="bt-origin" className="block text-[11px] text-slate-400 mb-1">
                مصدر السجل
              </label>
              <select
                id="bt-origin"
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value as OriginFilter)}
                className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/90 rounded-xl px-3 text-xs text-slate-100 focus:border-emerald-400 focus:outline-none cursor-pointer"
              >
                <option value="all">الكل (ما قبل الانطلاق + رجعي)</option>
                <option value="pre_kickoff_saved">محفوظة قبل الانطلاق فقط</option>
                <option value="historical_walk_forward">اختبار رجعي (Walk-Forward)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Authentic Historical Walk-Forward Runner */}
        <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
              <History className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span>تشغيل اختبار رجعي حقيقي (Walk-Forward Backtest) على مباريات منتهية</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              يعيد بناء بيانات الدوري والفريق كما كانت قبل كل مباراة، ويستخدم آخر 5 مباريات مع سجل الموسم المتاح وقتها، دون استعمال ترتيب أو نتائج من المستقبل.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="دوري الاختبار الرجعي"
              value={historicalLeague}
              onChange={(e) => setHistoricalLeague(e.target.value)}
              className="min-h-[44px] bg-[#111827] border border-slate-700 rounded-xl px-3 text-xs text-slate-100 cursor-pointer"
            >
              {leagues.map((l) => (
                <option key={l.slug} value={l.slug}>
                  {l.nameAr}
                </option>
              ))}
            </select>

            <select
              aria-label="عدد المباريات للاختبار الرجعي"
              value={historicalCount}
              onChange={(e) => setHistoricalCount(Number(e.target.value))}
              className="min-h-[44px] bg-[#111827] border border-slate-700 rounded-xl px-3 text-xs text-slate-100 font-num cursor-pointer"
            >
              <option value={30}>30 مباراة</option>
              <option value={60}>60 مباراة</option>
              <option value={100}>100 مباراة</option>
              <option value={120}>120 مباراة</option>
            </select>

            <button
              type="button"
              disabled={runningHistorical || syncing}
              onClick={handleRunHistoricalBacktest}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 font-semibold text-xs flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {runningHistorical ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Activity className="w-4 h-4" aria-hidden="true" />
              )}
              <span>تشغيل الاختبار الرجعي</span>
            </button>
          </div>
        </div>

        {actionBanner && (
          <div className="bg-emerald-950/30 border border-emerald-500/40 rounded-xl p-3 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>{actionBanner}</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="bg-red-950/30 border border-red-800/70 rounded-xl p-3 text-xs text-red-200 flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {loading && !report && (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-10 text-center space-y-2">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-400 mx-auto" aria-hidden="true" />
          <p className="text-sm text-slate-300">جاري تحميل بيانات الدقة والنتائج...</p>
        </section>
      )}

      {report && (
        <>
          {/* KPI Strip */}
          <section
            aria-label="ملخص مؤشرات الدقة"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 items-stretch"
          >
            <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 flex flex-col justify-between gap-2">
              <p className="text-xs text-slate-400">المباريات المختبرة (مكتملة)</p>
              <p className="text-3xl font-bold text-slate-50 font-num">{report.completedCount}</p>
              <p className="text-[11px] text-slate-400 font-num">
                غير مكتملة: {report.incompleteCount} · لم تنطلق: {report.pendingCount}
              </p>
            </div>

            <div
              className={`bg-[#111827] border rounded-2xl p-4 flex flex-col justify-between gap-2 ${
                marketFocus === '1x2' ? 'border-emerald-500/70' : 'border-slate-800/90'
              }`}
            >
              <p className="text-xs text-slate-400">دقة توقع النتيجة (1X2)</p>
              <p className="text-3xl font-bold text-emerald-400 font-num">
                {formatPct(report.accuracy1X2Pct)}
              </p>
              <p className="text-[11px] text-slate-400 font-num">
                الفائز: {formatPct(report.winPredictionAccuracyPct)} · التعادل: {formatPct(report.drawPredictionAccuracyPct)}
              </p>
            </div>

            <div
              className={`bg-[#111827] border rounded-2xl p-4 flex flex-col justify-between gap-2 ${
                marketFocus === 'over_under' ? 'border-emerald-500/70' : 'border-slate-800/90'
              }`}
            >
              <p className="text-xs text-slate-400">دقة سوق Over 2.5</p>
              <p className="text-3xl font-bold text-sky-400 font-num">
                {formatPct(report.over25AccuracyPct)}
              </p>
              <p className="text-[11px] text-slate-400 font-num">
                O1.5: {formatPct(report.over15AccuracyPct)} · U3.5: {formatPct(report.under35AccuracyPct)}
              </p>
            </div>

            <div
              className={`bg-[#111827] border rounded-2xl p-4 flex flex-col justify-between gap-2 ${
                marketFocus === 'btts' || marketFocus === 'correct_score'
                  ? 'border-emerald-500/70'
                  : 'border-slate-800/90'
              }`}
            >
              <p className="text-xs text-slate-400">دقة كلا الفريقين يسجل (BTTS)</p>
              <p className="text-3xl font-bold text-slate-50 font-num">
                {formatPct(report.bttsAccuracyPct)}
              </p>
              <p className="text-[11px] text-slate-400 font-num">
                أعلى 5 نتائج دقيقة: {formatPct(report.top5ScoreAccuracyPct)}
              </p>
            </div>

            <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 flex flex-col justify-between gap-2">
              <p className="text-xs text-slate-400">مؤشر Brier Score (1X2)</p>
              <p className="text-3xl font-bold text-amber-300 font-num" dir="ltr">
                {formatMetric(report.avgBrierScore1X2, 4)}
              </p>
              <p className="text-[11px] text-slate-400">
                كلما اقترب من 0 تحسنت المعايرة (العشوائي 0.667)
              </p>
            </div>

            <div className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 flex flex-col justify-between gap-2">
              <p className="text-xs text-slate-400">مؤشر Log Loss (1X2)</p>
              <p className="text-3xl font-bold text-slate-50 font-num" dir="ltr">
                {formatMetric(report.avgLogLoss1X2, 4)}
              </p>
              <p className="text-[11px] text-slate-400 font-num">
                خطأ الأهداف (MAE): {formatMetric(report.homeLambdaMAE, 2)} مضيف · {formatMetric(report.awayLambdaMAE, 2)} ضيف
              </p>
            </div>
          </section>

          {report.totalRecords > 0 && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-slate-50">معايرة الاحتمالات: المتوقع مقابل الواقع</h2>
                <p className="text-xs text-slate-400 mt-1">
                  كل سطر يبين عدد التوقعات داخل مجال احتمالي، ومتوسط النسبة التي أعطاها النموذج، ثم نسبة النجاح الفعلية. ركّز على حجم العينة قبل الحكم.
                </p>
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {report.calibrationByMarket.map((market) => (
                  <div key={market.marketKey} className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-2">
                    <h3 className="text-sm font-bold text-slate-100">{market.labelAr}</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-right">
                        <thead className="text-slate-400 border-b border-slate-800">
                          <tr>
                            <th className="py-2 pl-2">النسبة المتوقعة</th>
                            <th className="py-2 px-2">عدد الحالات</th>
                            <th className="py-2 px-2">متوسط النموذج</th>
                            <th className="py-2 pr-2">النجاح الفعلي</th>
                          </tr>
                        </thead>
                        <tbody>
                          {market.buckets.filter((bucket) => bucket.sampleCount > 0).map((bucket) => (
                            <tr key={bucket.lowerBoundPct} className="border-b border-slate-800/60 last:border-0">
                              <td className="py-2 pl-2 font-num text-slate-200">{bucket.lowerBoundPct}–{bucket.upperBoundPct}%</td>
                              <td className="py-2 px-2 font-num text-slate-300">{bucket.sampleCount}</td>
                              <td className="py-2 px-2 font-num text-sky-300">{bucket.averagePredictedPct ?? '—'}%</td>
                              <td className="py-2 pr-2 font-num font-bold text-emerald-300">{bucket.observedHitPct ?? '—'}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Empty State if zero records */}
          {report.totalRecords === 0 && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-2xl p-8 text-center space-y-3">
              <BarChart3 className="w-8 h-8 text-emerald-400 mx-auto" aria-hidden="true" />
              <h2 className="text-lg font-bold text-slate-100">
                لا توجد توقعات محفوظة ضمن هذا النطاق بعد
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
                عند تحليل أي مباراة رسمية قادمة من صفحة «تحليل المباريات»، يُحفظ التوقع تلقائياً قبل انطلاقها. أو يمكنك الضغط على «تشغيل الاختبار الرجعي» بالأعلى لاختبار النموذج فوراً على مباريات منتهية حقيقية.
              </p>
            </section>
          )}

          {/* Charts Grid */}
          {report.totalRecords > 0 && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Market Accuracy Bar Chart */}
              <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-50 flex items-center gap-2">
                      <BarChart3 className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                      <span>نسبة دقة التوقعات حسب السوق</span>
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      مبنية حصرياً على {report.completedCount} مباراة مكتملة النتائج
                    </p>
                  </div>
                </div>

                {report.completedCount === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    لم تكتمل أي مباراة بعد لحساب نسب الدقة — المباريات غير المكتملة لا تُحسب أخطاء.
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {marketBars.map((bar) => {
                      const highlighted = marketFocus !== 'all' && bar.group === marketFocus;
                      return (
                        <div key={bar.key} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span
                              className={
                                highlighted
                                  ? 'text-emerald-300 font-bold'
                                  : 'text-slate-300 font-medium'
                              }
                            >
                              {bar.label}
                            </span>
                            <span className="font-num font-bold text-slate-100">
                              {bar.value !== null ? `${bar.value}%` : 'لا توجد حالات'}
                            </span>
                          </div>
                          <div className="h-2.5 bg-[#090D16] rounded-full overflow-hidden border border-slate-800/80">
                            <div
                              style={{ width: `${bar.value ?? 0}%` }}
                              className={`h-full rounded-full transition-all ${
                                highlighted ? 'bg-emerald-400' : 'bg-sky-400'
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Home vs Away Performance Chart */}
              <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4">
                <div className="pb-3 border-b border-slate-800/80">
                  <h2 className="text-base sm:text-lg font-bold text-slate-50 flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-sky-400" aria-hidden="true" />
                    <span>مقارنة داخل الأرض مقابل خارج الأرض</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    دقة توقع الفائز ومتوسط خطأ الأهداف المتوقعة (λ MAE)
                  </p>
                </div>

                {!homeVsAwayAgg ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    ستظهر مقارنة الأرض والخارج بمجرد اكتمال مباراة واحدة على الأقل.
                  </div>
                ) : (
                  <div className="space-y-5 flex-1 flex flex-col justify-center">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                        <p className="text-xs text-emerald-400 font-semibold">داخل الأرض (1)</p>
                        <p className="text-2xl font-bold text-slate-50 font-num">
                          {formatPct(homeVsAwayAgg.homeAccuracy)}
                        </p>
                        <p className="text-[11px] text-slate-400 font-num">
                          عدد التوقعات: {homeVsAwayAgg.homePickTotal}
                        </p>
                      </div>

                      <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                        <p className="text-xs text-sky-400 font-semibold">خارج الأرض (2)</p>
                        <p className="text-2xl font-bold text-slate-50 font-num">
                          {formatPct(homeVsAwayAgg.awayAccuracy)}
                        </p>
                        <p className="text-[11px] text-slate-400 font-num">
                          عدد التوقعات: {homeVsAwayAgg.awayPickTotal}
                        </p>
                      </div>
                    </div>

                    <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3">
                      <p className="text-xs font-semibold text-slate-200">
                        متوسط الخطأ المطلق للأهداف المتوقعة (MAE)
                      </p>
                      <div className="space-y-2.5">
                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-300">أهداف المضيف (λ Home)</span>
                            <span className="font-num font-bold text-emerald-300">
                              {formatMetric(homeVsAwayAgg.homeMAE, 2)} هدف
                            </span>
                          </div>
                          <div className="h-2 bg-[#111827] rounded-full overflow-hidden">
                            <div
                              style={{
                                width: `${Math.min(100, ((homeVsAwayAgg.homeMAE ?? 0) / 2.5) * 100)}%`,
                              }}
                              className="h-full bg-emerald-400 rounded-full"
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-300">أهداف الضيف (λ Away)</span>
                            <span className="font-num font-bold text-sky-300">
                              {formatMetric(homeVsAwayAgg.awayMAE, 2)} هدف
                            </span>
                          </div>
                          <div className="h-2 bg-[#111827] rounded-full overflow-hidden">
                            <div
                              style={{
                                width: `${Math.min(100, ((homeVsAwayAgg.awayMAE ?? 0) / 2.5) * 100)}%`,
                              }}
                              className="h-full bg-sky-400 rounded-full"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Before vs After Absence Coefficients (0.50 / 0.35) & Statistical Governance */}
          {absComp && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-50 flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                    <span>
                      اختبار معاملات الغيابات (0.50 هجومياً · 0.35 دفاعياً) — قبل وبعد التعديل
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    مقارنة مقترنة على المباريات التي فُعّل فيها تعديل الغيابات فقط، مع قفل صارم يمنع تغيير المعاملات دون عينة كافية واختبار دلالة إحصائية
                  </p>
                </div>

                <div
                  className={`flex items-center gap-2 text-xs font-bold px-3 py-2 rounded-xl border shrink-0 ${
                    absComp.autoTuneAllowed
                      ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
                      : 'bg-amber-950/30 border-amber-500/40 text-amber-300'
                  }`}
                >
                  {absComp.autoTuneAllowed ? (
                    <Unlock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {absComp.autoTuneAllowed
                      ? 'الاختبار الإحصائي مستوفى'
                      : `التعديل التلقائي مقفل (${absComp.adjustedCompletedCount}/${absComp.minSampleRequired})`}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">دقة 1X2 (قبل ← بعد)</p>
                  <p className="text-lg font-bold text-slate-100 font-num" dir="ltr">
                    {formatPct(absComp.baselineAccuracy1X2Pct)} ← {formatPct(absComp.adjustedAccuracy1X2Pct)}
                  </p>
                  <p className="text-[11px] text-slate-400 font-num">
                    العينة المتأثرة: {absComp.adjustedCompletedCount} مباراة
                  </p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">Brier Score (قبل ← بعد)</p>
                  <p className="text-lg font-bold text-slate-100 font-num" dir="ltr">
                    {formatMetric(absComp.baselineAvgBrier)} ← {formatMetric(absComp.adjustedAvgBrier)}
                  </p>
                  <p
                    className={`text-[11px] font-num ${
                      absComp.brierDelta !== null && absComp.brierDelta < 0
                        ? 'text-emerald-400'
                        : absComp.brierDelta !== null && absComp.brierDelta > 0
                          ? 'text-red-400'
                          : 'text-slate-400'
                    }`}
                  >
                    الفارق: {absComp.brierDelta !== null ? (absComp.brierDelta > 0 ? `+${absComp.brierDelta}` : absComp.brierDelta) : '—'}
                  </p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">Log Loss (قبل ← بعد)</p>
                  <p className="text-lg font-bold text-slate-100 font-num" dir="ltr">
                    {formatMetric(absComp.baselineAvgLogLoss)} ← {formatMetric(absComp.adjustedAvgLogLoss)}
                  </p>
                  <p
                    className={`text-[11px] font-num ${
                      absComp.logLossDelta !== null && absComp.logLossDelta < 0
                        ? 'text-emerald-400'
                        : absComp.logLossDelta !== null && absComp.logLossDelta > 0
                          ? 'text-red-400'
                          : 'text-slate-400'
                    }`}
                  >
                    تحسن / تراجع / تعادل: {absComp.improvedCount} / {absComp.worsenedCount} / {absComp.tiedCount}
                  </p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">اختبار t المقترن للدلالة (p &lt; 0.05)</p>
                  <p className="text-lg font-bold text-amber-300 font-num" dir="ltr">
                    t = {absComp.pairedTStat !== null ? absComp.pairedTStat : '—'} · p = {absComp.pValue !== null ? absComp.pValue : '—'}
                  </p>
                  <p className="text-[11px] text-slate-400 font-num">
                    المعاملات الحالية: {absComp.currentAttackFactor.toFixed(2)} / {absComp.currentDefenseFactor.toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3.5 text-xs text-slate-300 leading-relaxed">
                {absComp.governanceMessage}
              </div>
            </section>
          )}

          {/* Best Bet AI Performance & ROI Tracker */}
          {report.bestBetSummary && report.bestBetSummary.totalWithBestBet > 0 && (
            <section
              aria-label="اختبار دقة أفضل رهان في المباراة"
              className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-50 flex items-center gap-2">
                    <Award className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                    <span>اختبار دقة «أفضل رهان في المباراة» (Best Bet AI Tracker)</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    قياس دقة السوق المختار في Best Bet AI مقارنةً بالنتائج الفعلية، مع احتساب العائد (ROI) ومعايرة الاحتمالات حسب السوق والبطولة
                  </p>
                </div>
                <div className="text-xs font-num text-slate-300 bg-[#090D16] border border-slate-800 rounded-xl px-3 py-2 shrink-0">
                  رهان واضح: {report.bestBetSummary.clearBetSelectedCount} · لا يوجد اختيار: {report.bestBetSummary.noClearBetCount}
                </div>
              </div>

              {/* Best Bet Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">المباريات المختبرة</p>
                  <p className="text-2xl font-bold text-slate-50 font-num">
                    {report.bestBetSummary.evaluatedCount}
                  </p>
                  <p className="text-[11px] text-slate-400 font-num">
                    من أصل {report.bestBetSummary.totalWithBestBet} محفوظة
                  </p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">صحيحة / خاطئة</p>
                  <p className="text-2xl font-bold font-num" dir="ltr">
                    <span className="text-emerald-400">{report.bestBetSummary.hits}</span>
                    <span className="text-slate-500 mx-1">/</span>
                    <span className="text-red-400">{report.bestBetSummary.misses}</span>
                  </p>
                  <p className="text-[11px] text-slate-400">الاختيارات المكتملة فقط</p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">نسبة الدقة</p>
                  <p className="text-2xl font-bold text-emerald-400 font-num">
                    {formatPct(report.bestBetSummary.accuracyPct)}
                  </p>
                  <p className="text-[11px] text-slate-400">نسبة إصابة السوق المختار</p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">العائد على الاستثمار (ROI)</p>
                  <p
                    className={`text-2xl font-bold font-num ${
                      report.bestBetSummary.roiPct !== null
                        ? report.bestBetSummary.roiPct > 0
                          ? 'text-emerald-400'
                          : report.bestBetSummary.roiPct < 0
                            ? 'text-red-400'
                            : 'text-slate-100'
                        : 'text-slate-400'
                    }`}
                    dir="ltr"
                  >
                    {report.bestBetSummary.roiPct !== null
                      ? `${report.bestBetSummary.roiPct > 0 ? '+' : ''}${report.bestBetSummary.roiPct}%`
                      : '—'}
                  </p>
                  <p className="text-[11px] text-slate-400 font-num">
                    رهانات بكوط حقيقي: {report.bestBetSummary.settledWithOddsCount}
                  </p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">Brier Score (Best Bet)</p>
                  <p className="text-2xl font-bold text-amber-300 font-num" dir="ltr">
                    {formatMetric(report.bestBetSummary.avgBrierScore, 4)}
                  </p>
                  <p className="text-[11px] text-slate-400">أقرب إلى 0 = معايرة أدق</p>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 space-y-1">
                  <p className="text-[11px] text-slate-400">Log Loss (Best Bet)</p>
                  <p className="text-2xl font-bold text-slate-100 font-num" dir="ltr">
                    {formatMetric(report.bestBetSummary.avgLogLoss, 4)}
                  </p>
                  <p className="text-[11px] text-slate-400">عقوبة الثقة الخاطئة</p>
                </div>
              </div>

              <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 leading-relaxed">
                {report.bestBetSummary.roiNote}
              </div>

              {/* By Market & By League Best Bet Breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-7 bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">
                      أداء Best Bet حسب نوع السوق
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      الدقة وBrier وLog Loss وROI لكل سوق اختاره المحرك
                    </p>
                  </div>

                  {report.bestBetSummary.byMarket.length === 0 ? (
                    <p className="text-xs text-slate-400 py-6 text-center">
                      لا توجد رهانات واضحة مكتملة التقييم بعد.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-right border-collapse min-w-[520px]">
                        <thead>
                          <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                            <th className="py-2 font-medium">السوق</th>
                            <th className="py-2 font-medium text-center">مختارة</th>
                            <th className="py-2 font-medium text-center">صحيح / خطأ</th>
                            <th className="py-2 font-medium text-center">الدقة</th>
                            <th className="py-2 font-medium text-center">Brier / LL</th>
                            <th className="py-2 font-medium text-left">ROI</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70 text-xs">
                          {report.bestBetSummary.byMarket.map((m) => (
                            <tr key={m.marketKey}>
                              <td className="py-2.5 font-semibold text-slate-100">
                                {m.marketLabel}
                              </td>
                              <td className="py-2.5 text-center font-num text-slate-300">
                                {m.totalSelected}
                              </td>
                              <td className="py-2.5 text-center font-num" dir="ltr">
                                <span className="text-emerald-400">{m.hits}</span>
                                <span className="text-slate-500 mx-1">/</span>
                                <span className="text-red-400">{m.misses}</span>
                              </td>
                              <td className="py-2.5 text-center font-num font-semibold text-emerald-300">
                                {formatPct(m.accuracyPct)}
                              </td>
                              <td className="py-2.5 text-center font-num text-amber-300" dir="ltr">
                                {formatMetric(m.avgBrier, 3)} / {formatMetric(m.avgLogLoss, 3)}
                              </td>
                              <td className="py-2.5 text-left font-num" dir="ltr">
                                {m.roiPct !== null ? (
                                  <span
                                    className={
                                      m.roiPct > 0
                                        ? 'text-emerald-400 font-semibold'
                                        : m.roiPct < 0
                                          ? 'text-red-400 font-semibold'
                                          : 'text-slate-300'
                                    }
                                  >
                                    {m.roiPct > 0 ? '+' : ''}
                                    {m.roiPct}%
                                  </span>
                                ) : (
                                  <span className="text-slate-500">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-5 bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-100">
                      أداء Best Bet حسب البطولة
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      توزيع نتائج Best Bet على الدوريات والمسابقات المختبرة
                    </p>
                  </div>

                  {report.bestBetSummary.byLeague.length === 0 ? (
                    <p className="text-xs text-slate-400 py-6 text-center">
                      لا توجد بيانات بطولات مقيّمة بعد.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-right border-collapse min-w-[380px]">
                        <thead>
                          <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                            <th className="py-2 font-medium">البطولة</th>
                            <th className="py-2 font-medium text-center">مقيّمة</th>
                            <th className="py-2 font-medium text-center">الدقة</th>
                            <th className="py-2 font-medium text-center">Brier</th>
                            <th className="py-2 font-medium text-left">ROI</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70 text-xs">
                          {report.bestBetSummary.byLeague.map((lg) => (
                            <tr key={lg.leagueSlug}>
                              <td className="py-2.5 font-semibold text-slate-100">
                                {lg.leagueNameAr}
                                <span className="block text-[10px] text-slate-400 font-normal font-num">
                                  صحيح {lg.hits} · خطأ {lg.misses}
                                </span>
                              </td>
                              <td className="py-2.5 text-center font-num text-slate-300">
                                {lg.evaluatedCount}
                              </td>
                              <td className="py-2.5 text-center font-num font-semibold text-emerald-300">
                                {formatPct(lg.accuracyPct)}
                              </td>
                              <td className="py-2.5 text-center font-num text-amber-300" dir="ltr">
                                {formatMetric(lg.avgBrier, 3)}
                              </td>
                              <td className="py-2.5 text-left font-num" dir="ltr">
                                {lg.roiPct !== null ? (
                                  <span
                                    className={
                                      lg.roiPct > 0
                                        ? 'text-emerald-400 font-semibold'
                                        : lg.roiPct < 0
                                          ? 'text-red-400 font-semibold'
                                          : 'text-slate-300'
                                    }
                                  >
                                    {lg.roiPct > 0 ? '+' : ''}
                                    {lg.roiPct}%
                                  </span>
                                ) : (
                                  <span className="text-slate-500">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* League Breakdown & Team Home/Away Tables */}
          {report.totalRecords > 0 && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* By League */}
              <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-50">توزيع الدقة حسب الدوري</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    فصل نتائج كل بطولة على حدة مع احتساب Brier وLog Loss
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-right border-collapse min-w-[440px]">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                        <th className="py-2.5 font-medium">الدوري</th>
                        <th className="py-2.5 font-medium text-center">مكتملة</th>
                        <th className="py-2.5 font-medium text-center">1X2</th>
                        <th className="py-2.5 font-medium text-center">O2.5</th>
                        <th className="py-2.5 font-medium text-center">BTTS</th>
                        <th className="py-2.5 font-medium text-left">Brier</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-xs">
                      {report.byLeague.map((lg) => (
                        <tr key={lg.leagueSlug}>
                          <td className="py-2.5 font-semibold text-slate-100">
                            {lg.leagueNameAr}
                            {lg.pendingOrIncompleteCount > 0 && (
                              <span className="block text-[10px] text-slate-400 font-normal font-num">
                                +{lg.pendingOrIncompleteCount} غير مكتملة/قادمة
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 text-center font-num text-slate-200">{lg.completedCount}</td>
                          <td className="py-2.5 text-center font-num text-emerald-300 font-semibold">
                            {formatPct(lg.accuracy1X2Pct)}
                          </td>
                          <td className="py-2.5 text-center font-num text-sky-300">
                            {formatPct(lg.over25AccuracyPct)}
                          </td>
                          <td className="py-2.5 text-center font-num text-slate-200">
                            {formatPct(lg.bttsAccuracyPct)}
                          </td>
                          <td className="py-2.5 text-left font-num text-amber-300" dir="ltr">
                            {formatMetric(lg.avgBrier1X2, 3)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* By Team (Home vs Away) */}
              <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-50">
                    أداء الفرق: داخل الأرض مقابل خارج الأرض
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    دقة توقع 1X2 ومتوسط خطأ الأهداف لكل فريق في ملعبه وخارجه
                  </p>
                </div>
                {report.byTeam.length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">
                    لا توجد مباريات مكتملة بعد لعرض تفصيل الفرق.
                  </p>
                ) : (
                  <div className="overflow-x-auto max-h-96 overflow-y-auto">
                    <table className="w-full text-right border-collapse min-w-[540px]">
                      <thead className="sticky top-0 bg-[#111827]">
                        <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                          <th className="py-2.5 font-medium">الفريق</th>
                          <th className="py-2.5 font-medium text-center">داخل الأرض (مباريات / 1X2)</th>
                          <th className="py-2.5 font-medium text-center">خارج الأرض (مباريات / 1X2)</th>
                          <th className="py-2.5 font-medium text-center">MAE (أرض / خارج)</th>
                          <th className="py-2.5 font-medium text-left">Brier</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70 text-xs">
                        {report.byTeam.map((tm) => (
                          <tr key={`${tm.leagueNameAr}-${tm.teamId}`}>
                            <td className="py-2.5">
                              <span className="font-semibold text-slate-100 block">{tm.teamNameAr}</span>
                              <span className="text-[10px] text-slate-400">{tm.leagueNameAr}</span>
                            </td>
                            <td className="py-2.5 text-center font-num text-emerald-300">
                              {tm.homeMatches > 0
                                ? `${tm.homeMatches} · ${formatPct(tm.homeAccuracy1X2Pct)}`
                                : '—'}
                            </td>
                            <td className="py-2.5 text-center font-num text-sky-300">
                              {tm.awayMatches > 0
                                ? `${tm.awayMatches} · ${formatPct(tm.awayAccuracy1X2Pct)}`
                                : '—'}
                            </td>
                            <td className="py-2.5 text-center font-num text-slate-300" dir="ltr">
                              {formatMetric(tm.homeGoalsMAE, 2)} / {formatMetric(tm.awayGoalsMAE, 2)}
                            </td>
                            <td className="py-2.5 text-left font-num text-amber-300" dir="ltr">
                              {formatMetric(tm.avgBrierOverall, 3)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Detailed Match Ledger */}
          {report.totalRecords > 0 && (
            <section className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-50 flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                    <span>سجل المباريات المفصّل</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    كل مباراة محفوظة بمعرف فريد لمنع التكرار · المباريات دون نتيجة نهائية تُعرض كـ «غير مكتملة» ولا تُحسب أخطاء
                  </p>
                </div>

                <div className="flex items-center gap-1.5 bg-[#090D16] p-1 rounded-xl border border-slate-800 shrink-0">
                  {(
                    [
                      { id: 'all', label: `الكل (${report.totalRecords})` },
                      { id: 'completed', label: `مكتملة (${report.completedCount})` },
                      {
                        id: 'unfinished',
                        label: `غير مكتملة / قادمة (${report.incompleteCount + report.pendingCount})`,
                      },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setStatusTab(t.id)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        statusTab === t.id
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse min-w-[960px]">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                      <th className="py-3 font-medium">المباراة والدوري</th>
                      <th className="py-3 font-medium text-center">التاريخ والتسجيل</th>
                      <th className="py-3 font-medium text-center">توقع بواسون (1 / X / 2)</th>
                      <th className="py-3 font-medium text-center">O2.5 / BTTS / أعلى نتيجة</th>
                      <th className="py-3 font-medium text-center">أفضل رهان (Best Bet)</th>
                      <th className="py-3 font-medium text-center">النتيجة الفعلية</th>
                      <th className="py-3 font-medium text-center">الحالة والتقييم</th>
                      <th className="py-3 font-medium text-left">Brier / Log Loss</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs">
                    {displayedRecords.map((rec: BacktestPredictionRecord) => {
                      const st = statusArabic(rec.status);
                      const ev = rec.evaluation?.adjusted ?? null;
                      const topScores = rec.adjustedPoisson.topCorrectScores.slice(0, 3);
                      const top3Hit = Boolean(rec.actualResult && topScores.some((score) => score.homeGoals === rec.actualResult!.homeGoals && score.awayGoals === rec.actualResult!.awayGoals));
                      return (
                        <tr key={rec.id} className="align-top">
                          <td className="py-3 pl-2">
                            <div className="flex items-center gap-2">
                              <TeamLogo logo={rec.homeLogo} name={rec.homeTeamNameAr} size="sm" />
                              <span className="font-semibold text-slate-100">{rec.homeTeamNameAr}</span>
                              <span className="text-slate-500">ضد</span>
                              <span className="font-semibold text-slate-100">{rec.awayTeamNameAr}</span>
                              <TeamLogo logo={rec.awayLogo} name={rec.awayTeamNameAr} size="sm" />
                            </div>
                            <p className="text-[11px] text-slate-400 mt-1">
                              {rec.leagueNameAr} ·{' '}
                              {rec.recordOrigin === 'pre_kickoff_saved'
                                ? 'حفظ قبل الانطلاق'
                                : 'اختبار رجعي'}
                              {rec.hasAbsenceAdjustment ? ' · غيابات مفعّلة' : ''}
                            </p>
                          </td>

                          <td className="py-3 text-center font-num text-slate-300">
                            <span className="block">{formatDateTimeAr(rec.matchDate)}</span>
                            <span className="block text-[10px] text-slate-500 mt-0.5">
                              توقع: {formatDateTimeAr(rec.predictedAt)}
                            </span>
                          </td>

                          <td className="py-3 text-center font-num">
                            <span className="block text-slate-100 font-semibold" dir="ltr">
                              {rec.adjustedPoisson.homeWinProb}% / {rec.adjustedPoisson.drawProb}% / {rec.adjustedPoisson.awayWinProb}%
                            </span>
                            <span className="block text-[10px] text-slate-400 mt-0.5" dir="ltr">
                              λ {rec.adjustedPoisson.lambdaHome.toFixed(2)} - {rec.adjustedPoisson.lambdaAway.toFixed(2)}
                            </span>
                          </td>

                          <td className="py-3 text-center font-num text-slate-300">
                            <span className="block">
                              O2.5: {rec.adjustedPoisson.over25Prob}% · U2.5: {rec.adjustedPoisson.unifiedMarkets?.under25Prob ?? Number((100 - rec.adjustedPoisson.over25Prob).toFixed(1))}%
                            </span>
                            <span className="block text-[10px] text-slate-400 mt-0.5">
                              BTTS: {rec.adjustedPoisson.bttsYesProb}%
                            </span>
                            {topScores.length > 0 && (
                              <span className="block text-[10px] text-slate-400 mt-1" dir="ltr">
                                Top 3: {topScores.map((score) => `${score.homeGoals}-${score.awayGoals} (${score.probability}%)`).join(' · ')}
                              </span>
                            )}
                            {rec.status === 'completed' && (
                              <span className={`block text-[10px] mt-1 font-semibold ${top3Hit ? 'text-emerald-400' : 'text-red-400'}`}>
                                {top3Hit ? 'النتيجة ضمن أعلى 3' : 'النتيجة خارج أعلى 3'}
                              </span>
                            )}
                          </td>

                          <td className="py-3 text-center">
                            {rec.bestBet ? (
                              rec.bestBet.hasClearBet && rec.bestBet.marketLabel ? (
                                <div className="space-y-0.5">
                                  <span className="block font-semibold text-slate-100">
                                    {rec.bestBet.marketLabel}
                                  </span>
                                  <span className="block text-[10px] text-slate-400 font-num">
                                    احتمال {rec.bestBet.poissonProbPct ?? '—'}%
                                    {rec.bestBet.realOdds !== null ? ` · كوط ${rec.bestBet.realOdds}` : ''}
                                  </span>
                                  {rec.evaluation?.bestBet && rec.evaluation.bestBet.hit !== null && (
                                    <span
                                      className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                                        rec.evaluation.bestBet.hit ? 'text-emerald-400' : 'text-red-400'
                                      }`}
                                    >
                                      {rec.evaluation.bestBet.hit ? '✓ أصاب' : '✗ أخطأ'}
                                      {rec.evaluation.bestBet.profitUnits !== null
                                        ? ` (${rec.evaluation.bestBet.profitUnits > 0 ? '+' : ''}${rec.evaluation.bestBet.profitUnits})`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-400">
                                  لا يوجد رهان واضح
                                </span>
                              )
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>

                          <td className="py-3 text-center font-num">
                            {rec.actualResult ? (
                              <span className="text-sm font-bold text-slate-50" dir="ltr">
                                {rec.actualResult.homeGoals} - {rec.actualResult.awayGoals}
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>

                          <td className="py-3 text-center">
                            <span className={`font-bold ${st.colorClass}`}>{st.label}</span>
                            {ev && (
                              <div className="flex items-center justify-center gap-1.5 mt-1 text-[10px] font-num">
                                <span
                                  className={`inline-flex items-center gap-0.5 ${
                                    ev.hit1X2 ? 'text-emerald-400' : 'text-red-400'
                                  }`}
                                >
                                  {ev.hit1X2 ? (
                                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                  ) : (
                                    <XCircle className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  1X2
                                </span>
                                <span className={ev.hitOver25 ? 'text-emerald-400' : 'text-red-400'}>
                                  O2.5
                                </span>
                                <span className={ev.hitBtts ? 'text-emerald-400' : 'text-red-400'}>
                                  BTTS
                                </span>
                              </div>
                            )}
                            {rec.status !== 'completed' && (
                              <span className="block text-[10px] text-slate-500 mt-0.5 flex items-center justify-center gap-1">
                                <Clock className="w-3 h-3" aria-hidden="true" />
                                <span>لا تُحسب في الأخطاء</span>
                              </span>
                            )}
                          </td>

                          <td className="py-3 text-left font-num" dir="ltr">
                            {ev ? (
                              <>
                                <span className="block text-amber-300">{ev.brierScore1X2.toFixed(3)}</span>
                                <span className="block text-[10px] text-slate-400">
                                  LL: {ev.logLoss1X2.toFixed(3)}
                                </span>
                              </>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
