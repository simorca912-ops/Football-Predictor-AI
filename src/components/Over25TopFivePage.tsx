import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Flame, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import type { DailyMatchItem } from '../shared/types.ts';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface Over25Item {
  match: DailyMatchItem;
  probabilityPct: number;
  expectedTotalGoals: number;
}
interface Over25Report {
  status: 'running' | 'ready';
  date?: string;
  thresholdPct?: number;
  totalMatches?: number;
  rankedMatches?: Over25Item[];
  progress?: number;
  total?: number;
}
interface Over25TopFivePageProps {
  initialDate: string;
  onOpenMatchAnalysis: (match: DailyMatchItem) => void;
}

function formatKickoff(value: string): string {
  try {
    return new Intl.DateTimeFormat('ar-MA', {
      timeZone: 'Africa/Casablanca',
      hour: '2-digit',
      minute: '2-digit',
      day: 'numeric',
      month: 'short',
    }).format(new Date(value));
  } catch {
    return value;
  }
}

export function Over25TopFivePage({ initialDate, onOpenMatchAnalysis }: Over25TopFivePageProps) {
  const [report, setReport] = useState<Over25Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const url = `/api/over25-top-five?${new URLSearchParams({
        date: initialDate,
        ...(retryKey > 0 ? { retry: 'true' } : {}),
      }).toString()}`;
      const data = await safeFetchJson<Over25Report>(url, { signal }, 'تعذر جلب أقوى مباريات +2.5');
      if (!signal?.aborted) setReport(data);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
      setLoading(false);
    }
  }, [initialDate, retryKey]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (report?.status !== 'running') return;
    const timer = window.setTimeout(() => void load(), 3000);
    return () => window.clearTimeout(timer);
  }, [report, load]);

  const matches = report?.rankedMatches ?? [];

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-orange-500/30 bg-gradient-to-br from-orange-950/40 to-[#111827] p-4 sm:p-5">
        <div className="flex items-center gap-2 text-orange-300">
          <Flame className="w-5 h-5" aria-hidden="true" />
          <h1 className="text-lg font-extrabold">أقوى 5 مباريات +2.5 هدف</h1>
        </div>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          فرز إحصائي أولي بحساب Poisson لاختيار المباريات ذات أقوى مؤشرات الأهداف. افتح أي مباراة لبدء التحليل الكامل.
        </p>
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>لا نعتمد على نسب مواقع الرهانات، ولا نكمل اللائحة بمباريات أقل من العتبة.</span>
        </div>
      </div>

      {loading && !report && (
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-orange-300 mx-auto" />
          <p className="text-sm text-slate-300 mt-3">المحرك الرياضي Poisson كيرتب مباريات اليوم ويحسب احتمالات الأهداف...</p>
        </div>
      )}

      {report?.status === 'running' && (
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 flex items-center gap-3">
          <Loader2 className="w-5 h-5 animate-spin text-orange-300 shrink-0" />
          <div>
            <p className="text-sm font-semibold text-slate-100">الفرز الإحصائي ديال المحرك الرياضي ما زال خدام</p>
            <p className="text-xs text-slate-400 mt-1">
              {report.progress ?? 0} من {report.total ?? 0} مباراة تم فحصها. الصفحة غادي تتحدّث تلقائياً.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-800/60 bg-rose-950/20 p-4">
          <div className="flex items-center gap-2 text-rose-300 text-sm">
            <AlertTriangle className="w-4 h-4" /> {error}
          </div>
          <button type="button" onClick={() => setRetryKey((v) => v + 1)} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100">
            <RefreshCw className="w-3.5 h-3.5" /> إعادة المحاولة
          </button>
        </div>
      )}

      {report?.status === 'ready' && matches.length === 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center">
          <p className="font-bold text-slate-100">ما كايناش مباراة مستوفية للشروط اليوم</p>
          <p className="text-xs text-slate-400 mt-2">ما غاديش نضيفو مباريات ضعيفة غير باش نعمروا اللائحة.</p>
        </div>
      )}

      {matches.map((item, index) => (
        <button
          key={item.match.eventId}
          type="button"
          onClick={() => onOpenMatchAnalysis(item.match)}
          className="w-full rounded-xl border border-slate-800 bg-[#111827] p-3.5 text-right hover:border-orange-500/50 transition-colors"
        >
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-[11px] text-slate-400">#{index + 1} · {item.match.competitionNameAr}</span>
            <span className="text-[11px] text-slate-500">{formatKickoff(item.match.date)}</span>
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <TeamLogo logo={item.match.homeLogo} name={item.match.homeTeamNameAr} size="sm" />
              <span className="text-sm font-bold text-slate-100 truncate">{item.match.homeTeamNameAr}</span>
            </div>
            <span className="text-xs text-slate-500">ضد</span>
            <div className="flex items-center justify-end gap-2 min-w-0">
              <span className="text-sm font-bold text-slate-100 truncate">{item.match.awayTeamNameAr}</span>
              <TeamLogo logo={item.match.awayLogo} name={item.match.awayTeamNameAr} size="sm" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-800 flex items-center justify-between gap-3">
            <div className="text-right">
              <p className="text-[10px] text-slate-500">الأهداف المتوقعة</p>
              <p className="text-sm font-bold text-slate-100 font-num">{item.expectedTotalGoals.toFixed(2)}</p>
            </div>
            <div className="text-left">
              <p className="text-[10px] text-slate-500">احتمال +2.5 من Poisson</p>
              <p className="text-lg font-extrabold text-emerald-400 font-num">{item.probabilityPct.toFixed(1)}%</p>
            </div>
          </div>
        </button>
      ))}

      {report?.status === 'ready' && (
        <p className="text-[11px] leading-5 text-slate-500 text-center">
          تم فحص {report.totalMatches ?? 0} مباراة مؤهلة. النسبة احتمال إحصائي وليست ضماناً لنتيجة المباراة.
        </p>
      )}
    </section>
  );
}
