import { BrainCircuit, CircleHelp, ShieldCheck, Target } from 'lucide-react';
import type { DailyMatchItem } from '../shared/types.ts';
import { indexMarketForecastRecords, matchesMarketForecastFixture } from '../shared/marketIntelligence.ts';

interface MarketIntelligencePageProps {
  fixtures: DailyMatchItem[];
  forecastRecords?: unknown;
  excludedEventIds?: string[];
  scheduleRevisionLedgerAvailable?: boolean | null;
  loading?: boolean;
  loadError?: string | null;
}

const EXCLUDED_FIXTURE_STATUS = /\b(postponed|postponement|rescheduled|reschedule|delayed|cancelled|canceled|abandoned|suspended|ppd|pst|tbd)\b|مؤجل|تأجيل|تأجل|تغيّر الموعد|تغير الموعد|ملغاة|ملغي|إلغاء|موقوف/i;

function isEligibleUpcomingFixture(match: DailyMatchItem): boolean {
  const kickoffMs = Date.parse(match.date);
  if (match.statusState !== 'pre' || !match.verifiedTeamsData) return false;
  if (!Number.isFinite(kickoffMs)) return false;
  if (EXCLUDED_FIXTURE_STATUS.test(match.statusText || '')) return false;
  return true;
}

export function MarketIntelligencePage({ fixtures, forecastRecords, excludedEventIds = [], scheduleRevisionLedgerAvailable = null, loading = false, loadError = null }: MarketIntelligencePageProps) {
  const permanentlyExcluded = new Set(excludedEventIds);
  const forecastsByEvent = indexMarketForecastRecords(forecastRecords);
  const upcoming = fixtures.filter((match) => {
    if (scheduleRevisionLedgerAvailable !== true) return false;
    if (!isEligibleUpcomingFixture(match) || permanentlyExcluded.has(match.eventId)) return false;
    const savedForecast = forecastsByEvent.get(match.eventId);
    if (!savedForecast) return true;
    // A changed kickoff or team identity invalidates the fixture; never show it as a fresh pick.
    return matchesMarketForecastFixture(savedForecast, match);
  });
  const matchedForecastCount = upcoming.filter((match) => forecastsByEvent.has(match.eventId)).length;
  return (
    <section dir="rtl" className="space-y-5">
      <div className="rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-cyan-950/35 via-[#111827] to-[#111827] p-5 sm:p-7">
        <div className="flex items-start gap-3">
          <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/10 p-3 text-cyan-300">
            <BrainCircuit className="h-7 w-7" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-wide text-cyan-300">محرك توقع مستقل</p>
            <h1 className="mt-1 text-xl sm:text-2xl font-extrabold text-white">ذكاء الأسواق</h1>
            <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-300">
              Simo Kora Intelligence يختار أفضل سوق مؤهل لكل مباراة، أو يمتنع عن الاختيار عندما لا تتوفر أدلة كافية.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <Target className="h-5 w-5 text-cyan-300" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-bold text-slate-100">اختيار سوق واحد</h2>
          <p className="mt-1 text-xs leading-6 text-slate-400">يعرض أفضل اختيار مؤهل للمباراة، دون فرض سوق ثابت على جميع المباريات.</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <ShieldCheck className="h-5 w-5 text-emerald-300" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-bold text-slate-100">استقلال تام</h2>
          <p className="mt-1 text-xs leading-6 text-slate-400">حسابات التوقع المستقل لا تستدعي Poisson الأصلي ولا تغيّر توقعاته أو كوبوناته. قائمة المباريات فقط مشتركة من مصدر fixtures العام.</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <CircleHelp className="h-5 w-5 text-amber-300" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-bold text-slate-100">الامتناع عند الشك</h2>
          <p className="mt-1 text-xs leading-6 text-slate-400">إذا لم يجتز السوق شروط التأهيل، لن يعرضه كتوصية.</p>
        </div>
      </div>


      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-white">المباريات القادمة المتاحة</h2>
          <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-300">{upcoming.length} مباراة</span>
        </div>
        {loading ? (
          <div role="status" className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center text-sm text-slate-400">جاري تحميل مباريات اليوم...</div>
        ) : loadError ? (
          <div role="alert" className="rounded-xl border border-rose-500/20 bg-[#111827] p-5 text-center text-sm text-rose-200">تعذر تحميل مباريات اليوم: {loadError}</div>
        ) : scheduleRevisionLedgerAvailable !== true ? (
          <div className="rounded-xl border border-amber-500/20 bg-[#111827] p-5 text-center text-sm text-amber-200">تم إخفاء المباريات مؤقتاً حتى نتحقق من سجل تغييرات المواعيد، حتى لا نعيد إدخال مباراة مستبعدة.</div>
        ) : upcoming.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center text-sm text-slate-400">لا توجد حالياً مباريات قادمة موثقة في قائمة اليوم.</div>
        ) : (
          <div className="grid gap-2">
            {upcoming.map((match) => {
              const forecast = forecastsByEvent.get(match.eventId);
              const forecastMatchesFixture = Boolean(forecast && matchesMarketForecastFixture(forecast, match));
              const armA = forecast ? forecast.arm_a ?? {
                status: forecast.status,
                selected_market: forecast.selected_market,
                selected_probability: forecast.selected_probability,
              } : undefined;
              const armB = forecast?.arm_b;
              return (
              <article key={match.eventId} className="rounded-xl border border-slate-800 bg-[#111827] p-3 sm:p-4">
                <div className="flex items-center justify-between gap-3 text-[11px] text-slate-400">
                  <span className="truncate">{match.competitionNameAr || match.competitionNameEn}</span>
                  <time className="shrink-0 font-num">{new Date(match.date).toLocaleString('ar-MA', { dateStyle: 'medium', timeStyle: 'short' })}</time>
                </div>
                <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
                  <span className="text-sm font-bold text-slate-100">{match.homeTeamNameAr || match.homeTeamNameEn}</span>
                  <span className="text-xs font-bold text-slate-500">VS</span>
                  <span className="text-sm font-bold text-slate-100">{match.awayTeamNameAr || match.awayTeamNameEn}</span>
                </div>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {forecastMatchesFixture && armA ? (
                    <>
                      <span className={`rounded-full border px-3 py-1.5 text-xs font-bold ${armA.status === 'selected' ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200' : 'border-slate-600 bg-slate-800 text-slate-300'}`}>
                        A الأساسي · {armA.status === 'selected' ? `${armA.selected_market} · ${(armA.selected_probability! * 100).toFixed(1)}%` : 'امتنع'}
                      </span>
                      {armB ? (
                        <span className={`rounded-full border px-3 py-1.5 text-xs font-bold ${armB.status === 'selected' ? 'border-cyan-500/25 bg-cyan-500/10 text-cyan-200' : 'border-slate-600 bg-slate-800 text-slate-300'}`}>
                          B المحافظ · {armB.status === 'selected' ? `${armB.selected_market} · ${(armB.selected_probability! * 100).toFixed(1)}%` : 'امتنع'}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200">في انتظار سجل توقع مستقل موثّق</span>
                  )}
                </div>
              </article>
              );
            })}
          </div>
        )}
      </section>

      <div className="rounded-2xl border border-dashed border-slate-700 bg-[#0d1421] p-6 sm:p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-slate-300">
          <BrainCircuit className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-bold text-white">{scheduleRevisionLedgerAvailable !== true ? 'سجل استبعادات المواعيد غير متاح' : matchedForecastCount > 0 ? 'سجل التوقعات المستقلة' : 'المحرك قيد الربط المستقل'}</h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-slate-400">
          {scheduleRevisionLedgerAvailable !== true
            ? 'تعذر التحقق من سجل تغييرات المواعيد. لذلك أخفينا المباريات مؤقتاً، ولن نعرض أي مباراة حتى نتأكد أنها لم تُستبعد سابقاً.'
            : matchedForecastCount > 0
              ? `تم التحقق من ${matchedForecastCount} سجل توقع مطابق لمعرّف المباراة والموعد والفريقين. السجلات المخالفة أو التي لا تجتاز شرط الست ساعات أو شرط منع الأودز لا تظهر هنا.`
              : 'المباريات المعروضة من المصدر العام وليست توقعات. سجل التوقعات القديم لا يُستخدم هنا لأنه تابع لمحرك سابق. المحرك المستقل الجديد لم يُربط بعد بمسار توقعات مباشر.'}
        </p>
        <p className="mt-4 inline-flex items-center rounded-full border border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200">
          {scheduleRevisionLedgerAvailable !== true ? 'المباريات مخفية حتى التحقق من الاستبعادات' : matchedForecastCount > 0 ? 'عرض سجلات موثّقة فقط، وليس تفعيل إنتاجي' : 'غير مفعّل للتوقعات المباشرة'}
        </p>
      </div>
    </section>
  );
}
