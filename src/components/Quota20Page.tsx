import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calendar, Check, Copy, Loader2, RefreshCw, Target } from 'lucide-react';
import { getIsoDateOffset } from '../shared/favoritesAndPrefs.ts';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import type { Quota20Report } from '../shared/quota20.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface Quota20PageProps {
  initialDate: string;
  showEnglishNames: boolean;
}

function formatKickoff(date: string): string {
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime())) return 'موعد غير متاح';
  return new Intl.DateTimeFormat('ar-MA', {
    timeZone: 'Africa/Casablanca',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

export function Quota20Page({ initialDate, showEnglishNames }: Quota20PageProps) {
  const todayIso = useMemo(() => getIsoDateOffset(0), []);
  const tomorrowIso = useMemo(() => getIsoDateOffset(1), []);
  const [date, setDate] = useState(initialDate || todayIso);
  const [report, setReport] = useState<Quota20Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<'quota20' | 'available'>('quota20');
  const displayedSelections = view === 'available'
    ? report?.availableSelections ?? []
    : report?.selections ?? [];

  const loadReport = async (refresh = false) => {
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      if (!refresh) {
        const saved = await safeFetchJson<{ report: Quota20Report | null }>(
          `/api/quota20/saved?date=${encodeURIComponent(date)}`,
          undefined,
          'تعذر استرجاع ورقة الكوطا 20 المحفوظة'
        );
        if (saved.report) {
          setReport(saved.report);
          setLoading(false);
          return;
        }
      }
      const params = new URLSearchParams({ date });
      if (refresh) params.set('refresh', 'true');
      const generated = await safeFetchJson<Quota20Report>(
        `/api/quota20?${params.toString()}`,
        undefined,
        'تعذر إعداد ورقة الكوطا 20'
      );
      setReport(generated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم لإعداد الورقة');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setReport(null);
    void loadReport(false);
    // loadReport is intentionally keyed to the selected date only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  const handleCopy = async () => {
    if (!report || !displayedSelections.length) return;
    const lines = [
      `${view === 'available' ? 'المباريات المتاحة اليوم' : 'ورقة الكوطا 20'} | ${report.date}`,
      ...displayedSelections.map((pick, index) =>
        `${index + 1}. ${pick.competitionNameAr} | ${pick.homeTeamNameAr} × ${pick.awayTeamNameAr} | ${pick.marketLabelAr} | Poisson ${pick.poissonProbPct}% | Odds ${pick.decimalOdds.toFixed(2)} (${pick.bookmakerName})`
      ),
      ...(view === 'quota20' ? [`الكوطا الإجمالية: ${report.totalOdds.toFixed(2)}`] : []),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
    } catch {
      setError('تعذر نسخ الورقة. يمكنك نسخ الاختيارات يدوياً.');
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-emerald-700/50 bg-[#111827] p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-xl sm:text-2xl font-bold text-slate-50">
              <Target className="h-6 w-6 text-emerald-400" aria-hidden="true" />
              <span>{view === 'available' ? '⚽ المباريات المتاحة للعب' : '🎯 ورقة الكوطا 20'}</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              {view === 'available'
                ? 'جميع اختيارات اليوم التي تجاوزت شرط Poisson وتتوفر لها كوطات حقيقية مطابقة، حتى إذا لم تصل الورقة إلى 20.'
                : 'اختيار واحد فقط لكل مباراة، ثم تجميع الكوطات الحقيقية للوصول إلى 20.00 تقريباً.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDate(todayIso)}
              className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold ${date === todayIso ? 'bg-emerald-400 text-slate-950' : 'border border-slate-700 text-slate-300'}`}
            >اليوم</button>
            <button
              type="button"
              onClick={() => setDate(tomorrowIso)}
              className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold ${date === tomorrowIso ? 'bg-emerald-400 text-slate-950' : 'border border-slate-700 text-slate-300'}`}
            >غداً</button>
            <label className="relative">
              <span className="sr-only">اختيار التاريخ</span>
              <Calendar className="pointer-events-none absolute right-2.5 top-3 h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                type="date"
                value={date}
                onChange={(event) => event.target.value && setDate(event.target.value)}
                className="min-h-[40px] rounded-lg border border-slate-700 bg-[#090D16] py-2 pl-2 pr-8 text-xs text-slate-100"
              />
            </label>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <div className="flex items-center gap-3">
            <div>
              <p className="text-[11px] text-slate-400">{view === 'available' ? 'المباريات المتاحة' : 'الكوطا الإجمالية'}</p>
              <p className="font-num text-3xl font-black text-emerald-400">{view === 'available' ? (report?.availableSelections?.length ?? 0) : (report?.totalOdds.toFixed(2) ?? '—')}</p>
            </div>
            <div className="border-r border-slate-700 pr-3">
              <p className="text-[11px] text-slate-400">{view === 'available' ? 'شرط Poisson' : 'عدد المباريات'}</p>
              <p className="font-num text-xl font-bold text-slate-100">{view === 'available' ? '≥ 75%' : (report?.selectionCount ?? '—')}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadReport(true)}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-700 bg-[#090D16] px-3.5 text-xs font-semibold text-slate-200 disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4 text-emerald-400" />}
              تحديث المباريات
            </button>
            <button
              type="button"
              disabled={!displayedSelections.length}
              onClick={() => void handleCopy()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-400 px-3.5 text-xs font-bold text-slate-950 disabled:opacity-40"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'تم النسخ' : 'نسخ الورقة'}
            </button>
          </div>
        </div>
      </section>

      {error && (
        <section role="alert" className="rounded-xl border border-red-800/70 bg-red-950/30 p-4 text-sm text-red-200">
          {error}
        </section>
      )}

      {loading && !report && (
        <section className="rounded-2xl border border-slate-800 bg-[#111827] p-8 text-center text-sm text-slate-300">
          <Loader2 className="mx-auto mb-3 h-6 w-6 animate-spin text-emerald-400" />
          كنحللو المباريات وكنتحققو من الكوطات الحقيقية...
        </section>
      )}

      {report && (
        <>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-[#111827] p-1">
            <button type="button" onClick={() => setView('quota20')} className={`min-h-[42px] rounded-lg px-3 text-xs font-bold ${view === 'quota20' ? 'bg-emerald-400 text-slate-950' : 'text-slate-300'}`}>
              🎯 ورقة الكوطا 20
            </button>
            <button type="button" onClick={() => setView('available')} className={`min-h-[42px] rounded-lg px-3 text-xs font-bold ${view === 'available' ? 'bg-emerald-400 text-slate-950' : 'text-slate-300'}`}>
              ⚽ المباريات المتاحة ({report.availableSelections?.length ?? 0})
            </button>
          </div>

          {view === 'quota20' ? (
            <section className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${report.targetReached ? 'border-emerald-700/60 bg-emerald-950/20 text-emerald-200' : 'border-amber-700/60 bg-amber-950/20 text-amber-100'}`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{report.statusMessage}</p>
            </section>
          ) : (
            <section className="rounded-xl border border-emerald-800/60 bg-emerald-950/20 p-3 text-xs text-emerald-200">
              هادي جميع الاختيارات المتاحة اليوم التي حققت شرط Poisson وتتوفر لها كوطات حقيقية مطابقة. ما كاين لا حشو ولا شرط الوصول إلى 20.00.
            </section>
          )}

          {displayedSelections.length > 0 ? (
            <section className="space-y-3">
              {displayedSelections.map((pick, index) => (
                <article key={pick.eventId} className="rounded-2xl border border-slate-800 bg-[#111827] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">{index + 1}. {pick.competitionNameAr}</span>
                    <span className="text-[11px] text-slate-500">{formatKickoff(pick.date)}</span>
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <TeamLogo logo={pick.homeLogo} name={pick.homeTeamNameAr} />
                      <span className="truncate text-sm font-bold text-slate-100">{showEnglishNames ? pick.homeTeamNameEn : pick.homeTeamNameAr}</span>
                    </div>
                    <span className="text-xs font-bold text-slate-500">VS</span>
                    <div className="flex min-w-0 items-center justify-end gap-2">
                      <span className="truncate text-right text-sm font-bold text-slate-100">{showEnglishNames ? pick.awayTeamNameEn : pick.awayTeamNameAr}</span>
                      <TeamLogo logo={pick.awayLogo} name={pick.awayTeamNameAr} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3">
                    <div>
                      <p className="text-[10px] text-slate-400">الاختيار الوحيد لهذه المباراة</p>
                      <p className="text-sm font-bold text-emerald-300">{pick.marketLabelAr}</p>
                    </div>
                    <div className="flex items-center gap-4 text-right">
                      <div>
                        <p className="text-[10px] text-slate-400">Poisson</p>
                        <p className="font-num text-lg font-bold text-emerald-300">{pick.poissonProbPct.toFixed(1)}%</p>
                      </div>
                      {pick.aiReview && (
                        <div>
                          <p className="text-[10px] text-slate-400">مراجعة AI</p>
                          <p className="font-num text-lg font-bold text-green-300">{pick.aiReview.aiProbabilityPct.toFixed(1)}%</p>
                        </div>
                      )}
                      <div>
                        <p className="text-[10px] text-slate-400">الكوطا</p>
                        <p className="font-num text-lg font-bold text-slate-100">{pick.decimalOdds.toFixed(2)}</p>
                        <p className="max-w-[110px] truncate text-[9px] text-slate-500">{pick.bookmakerName}</p>
                      </div>
                    </div>
                  </div>
                  {pick.aiReview && (
                    <p className="rounded-lg border border-green-900/60 bg-green-950/20 p-2 text-xs text-green-200">
                      {pick.aiReview.verdict === 'supports' ? 'يدعم الاختيار' : pick.aiReview.verdict === 'caution' ? 'حذر' : 'لا يدعم الاختيار'}
                      {' · ثقة AI '}{pick.aiReview.confidencePct}%
                      {' · '}{pick.aiReview.explanationAr}
                    </p>
                  )}
                </article>
              ))}
            </section>
          ) : (
            <section className="rounded-2xl border border-slate-800 bg-[#111827] p-6 text-center text-sm text-slate-300">
              {view === 'available'
                ? 'ما كايناش حالياً مباريات كتجمع بين شرط Poisson (75% أو أكثر) وكوطة حقيقية مطابقة.'
                : 'ما لقيناش مجموعة مؤهلة توصل لكوطا قريبة من 20.00. تقدر تشوف الاختيارات الفردية المتاحة من تبويب المباريات المتاحة.'}
            </section>
          )}

          {view === 'quota20' && report.aiReview && (
            <p className="text-[11px] leading-relaxed text-green-300/90">
              {report.aiReview.status === 'reviewed'
                ? `مراجعة AI جماعية: ${report.aiReview.provider} · ${report.aiReview.modelName ?? 'الموديل غير محدد'} · طلب واحد للورقة.`
                : report.aiReview.status === 'unavailable'
                  ? `مراجعة AI غير متاحة حالياً، الورقة باقية باحتمالات Poisson فقط. ${report.aiReview.errorMessage ?? ''}`
                  : 'لا توجد اختيارات تستدعي مراجعة AI.'}
            </p>
          )}
          <p className="text-[11px] leading-relaxed text-slate-500">{report.methodologyNote}</p>
          <p className="text-[11px] leading-relaxed text-amber-300/80">
            احتمالات Poisson تقديرية وليست ضماناً للفوز. احتمال نجاح الورقة الكاملة أقل من احتمال كل اختيار منفرداً.
          </p>
        </>
      )}
    </div>
  );
}
