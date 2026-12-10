import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  TicketCheck,
  ArrowUpLeft,
  Calendar,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { formatKickoffTimeAr, getIsoDateOffset } from '../shared/favoritesAndPrefs.ts';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import type { BettingSlipReport, DailyMatchItem } from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface BettingSlipPageProps {
  initialDate: string;
  onOpenMatchAnalysis: (match: DailyMatchItem) => void;
  showEnglishNames: boolean;
}

export function BettingSlipPage({
  initialDate,
  onOpenMatchAnalysis,
}: BettingSlipPageProps) {
  const todayIso = useMemo(() => getIsoDateOffset(0), []);
  const tomorrowIso = useMemo(() => getIsoDateOffset(1), []);

  const [slipDate, setSlipDate] = useState<string>(initialDate || todayIso);
  const [report, setReport] = useState<BettingSlipReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [activeSlip, setActiveSlip] = useState<1 | 2>(1);
  const activeSelections = activeSlip === 1 ? (report?.selections ?? []) : (report?.selections2 ?? []);
  const activeCount = activeSlip === 1 ? (report?.selectedCount ?? 0) : (report?.selectedCount2 ?? 0);
  const [linebetLoading, setLinebetLoading] = useState(false);
  const [linebetTestEnabled, setLinebetTestEnabled] = useState(false);
  const [linebetTestUsed, setLinebetTestUsed] = useState(false);
  const [linebetCode, setLinebetCode] = useState<string | null>(null);
  const [linebetError, setLinebetError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void safeFetchJson<{ enabled: boolean }>('/api/linebet/status', undefined, 'تعذر فحص حالة ربط Linebet')
      .then((status) => { if (active) setLinebetTestEnabled(status.enabled); })
      .catch(() => { if (active) setLinebetTestEnabled(false); });
    setReport(null);
    setError(null);
    setLinebetCode(null);
    setLinebetError(null);

    const params = new URLSearchParams({ date: slipDate });
    void safeFetchJson<{ report: BettingSlipReport | null }>(
      `/api/betting-slip/saved?${params.toString()}`,
      undefined,
      'تعذر استرجاع ورقة الرهانات المحفوظة'
    )
      .then(async (result) => {
        if (!active) return;
        const savedHasSelections =
          (result.report?.selections?.length ?? 0) > 0 ||
          (result.report?.selections2?.length ?? 0) > 0;
        if (result.report && savedHasSelections) {
          setReport(result.report);
          return;
        }

        // No usable saved slip for this date: generate it automatically on page entry.
        setLoading(true);
        try {
          const generateParams = new URLSearchParams({ date: slipDate, refresh: 'true' });
          const generated = await safeFetchJson<BettingSlipReport>(
            `/api/betting-slip?${generateParams.toString()}`,
            undefined,
            'تعذر توليد ورقة الرهانات تلقائياً'
          );
          if (active) setReport(generated);
        } catch (err) {
          if (active) {
            setError(err instanceof Error ? err.message : 'تعذر إعداد ورقة اليوم تلقائياً');
          }
        } finally {
          if (active) setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'تعذر استرجاع الورقة المحفوظة');
        }
      });

    return () => {
      active = false;
    };
  }, [slipDate]);

  const handleCreateLinebetCode = async () => {
    setLinebetLoading(true);
    setLinebetError(null);
    setLinebetCode(null);
    try {
      const result = await safeFetchJson<{ code: string; verified: boolean }>(
        '/api/linebet/book',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ date: slipDate, slipNumber: activeSlip }),
        },
        'تعذر إنشاء كود Linebet'
      );
      if (!result.verified || !result.code) {
        throw new Error('تم رفض الكود لأن التحقق من تحميل القسيمة لم ينجح.');
      }
      setLinebetCode(result.code);
      setLinebetTestUsed(true);
    } catch (err) {
      setLinebetError(err instanceof Error ? err.message : 'وقع خطأ أثناء إنشاء كود Linebet.');
    } finally {
      setLinebetLoading(false);
    }
  };

  const handleGenerateSlip = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ date: slipDate });
      if (refresh) params.set('refresh', 'true');
      const data = await safeFetchJson<BettingSlipReport>(
        `/api/betting-slip?${params.toString()}`,
        undefined,
        'تعذر توليد ورقة الرهانات'
      );
      setReport(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالخادم لتوليد الورقة'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Date Selection + Generate & Regenerate Controls */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-50 flex items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>ورقة الرهانات التلقائية</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              يفرز النظام مباريات التاريخ المختار ويقارن الأسواق المتاحة والمدعومة من نموذج Poisson، مع حد أقصى مباراتين من كل دوري ومنع تكرار الفريق داخل الورقة. يستبعد المباريات التي بدأت أو بقي على انطلاقها أقل من 30 دقيقة.
            </p>
          </div>

          {/* Date Selection: Today, Tomorrow, Custom Date */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="اختيار تاريخ ورقة الرهانات"
              className="inline-flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl"
            >
              <button
                type="button"
                onClick={() => {
                  setSlipDate(todayIso);
                  setReport(null);
                  setError(null);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  slipDate === todayIso
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() => {
                  setSlipDate(tomorrowIso);
                  setReport(null);
                  setError(null);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  slipDate === tomorrowIso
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
                aria-label="تاريخ ورقة الرهانات"
                value={slipDate}
                onChange={(e) => {
                  if (e.target.value) {
                    setSlipDate(e.target.value);
                    setReport(null);
                    setError(null);
                  }
                }}
                className="min-h-[44px] bg-[#090D16] border border-slate-700/90 focus:border-emerald-400 focus:outline-none rounded-xl pr-9 pl-3 text-xs sm:text-sm text-slate-100 font-num cursor-pointer"
              />
            </label>
          </div>
        </div>

        {/* Generate & Regenerate Controls + Selected Date & Completed Count */}
        <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleGenerateSlip(false)}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2.5 transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>جاري تحليل المباريات وإعداد الورقة...</span>
                </>
              ) : (
                <span>صاوب ليا جوج أوراق، كل وحدة من 6 رهانات</span>
              )}
            </button>

            {report && !loading && (
              <button
                type="button"
                onClick={() => void handleGenerateSlip(true)}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>إعادة توليد الورقة</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300 font-num">
            <span>التاريخ: {report?.date ?? slipDate}</span>
            {report && (
              <>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="font-bold text-emerald-400">
                  الورقة {activeSlip}: {activeCount} / 6
                </span>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Error State */}
      {error && (
        <section
          role="alert"
          className="bg-red-950/30 border border-red-800/70 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div>
            <p className="text-sm font-bold text-red-300">تعذر توليد ورقة الرهانات</p>
            <p className="text-xs text-red-200/80 mt-0.5">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleGenerateSlip(true)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </section>
      )}

      {/* Initial Ready State */}
      {!report && !loading && !error && (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-6 sm:p-8 text-center space-y-2">
          <p className="text-base font-bold text-slate-100">جاري تجهيز ورقة الرهانات تلقائياً</p>
          <p className="text-xs sm:text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            النظام كيقلب تلقائياً على مباريات {slipDate} وكيحللها ويجهز أفضل الاختيارات. ما محتاج تضغط على حتى زر.
          </p>
        </section>
      )}

      {/* COMPLETED BETTING SLIP DISPLAY */}
      {report && !loading && (
        <div className="space-y-4">
          {/* Status / Completeness Header */}
          <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {activeCount === 6 ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0" aria-hidden="true" />
                )}
                <p className="text-sm font-bold text-slate-100">{report.statusMessage}</p>
              </div>
              <span className="text-sm font-bold font-num text-emerald-400">
                {activeCount} / 6 رهانات
              </span>
            </div>

            {report.aiStatus && report.aiStatus.available && (report.aiStatus.provider === 'groq' || report.aiStatus.provider === 'cloudflare' || report.aiStatus.provider === 'openrouter') && (
              <div
                role="status"
                className="bg-sky-950/25 border border-sky-700/50 rounded-xl px-3.5 py-2.5 text-xs text-sky-200 flex items-start gap-2"
              >
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    تم التحويل تلقائياً إلى محرك {report.aiStatus.provider === 'openrouter' ? 'OpenRouter' : report.aiStatus.provider === 'cloudflare' ? 'Cloudflare Workers AI' : 'Groq الاحتياطي'} ({report.aiStatus.modelName || 'AI'})
                  </p>
                  {report.aiStatus.fallbackReason && (
                    <p className="text-[11px] text-sky-200/80 mt-0.5">
                      سبب التحويل: {report.aiStatus.fallbackReason}
                    </p>
                  )}
                </div>
              </div>
            )}

            {report.aiStatus && !report.aiStatus.available && (
              <div
                role="status"
                className="bg-amber-950/25 border border-amber-700/50 rounded-xl px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    تحذير: تعذر التحليل عبر Gemini وGroq وCloudflare وOpenRouter — تم توليد هذه الورقة باستخدام نموذج Poisson الرياضي فقط
                  </p>
                  {report.aiStatus.errorMessage && (
                    <p className="text-[11px] text-amber-200/80 mt-0.5">
                      سبب التعذر ({report.aiStatus.errorCode || 'ERROR'}): {report.aiStatus.errorMessage}
                    </p>
                  )}
                </div>
              </div>
            )}

            {report.geminiUsage && (
              <div className="bg-[#090D16] border border-slate-800 rounded-xl px-3.5 py-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-200">
                    سجل المحركات واستهلاك الطلبات لهذه الورقة
                  </span>
                  <span
                    className={`font-num font-semibold ${
                      report.geminiUsage.callOutcome === 'success' ||
                      report.geminiUsage.callOutcome === 'cached_only'
                        ? 'text-emerald-400'
                        : report.geminiUsage.callOutcome === 'not_needed'
                          ? 'text-slate-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {report.geminiUsage.callOutcome === 'success'
                      ? report.geminiUsage.aiProviderUsed === 'openrouter'
                        ? 'نجح عبر OpenRouter (طلب مستقل لكل مباراة)'
                        : report.geminiUsage.aiProviderUsed === 'cloudflare'
                          ? 'نجح عبر Cloudflare Workers AI (طلب مستقل لكل مباراة)'
                        : report.geminiUsage.aiProviderUsed === 'groq'
                          ? 'نجح عبر Groq الاحتياطي (طلب مستقل لكل مباراة)'
                          : report.geminiUsage.aiProviderUsed === 'mixed'
                            ? 'نجح عبر أكثر من محرك، حسب الحصة المتاحة'
                            : 'نجح عبر Gemini بتحليل مستقل لكل مباراة'
                      : report.geminiUsage.callOutcome === 'cached_only'
                        ? 'مسترجع من الذاكرة المؤقتة (0 طلب)'
                        : report.geminiUsage.callOutcome === 'skipped_daily_quota'
                          ? 'توقّف وقائي (حد 429 اليومي)'
                          : report.geminiUsage.callOutcome === 'failed'
                            ? 'فشلت المحركات الاحتياطية (اعتماد Poisson فقط)'
                            : 'لم يلزم إرسال طلب'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 text-[11px]">
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">المحرك / المحركات المستخدمة</span>
                    <span className="font-num font-bold text-slate-100">
                      {report.geminiUsage.aiProviderUsed === 'openrouter'
                        ? 'OpenRouter (المحرك الرابع)'
                        : report.geminiUsage.aiProviderUsed === 'cloudflare'
                          ? 'Cloudflare Workers AI (المحرك الثالث)'
                        : report.geminiUsage.aiProviderUsed === 'groq'
                          ? 'Groq (احتياطي)'
                        : report.geminiUsage.aiProviderUsed === 'gemini'
                          ? 'Gemini (أساسي)'
                          : report.geminiUsage.aiProviderUsed === 'mixed'
                            ? 'محركات متعددة حسب الحصة'
                            : report.geminiUsage.aiProviderUsed === 'cache'
                              ? 'الكاش المحفوظ'
                              : 'Poisson فقط'}
                    </span>
                  </div>
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">طلبات Gemini (الورقة)</span>
                    <span className="font-num font-bold text-slate-100">
                      {report.geminiUsage.geminiApiCallsMade}
                    </span>
                  </div>
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">طلبات Groq (الورقة)</span>
                    <span className="font-num font-bold text-sky-300">
                      {report.geminiUsage.groqApiCallsMade ?? 0}
                    </span>
                  </div>
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">طلبات Cloudflare Workers AI (الورقة)</span>
                    <span className="font-num font-bold text-violet-300">
                      {report.geminiUsage.cloudflareApiCallsMade ?? 0}
                    </span>
                  </div>
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">طلبات OpenRouter (الورقة)</span>
                    <span className="font-num font-bold text-amber-300">
                      {report.geminiUsage.openrouterApiCallsMade ?? 0}
                    </span>
                  </div>
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">مباريات الكاش / التحليل المستقل</span>
                    <span className="font-num font-bold text-slate-100">
                      {report.geminiUsage.cacheHitsCount} كاش · {report.geminiUsage.sentInBatchCount} مباراة
                    </span>
                  </div>
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">جلسة Gemini / Groq / Cloudflare Workers AI</span>
                    <span className="font-num font-bold text-slate-100">
                      {report.geminiUsage.sessionStats.totalApiCalls} G ·{' '}
                      {report.geminiUsage.sessionStats.groqTotalApiCalls ?? 0} Q · {report.geminiUsage.sessionStats.cloudflareTotalApiCalls ?? 0} S
                    </span>
                  </div>
                  <div className="bg-[#111827] border border-slate-800/80 rounded-lg px-2.5 py-1.5">
                    <span className="text-slate-400 block">إجمالي وفورات الكاش</span>
                    <span className="font-num font-bold text-emerald-400">
                      {report.geminiUsage.sessionStats.cacheHitsSaved}
                    </span>
                  </div>
                </div>

                {report.geminiUsage.fallbackReason && (
                  <p className="text-[11px] text-sky-300/90 leading-relaxed">
                    سبب التحويل من Gemini إلى Groq: {report.geminiUsage.fallbackReason}
                  </p>
                )}

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {report.geminiUsage.callMessage}
                </p>
              </div>
            )}

            {activeCount < 6 && report.exclusionReasonsSummary.length > 0 && (
              <div className="pt-3 border-t border-slate-800/80 space-y-1.5 text-xs">
                <p className="font-semibold text-amber-300">
                  سبب عدم اكتمال 6 مباريات (دون فرض توقعات ضعيفة):
                </p>
                <ul className="space-y-1 text-slate-300 pr-4 list-disc">
                  {report.exclusionReasonsSummary.slice(0, 4).map((item) => (
                    <li key={item.reason}>
                      {item.reason} (<span className="font-num font-semibold">{item.count}</span>)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section className="grid grid-cols-2 gap-3" aria-label="اختيار ورقة الرهانات">
            {[1, 2].map((slipNumber) => {
              const count = slipNumber === 1 ? report.selectedCount : (report.selectedCount2 ?? 0);
              const selected = activeSlip === slipNumber;
              return (
                <button
                  key={slipNumber}
                  type="button"
                  onClick={() => { setActiveSlip(slipNumber as 1 | 2); setLinebetCode(null); setLinebetError(null); }}
                  aria-pressed={selected}
                  className={`min-h-[58px] rounded-xl border px-4 py-3 text-right transition-colors cursor-pointer ${
                    selected
                      ? 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                      : 'bg-[#111827] border-slate-800 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <span className="block text-sm font-bold">الورقة {slipNumber}</span>
                  <span className="block text-xs mt-1 font-num">{count} / 6 مباريات</span>
                </button>
              );
            })}
          </section>
          <p className="text-[11px] text-slate-400 text-center">
            كل ورقة تعتمد مباريات مختلفة عن الأخرى. لا يتكرر نفس رهان المباراة بين الورقتين، ولا يتكرر الفريق داخل الورقة الواحدة، مع حد أقصى مباراتين من الدوري نفسه.
          </p>

          <section className="bg-[#111827] border border-emerald-500/25 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <div>
              <p className="text-sm font-bold text-slate-100">احتمال نجاح الورقة كاملة</p>
              <p className="text-[11px] text-slate-400">تقدير نظري، ماشي ضمان. يفترض استقلال نتائج الاختيارات.</p>
            </div>
            <p className="text-xl font-bold font-num text-emerald-400">
              {(activeSlip === 1 ? report.combinedProbabilityPct : report.combinedProbabilityPct2) === null ||
              (activeSlip === 1 ? report.combinedProbabilityPct : report.combinedProbabilityPct2) === undefined
                ? 'غير متاح: الورقة ناقصة'
                : `${(activeSlip === 1 ? report.combinedProbabilityPct : report.combinedProbabilityPct2)?.toFixed(2)}%`}
            </p>
          </section>

          <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <TicketCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  كود قسيمة Linebet
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  ينشئ كوداً من اختيارات الورقة المحفوظة، ولا يضع أي رهان أو مبلغ.
                </p>
              </div>
              <button
                type="button"
                disabled={!linebetTestEnabled || linebetTestUsed || linebetLoading || activeCount !== 6}
                onClick={() => void handleCreateLinebetCode()}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                {linebetLoading ? 'جاري إنشاء الكود والتحقق...' : linebetTestUsed ? 'تم إنشاء كود الاختبار' : linebetTestEnabled ? 'إنشاء كود اختبار واحد' : 'الربط متوقف مؤقتاً'}
              </button>
            </div>
            {linebetError && (
              <p role="alert" className="text-xs text-red-300">{linebetError}</p>
            )}
            {linebetCode && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 bg-[#090D16] border border-emerald-500/30 rounded-xl p-3">
                <code className="font-num text-lg font-bold text-emerald-300 break-all flex-1">{linebetCode}</code>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(linebetCode)}
                  className="min-h-[40px] px-3 rounded-lg border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  نسخ الكود
                </button>
              </div>
            )}
            {activeCount !== 6 && (
              <p className="text-[11px] text-amber-300">خاص الورقة تكون مكتملة من 6 اختيارات قبل إنشاء الكود.</p>
            )}
          </section>

          {/* Direct Final Predictions Slip */}
          {activeSelections.length > 0 && (
            <section
              aria-label="الورقة النهائية للرهانات"
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
            >
              {activeSelections.map((sel) => (
                <article
                  key={sel.eventId}
                  className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4"
                >
                  {/* Top Meta: Rank, League, Kickoff */}
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-num font-bold text-emerald-400 shrink-0">
                        #{sel.rank}
                      </span>
                      <span className="font-semibold text-slate-200 truncate">
                        {sel.competitionNameAr}
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-slate-400 shrink-0">{sel.countryAr}</span>
                    </div>
                    <span className="font-num font-semibold text-slate-300 shrink-0">
                      {formatKickoffTimeAr(sel.date)}
                    </span>
                  </div>

                  {/* Match Name + Logos */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TeamLogo logo={sel.homeLogo} name={sel.homeTeamNameAr} size="sm" />
                        <span className="text-sm sm:text-base font-bold text-slate-50 truncate">
                          {sel.homeTeamNameAr}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TeamLogo logo={sel.awayLogo} name={sel.awayTeamNameAr} size="sm" />
                        <span className="text-sm sm:text-base font-bold text-slate-50 truncate">
                          {sel.awayTeamNameAr}
                        </span>
                      </div>

                    </div>

                    {/* Selected Market + Model Probability */}
                    <div className="bg-[#090D16] border border-emerald-500/35 rounded-xl px-3.5 py-2.5 text-left shrink-0 space-y-0.5">
                      <p className="text-[11px] text-slate-400">
                        {sel.aiPowered
                          ? sel.aiProvider === 'groq'
                            ? 'توقع Groq الاحتياطي + Poisson'
                            : 'توقع Gemini AI + Poisson'
                          : 'توقع نموذج Poisson فقط'}
                      </p>
                      <p className="text-xs sm:text-sm font-bold text-emerald-400 whitespace-nowrap">
                        {sel.marketLabelAr}
                      </p>
                      <p className="text-lg sm:text-xl font-bold text-slate-50 font-num">
                        {sel.poissonProbPct}%
                      </p>
                    </div>
                  </div>

                  {/* Short AI Explanation + Data Confidence + Link to Detailed Analysis */}
                  <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {sel.shortExplanationAr}
                    </p>
                    <div className="flex items-center justify-between gap-3 text-[11px]">
                      <span className="text-slate-400 font-num">
                        ثقة البيانات:{' '}
                        <span
                          className={`font-semibold ${
                            (sel.dataConfidenceScore ?? sel.dataQualityScore) >= 72
                              ? 'text-emerald-400'
                              : (sel.dataConfidenceScore ?? sel.dataQualityScore) >= 48
                                ? 'text-amber-300'
                                : 'text-red-400'
                          }`}
                        >
                          {sel.dataConfidenceLabel ?? 'متوسطة'} ({sel.dataConfidenceScore ?? sel.dataQualityScore}%)
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenMatchAnalysis(sel.rawDailyMatch)}
                        className="font-semibold text-slate-300 hover:text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        <span>التحليل</span>
                        <ArrowUpLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </section>
          )}
          {activeSelections.length === 0 && (
            <section className="bg-[#111827] border border-amber-800/50 rounded-2xl p-6 text-center">
              <p className="text-sm font-bold text-amber-200">الورقة {activeSlip} غير مكتملة أو لا توجد اختيارات مؤهلة</p>
              <p className="text-xs text-slate-400 mt-1">لم يفرض النظام رهانات إضافية ضعيفة لإكمال العدد إلى 6.</p>
            </section>
          )}

          <p className="text-[11px] text-slate-500 text-center px-2">
            {report.methodologyNote}
          </p>
        </div>
      )}
    </div>
  );
}
