import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronLeft,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { UserPreferences } from '../shared/favoritesAndPrefs.ts';
import { MarketEngineSettings } from './MarketEngineSettings.tsx';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import type { GeminiConnectionCheck, GroqConnectionCheck } from '../shared/types.ts';

interface SettingsPageProps {
  preferences: UserPreferences;
  onUpdatePreferences: (next: UserPreferences) => void;
  favoritesCount: number;
  onClearFavorites: () => void;
  onOpenDailyTop4: () => void;
  onOpenBacktest: () => void;
}

export function SettingsPage({
  preferences,
  onUpdatePreferences,
  favoritesCount,
  onClearFavorites,
  onOpenDailyTop4,
  onOpenBacktest,
}: SettingsPageProps) {
  const [geminiStatus, setGeminiStatus] = useState<GeminiConnectionCheck | null>(null);
  const [testingGemini, setTestingGemini] = useState<boolean>(false);
  const [geminiFetchError, setGeminiFetchError] = useState<string | null>(null);

  const [groqStatus, setGroqStatus] = useState<GroqConnectionCheck | null>(null);
  const [testingGroq, setTestingGroq] = useState<boolean>(false);
  const [groqFetchError, setGroqFetchError] = useState<string | null>(null);

  const [cloudflareStatus, setcloudflareStatus] = useState<GroqConnectionCheck | null>(null);
  const [testingcloudflare, setTestingcloudflare] = useState<boolean>(false);

  const runGeminiConnectionTest = useCallback(async (refresh: boolean) => {
    setTestingGemini(true);
    setGeminiFetchError(null);
    try {
      const url = refresh ? '/api/gemini-status?refresh=true' : '/api/gemini-status';
      const status = await safeFetchJson<GeminiConnectionCheck>(
        url,
        undefined,
        'تعذر التحقق من اتصال محرك Gemini AI'
      );
      setGeminiStatus(status);
    } catch (err) {
      setGeminiFetchError(
        err instanceof Error ? err.message : 'تعذر فحص حالة الاتصال بالخادم'
      );
    } finally {
      setTestingGemini(false);
    }
  }, []);

  const runGroqConnectionTest = useCallback(async (refresh: boolean) => {
    setTestingGroq(true);
    setGroqFetchError(null);
    try {
      const url = refresh ? '/api/groq-status?refresh=true' : '/api/groq-status';
      const status = await safeFetchJson<GroqConnectionCheck>(
        url,
        undefined,
        'تعذر التحقق من اتصال محرك Groq الاحتياطي'
      );
      setGroqStatus(status);
    } catch (err) {
      setGroqFetchError(
        err instanceof Error ? err.message : 'تعذر فحص حالة اتصال Groq بالخادم'
      );
    } finally {
      setTestingGroq(false);
    }
  }, []);

  const runcloudflareConnectionTest = useCallback(async (refresh: boolean) => {
    setTestingcloudflare(true);
    try {
      const url = refresh ? '/api/cloudflare-status?refresh=true' : '/api/cloudflare-status';
      const status = await safeFetchJson<GroqConnectionCheck>(
        url,
        undefined,
        'تعذر التحقق من اتصال محرك Cloudflare Workers AI'
      );
      setcloudflareStatus(status);
    } catch (err) {
      setcloudflareStatus({
        configured: false,
        connected: false,
        model: '@cf/google/gemma-4-26b-a4b-it',
        quotaBlocked: false,
        latencyMs: null,
        errorMessage: err instanceof Error ? err.message : 'تعذر فحص اتصال Cloudflare Workers AI',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setTestingcloudflare(false);
    }
  }, []);

  useEffect(() => {
    void runGeminiConnectionTest(false);
    void runGroqConnectionTest(false);
    void runcloudflareConnectionTest(false);
  }, [runGeminiConnectionTest, runGroqConnectionTest, runcloudflareConnectionTest]);

  const runAllProviderTests = useCallback(async () => {
    await Promise.all([
      runGeminiConnectionTest(true),
      runGroqConnectionTest(true),
      runcloudflareConnectionTest(true),
    ]);
  }, [runGeminiConnectionTest, runGroqConnectionTest, runcloudflareConnectionTest]);


  const checkedTimeLabel = (() => {
    if (!geminiStatus?.checkedAt) return null;
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(geminiStatus.checkedAt));
    } catch {
      return geminiStatus.checkedAt;
    }
  })();

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-1">
        <h1 className="text-xl sm:text-2xl font-bold text-slate-50">الإعدادات والأدوات</h1>
        <p className="text-xs sm:text-sm text-slate-400">
          تخصيص عرض المباريات والتحليل وفحص اتصال محرك Gemini والوصول إلى أدوات التقييم المحفوظة.
        </p>
      </section>

      <MarketEngineSettings />

      {/* Gemini API Connection Diagnostics & Live Test */}
      <section
        aria-label="فحص اتصال محرك Gemini AI"
        className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-emerald-400 flex items-center gap-2">
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>حالة محركات الذكاء الاصطناعي (Gemini + Groq + cloudflare)</span>
            </h2>
            <p className="text-xs text-slate-400">
              يتحقق الخادم مباشرةً من جاهزية <span dir="ltr">GEMINI_KEY</span> (الأساسي) و{' '}
              <span dir="ltr">GROQ_API_KEY</span> (الاحتياطي عند الفشل أو 429) من إعدادات الخادم (Secrets) دون كشفهما للواجهة الأمامية.
              {geminiStatus?.keySource ? (
                <>
                  {' '}
                  · متغير Gemini: <strong dir="ltr" className="text-slate-200">{geminiStatus.keySource}</strong>
                </>
              ) : null}
              {geminiStatus ? (
                <>
                  {' '}
                  · Groq:{' '}
                  <strong className={geminiStatus.groqConfigured ? 'text-sky-300' : 'text-amber-300'}>
                    {geminiStatus.groqConfigured ? `مهيأ (${geminiStatus.groqModel})` : 'غير مهيأ في Secrets'}
                  </strong>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={testingGemini || testingGroq || testingcloudflare}
              onClick={() => void runAllProviderTests()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
            >
              {(testingGemini || testingGroq || testingcloudflare) ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>جارٍ فحص المحركات الثلاثة...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>فحص جميع محركات الذكاء الاصطناعي</span>
                </>
              )}
            </button>
            <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={testingGemini}
              onClick={() => void runGeminiConnectionTest(true)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              {testingGemini ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>جارٍ اختبار Gemini...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>اختبار Gemini</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={testingGroq}
              onClick={() => void runGroqConnectionTest(true)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              {testingGroq ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>جارٍ اختبار Groq...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>اختبار اتصال Groq</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={testingcloudflare}
              onClick={() => void runcloudflareConnectionTest(true)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-400 hover:bg-violet-300 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              {testingcloudflare ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-4 h-4" aria-hidden="true" />}
              <span>اختبار cloudflare</span>
            </button>
            </div>
          </div>
        </div>

        {/* Live Groq Fallback Connection Test Result */}
        {groqFetchError && (
          <div
            role="alert"
            className="bg-red-950/30 border border-red-800/70 rounded-xl p-3.5 text-xs text-red-200 flex items-start gap-2.5"
          >
            <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold text-red-300">تعذر الوصول إلى نقطة فحص Groq في الخادم</p>
              <p className="mt-0.5 text-red-200/85">{groqFetchError}</p>
            </div>
          </div>
        )}

        {groqStatus && (
          <div
            className={`rounded-xl border p-4 space-y-2.5 ${
              groqStatus.connected
                ? 'bg-sky-950/20 border-sky-500/40'
                : 'bg-amber-950/20 border-amber-600/50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
                {groqStatus.connected ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span className="text-sky-300">محرك Groq الاحتياطي متصل ويعمل بنجاح</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                    <span className="text-amber-300">
                      فشل اتصال Groq ({groqStatus.errorCode || 'DISCONNECTED'})
                    </span>
                  </>
                )}
              </div>
              <span
                dir="ltr"
                className={`text-[11px] font-bold font-num px-2 py-0.5 rounded-md border ${
                  groqStatus.configured
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : 'bg-amber-950/40 border-amber-500/40 text-amber-300'
                }`}
              >
                configured: {String(groqStatus.configured)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">قراءة GROQ_API_KEY في الخادم</p>
                <p className="font-bold text-slate-100 font-num mt-0.5" dir="ltr">
                  {groqStatus.configured ? 'configured: true' : 'configured: false'}
                </p>
              </div>
              <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">نموذج Groq الاحتياطي</p>
                <p className="font-bold text-slate-100 font-num mt-0.5" dir="ltr">
                  {groqStatus.model}
                </p>
              </div>
              <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">زمن استجابة Groq</p>
                <p className="font-bold text-slate-100 font-num mt-0.5">
                  {groqStatus.latencyMs != null ? `${groqStatus.latencyMs} ms` : '—'}
                </p>
              </div>
            </div>

            {!groqStatus.connected && groqStatus.errorMessage && (
              <p className="text-xs text-amber-200 bg-[#090D16] border border-amber-700/40 rounded-lg p-2.5 leading-relaxed">
                {groqStatus.errorMessage}
              </p>
            )}
          </div>
        )}

        {geminiFetchError && (
          <div
            role="alert"
            className="bg-red-950/30 border border-red-800/70 rounded-xl p-3.5 text-xs text-red-200 flex items-start gap-2.5"
          >
            <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-bold text-red-300">تعذر الوصول إلى نقطة فحص Gemini في الخادم</p>
              <p className="mt-0.5 text-red-200/85">{geminiFetchError}</p>
            </div>
          </div>
        )}

        {geminiStatus && (
          <div
            className={`rounded-xl border p-4 space-y-3 ${
              geminiStatus.connected
                ? 'bg-emerald-950/20 border-emerald-500/40'
                : 'bg-amber-950/20 border-amber-600/50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
                {geminiStatus.connected ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="text-emerald-300">متصل ويعمل بنجاح</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
                    <span className="text-amber-300">
                      غير متصل ({geminiStatus.errorCode || 'DISCONNECTED'})
                    </span>
                  </>
                )}
              </div>

              {checkedTimeLabel && (
                <span className="text-[11px] text-slate-400 font-num">
                  آخر فحص: {checkedTimeLabel}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">النموذج المعتمد</p>
                <p className="font-bold text-slate-100 font-num mt-0.5" dir="ltr">
                  {geminiStatus.model}
                </p>
              </div>
              <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">مهلة التحليل الطويل</p>
                <p className="font-bold text-slate-100 font-num mt-0.5">
                  {Math.round((geminiStatus.timeoutMs ?? 90_000) / 1000)} ثانية (قابلة للتمديد)
                </p>
              </div>
              <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                <p className="text-[11px] text-slate-400">زمن الاستجابة</p>
                <p className="font-bold text-slate-100 font-num mt-0.5">
                  {geminiStatus.latencyMs != null ? `${geminiStatus.latencyMs} ms` : '—'}
                </p>
              </div>
            </div>

            {!geminiStatus.connected && geminiStatus.errorMessage && (
              <div className="bg-[#090D16] border border-amber-700/40 rounded-lg p-3 text-xs text-amber-200 space-y-1">
                <p className="font-bold text-amber-300">سبب فشل Gemini الفعلي:</p>
                <p className="leading-relaxed">{geminiStatus.errorMessage}</p>
                <p className="text-[11px] text-slate-400 pt-1">
                  {geminiStatus.groqConfigured
                    ? `ملاحظة: يتم التحويل تلقائياً إلى محرك Groq الاحتياطي (${geminiStatus.groqModel}) عند تعذر Gemini، وإذا تعذر كلاهما يستمر التطبيق بعرض حسابات Poisson فقط.`
                    : 'ملاحظة: عند تعذر Gemini وعدم تهيئة GROQ_API_KEY يستمر التطبيق تلقائياً في عرض الحسابات الرياضية عبر محرك Poisson فقط.'}
                </p>
              </div>
            )}

            {geminiStatus.usage && (
              <div className="pt-3 border-t border-slate-800/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-200">
                    عداد وسجل استهلاك Gemini وGroq والكاش في الجلسة الحالية
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                    {geminiStatus.usage.dailyQuotaBlocked && (
                      <span className="text-amber-300">
                        حماية 429 لـ Gemini مفعّلة ({geminiStatus.usage.skippedDueToDailyQuota} موقوف)
                      </span>
                    )}
                    {geminiStatus.usage.groqQuotaBlocked && (
                      <span className="text-amber-300">
                        حماية 429 لـ Groq مفعّلة ({geminiStatus.usage.groqSkippedDueToQuota ?? 0} موقوف)
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                    <p className="text-[11px] text-slate-400">طلبات Gemini (ناجح/فاشل)</p>
                    <p className="font-bold text-slate-100 font-num mt-0.5">
                      {geminiStatus.usage.totalApiCalls} ({geminiStatus.usage.successfulCalls}/
                      {geminiStatus.usage.failedCalls})
                    </p>
                  </div>
                  <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                    <p className="text-[11px] text-slate-400">طلبات Groq الاحتياطي (ناجح/فاشل)</p>
                    <p className="font-bold text-sky-300 font-num mt-0.5">
                      {geminiStatus.usage.groqTotalApiCalls ?? 0} ({geminiStatus.usage.groqSuccessfulCalls ?? 0}/
                      {geminiStatus.usage.groqFailedCalls ?? 0})
                    </p>
                  </div>
                  <div className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                    <p className="text-[11px] text-slate-400">التحويل إلى Groq / وفورات الكاش</p>
                    <p className="font-bold text-emerald-400 font-num mt-0.5">
                      {geminiStatus.usage.groqFallbackCount ?? 0} تحويل · {geminiStatus.usage.cacheHitsSaved} كاش
                    </p>
                  </div>
                </div>

                {geminiStatus.usage.lastFallbackReason && (
                  <p className="text-[11px] text-sky-300/90 bg-[#090D16] border border-sky-800/40 rounded-lg px-3 py-2">
                    آخر سبب تحويل من Gemini إلى Groq: {geminiStatus.usage.lastFallbackReason}
                  </p>
                )}

                {geminiStatus.usage.recentCalls.length > 0 && (
                  <div className="bg-[#090D16] border border-slate-800 rounded-lg divide-y divide-slate-800/70">
                    {geminiStatus.usage.recentCalls.slice(0, 10).map((entry) => {
                      const providerTag = entry.provider === 'cloudflare' ? 'cloudflare' : entry.provider === 'groq' ? 'Groq' : 'Gemini';
                      const kindLabel =
                        entry.kind === 'batch_slip'
                          ? `ورقة جماعية (${entry.matchCount} مباريات)`
                          : entry.kind === 'single_stage1'
                            ? 'تحليل مباراة (1)'
                            : entry.kind === 'single_stage2'
                              ? 'تحليل مباراة (2)'
                              : entry.kind === 'htft'
                                ? 'تحليل الشوط الأول/النهاية'
                                : 'فحص اتصال';
                      const outcomeLabel =
                        entry.outcome === 'success'
                          ? 'نجح'
                          : entry.outcome === 'skipped_daily_quota'
                            ? 'توقف وقائي 429'
                            : 'فشل';
                      return (
                        <div
                          key={entry.id}
                          className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span
                              className={`font-bold font-num ${
                                entry.provider === 'cloudflare' ? 'text-violet-300' : entry.provider === 'groq' ? 'text-sky-300' : 'text-emerald-400'
                              }`}
                            >
                              [{providerTag}]
                            </span>{' '}
                            <span className="font-semibold text-slate-200">{kindLabel}</span>
                            <span className="text-slate-500 mx-1.5">·</span>
                            <span className="text-slate-400 font-num" dir="ltr">
                              {entry.context}
                            </span>
                            {entry.fallbackReason && (
                              <p className="text-sky-300/85 mt-0.5 truncate">
                                {entry.fallbackReason}
                              </p>
                            )}
                            {entry.errorMessage && (
                              <p className="text-amber-300/90 mt-0.5 truncate">
                                {entry.errorMessage}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0 font-num">
                            <span
                              className={
                                entry.outcome === 'success'
                                  ? 'text-emerald-400 font-semibold'
                                  : 'text-amber-300 font-semibold'
                              }
                            >
                              {outcomeLabel}
                              {entry.httpStatus != null ? ` (${entry.httpStatus})` : ''}
                            </span>
                            <span className="text-slate-500">{entry.latencyMs} ms</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      
        {cloudflareStatus && (
          <div className={`rounded-xl border p-3 text-xs ${cloudflareStatus.connected ? 'bg-violet-950/20 border-violet-500/40' : 'bg-amber-950/20 border-amber-600/50'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className={cloudflareStatus.connected ? 'text-violet-300' : 'text-amber-300'}>
                {cloudflareStatus.connected ? 'Cloudflare Workers AI متصل وجاهز كمحرك ثالث' : 'Cloudflare Workers AI غير متصل أو المفتاح غير مضبوط'}
              </strong>
              <span dir="ltr" className="font-num text-slate-300">configured: {String(cloudflareStatus.configured)}</span>
            </div>
            <p className="text-slate-400 mt-1" dir="ltr">Model: {cloudflareStatus.model} · {cloudflareStatus.latencyMs == null ? '—' : cloudflareStatus.latencyMs + ' ms'}</p>
            {!cloudflareStatus.connected && cloudflareStatus.errorMessage && <p className="text-amber-200 mt-1">{cloudflareStatus.errorMessage}</p>}
          </div>
        )}
</section>

      {/* Display Preferences */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
        <h2 className="text-sm font-bold text-emerald-400">تفضيلات العرض</h2>

        <div className="divide-y divide-slate-800/80">
          {/* Default Date Mode */}
          <div className="py-3.5 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-100">التاريخ الافتراضي في الرئيسية</p>
              <p className="text-xs text-slate-400">
                اختر قائمة المباريات التي تظهر عند فتح التطبيق.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl self-start sm:self-center">
              <button
                type="button"
                onClick={() =>
                  onUpdatePreferences({ ...preferences, defaultDateMode: 'today' })
                }
                className={`min-h-[36px] px-3.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  preferences.defaultDateMode === 'today'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdatePreferences({ ...preferences, defaultDateMode: 'tomorrow' })
                }
                className={`min-h-[36px] px-3.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  preferences.defaultDateMode === 'tomorrow'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                غداً
              </button>
            </div>
          </div>

          {/* Show English Names */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-100">عرض الأسماء الإنجليزية أسفل العربية</p>
              <p className="text-xs text-slate-400">
                إظهار الاسم الإنجليزي الرسمي للفريق والبطولة عند اختلافه عن الاسم العربي.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              dir="ltr"
              aria-checked={preferences.showEnglishNames}
              onClick={() =>
                onUpdatePreferences({
                  ...preferences,
                  showEnglishNames: !preferences.showEnglishNames,
                })
              }
              className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 cursor-pointer ${
                preferences.showEnglishNames ? 'bg-emerald-400' : 'bg-slate-700'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-slate-950 transition-transform ${
                  preferences.showEnglishNames ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Deep Engine Audit Toggle */}
          <div className="py-3.5 last:pb-0 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-100">إتاحة التقرير الهندسي الكامل</p>
              <p className="text-xs text-slate-400">
                إضافة زر ثانوي في صفحة التحليل لعرض جميع جداول المحرك الداخلية ومصادر الفحص.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              dir="ltr"
              aria-checked={preferences.showDeepAuditLink}
              onClick={() =>
                onUpdatePreferences({
                  ...preferences,
                  showDeepAuditLink: !preferences.showDeepAuditLink,
                })
              }
              className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 cursor-pointer ${
                preferences.showDeepAuditLink ? 'bg-emerald-400' : 'bg-slate-700'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-slate-950 transition-transform ${
                  preferences.showDeepAuditLink ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Preserved Platform Tools */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-3">
        <h2 className="text-sm font-bold text-emerald-400">أدوات التحليل المتاحة</h2>

        <div className="divide-y divide-slate-800/80">
          <button
            type="button"
            onClick={onOpenDailyTop4}
            className="w-full py-3.5 first:pt-1 flex items-center justify-between gap-3 text-right hover:bg-slate-900/40 rounded-xl px-2 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Award className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-slate-100">أفضل 4 مباريات اليوم (Daily Top 4)</p>
                <p className="text-xs text-slate-400">
                  فحص مباريات اليوم وترشيح أقوى 4 مباريات حسب جودة البيانات وتماسك بواسون.
                </p>
              </div>
            </div>
            <ChevronLeft className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenBacktest}
            className="w-full py-3.5 last:pb-1 flex items-center justify-between gap-3 text-right hover:bg-slate-900/40 rounded-xl px-2 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <History className="w-5 h-5 text-sky-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-slate-100">سجل اختبار الدقة (Backtest)</p>
                <p className="text-xs text-slate-400">
                  متابعة التوقعات المحفوظة ومقارنتها بالنتائج الحقيقية بعد نهاية المباريات.
                </p>
              </div>
            </div>
            <ChevronLeft className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Storage & Reset */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-3">
        <h2 className="text-sm font-bold text-slate-200">البيانات المحلية</h2>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={favoritesCount === 0}
            onClick={onClearFavorites}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-red-950/30 border border-slate-800 hover:border-red-500/40 disabled:opacity-40 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <Trash2 className="w-4 h-4 text-red-400" aria-hidden="true" />
            <span>مسح المفضلة ({favoritesCount})</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdatePreferences({
                defaultDateMode: 'today',
                showEnglishNames: true,
                showDeepAuditLink: false,
              })
            }
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4 text-slate-400" aria-hidden="true" />
            <span>استعادة الإعدادات الافتراضية</span>
          </button>
        </div>
      </section>

      {/* Methodology Note */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-2 text-xs text-slate-400 leading-relaxed">
        <p className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <span>منهجية العمل والشفافية</span>
        </p>
        <p>
          يعتمد المحرك على البيانات الرياضية الفعلية (نتائج آخر 5-10 مباريات، الأهداف، قوة الهجوم والدفاع، مستوى الخصوم، الإصابات والإيقافات المؤكدة، وضغط المباريات) ضمن مصفوفة بواسون الموحدة وبمساندة التحليل الكروي عبر Gemini AI، وبشكل مستقل تماماً عن كوط شركات المراهنات.
        </p>
        <p>
          الاحتمالات المعروضة تقديرات إحصائية تساعد على تقييم الأسواق بوضوح، ولا توجد نتائج مضمونة في كرة القدم.
        </p>
      </section>
    </div>
  );
}

