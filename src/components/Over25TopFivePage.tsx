import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Flame, Loader2, RefreshCw, ShieldCheck, Target, Trophy } from 'lucide-react';
import type { DailyMatchItem } from '../shared/types.ts';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import { TeamLogo } from './TeamLogo.tsx';

type MarketKey = 'over25' | 'btts' | 'winner';
interface RankedMarketItem {
  match: DailyMatchItem;
  probabilityPct: number;
  expectedTotalGoals?: number;
  winner?: 'home' | 'away';
  winnerName?: string;
}
interface MarketsReport {
  status: 'running' | 'ready';
  date?: string;
  totalMatches?: number;
  analyzedMatches?: number;
  progress?: number;
  total?: number;
  markets?: { over25: RankedMarketItem[]; btts: RankedMarketItem[]; winner: RankedMarketItem[] };
}
interface Props {
  initialDate: string;
  onOpenMatchAnalysis: (match: DailyMatchItem) => void;
}
const MARKET_TABS: Array<{ id: MarketKey; label: string; description: string; icon: typeof Flame; tone: string }> = [
  { id: 'over25', label: 'أكثر من 2.5', description: '3 أهداف أو أكثر', icon: Flame, tone: 'text-orange-300' },
  { id: 'btts', label: 'كلاهما يسجل', description: 'هدف واحد على الأقل لكل فريق', icon: Target, tone: 'text-sky-300' },
  { id: 'winner', label: 'فوز A أو B', description: 'الفريق صاحب احتمال الفوز الأعلى', icon: Trophy, tone: 'text-emerald-300' },
];
function formatKickoff(value: string): string {
  try {
    return new Intl.DateTimeFormat('ar-MA', {
      timeZone: 'Africa/Casablanca', hour: '2-digit', minute: '2-digit',
    }).format(new Date(value));
  } catch { return value; }
}
export function Over25TopFivePage({ initialDate, onOpenMatchAnalysis }: Props) {
  const [report, setReport] = useState<MarketsReport | null>(null);
  const [market, setMarket] = useState<MarketKey>('over25');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ date: initialDate });
      if (retryKey > 0) params.set('retry', 'true');
      const data = await safeFetchJson<MarketsReport>(
        `/api/daily-poisson-markets?${params.toString()}`, { signal },
        'تعذر تجهيز قوائم احتمالات Poisson'
      );
      if (!signal?.aborted) { setReport(data); setLoading(data.status === 'running'); }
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
    const timer = window.setTimeout(() => void load(), 2500);
    return () => window.clearTimeout(timer);
  }, [report, load]);
  const rows = report?.markets?.[market] ?? [];
  const selectedTab = MARKET_TABS.find((tab) => tab.id === market) ?? MARKET_TABS[0];
  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-950/45 via-[#111827] to-[#0b1220] p-4 sm:p-5">
        <div className="flex items-center gap-2 text-emerald-300">
          <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          <h1 className="text-lg font-extrabold">أسواق اليوم باحتمالات Poisson</h1>
        </div>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          ثلاث لوائح مستقلة، مرتبة من أعلى احتمال إلى أدناه. المباريات بين 11:00 و20:30 بتوقيت المغرب فقط.
        </p>
        <p className="mt-2 text-xs text-slate-400">المصدر هو محرك Poisson الأصلي. لا تُعرض المباراة إذا كانت بيانات التحليل غير كافية، والنسب احتمالات وليست ضماناً.</p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {MARKET_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = market === tab.id;
          return (
            <button key={tab.id} type="button" onClick={() => setMarket(tab.id)}
              aria-pressed={active}
              className={`min-h-[82px] rounded-xl border p-2.5 text-center transition-colors ${active ? 'border-emerald-400/70 bg-emerald-950/45' : 'border-slate-800 bg-[#111827] hover:border-slate-600'}`}>
              <Icon className={`w-5 h-5 mx-auto mb-1 ${active ? tab.tone : 'text-slate-500'}`} aria-hidden="true" />
              <span className={`block text-xs font-bold ${active ? 'text-slate-100' : 'text-slate-300'}`}>{tab.label}</span>
              <span className="block mt-1 text-[9px] leading-4 text-slate-500">{tab.description}</span>
            </button>
          );
        })}
      </div>
      {loading && (
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-300 mx-auto" />
          <p className="mt-3 text-sm text-slate-300">المحرك كيتحقق من المباريات وكيحسب اللوائح الثلاثة...</p>
          {report?.status === 'running' && <p className="mt-1 text-xs text-slate-500">{report.progress ?? 0} من {report.total ?? 0} مباراة تفحصات</p>}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-800/60 bg-rose-950/20 p-4">
          <p className="flex items-center gap-2 text-sm text-rose-300"><AlertTriangle className="w-4 h-4" />{error}</p>
          <button type="button" onClick={() => setRetryKey((v) => v + 1)} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100">
            <RefreshCw className="w-3.5 h-3.5" /> إعادة المحاولة
          </button>
        </div>
      )}
      {report?.status === 'ready' && rows.length === 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center">
          <p className="font-bold text-slate-100">ما كايناش مباريات متاحة فهاد اللائحة</p>
          <p className="mt-2 text-xs text-slate-400">ما زدنا حتى احتمال بالتخمين. يمكن تكون البيانات ناقصة أو ما كايناش مباريات مؤهلة فهاد الفترة.</p>
        </div>
      )}
      {rows.map((item, index) => (
        <button key={item.match.eventId} type="button" onClick={() => onOpenMatchAnalysis(item.match)}
          className="w-full rounded-xl border border-slate-800 bg-[#111827] p-3.5 text-right transition-colors hover:border-emerald-500/50">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">#{index + 1} · {item.match.competitionNameAr}</span>
            <span className="text-[11px] text-slate-500">{formatKickoff(item.match.date)} · المغرب</span>
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl border border-slate-800/80 bg-slate-950/35 px-2 py-4 sm:px-4">
            <div className="flex min-w-0 flex-col items-center gap-2 text-center">
              <TeamLogo logo={item.match.homeLogo} name={item.match.homeTeamNameAr} size="lg" />
              <span className="w-full break-words text-sm font-extrabold leading-5 text-slate-100">{item.match.homeTeamNameAr}</span>
              <span className="text-[10px] font-semibold text-slate-500">المحلي</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[10px] font-black tracking-wider text-emerald-300">VS</span>
              <span className="text-[10px] text-slate-600">ضد</span>
            </div>
            <div className="flex min-w-0 flex-col items-center gap-2 text-center">
              <TeamLogo logo={item.match.awayLogo} name={item.match.awayTeamNameAr} size="lg" />
              <span className="w-full break-words text-sm font-extrabold leading-5 text-slate-100">{item.match.awayTeamNameAr}</span>
              <span className="text-[10px] font-semibold text-slate-500">الضيف</span>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
            <div className="text-right">
              <p className="text-[10px] text-slate-500">{market === 'winner' ? 'اختيار الفوز' : selectedTab.label}</p>
              <p className="text-xs font-bold text-slate-200">{market === 'winner' ? item.winnerName : market === 'over25' ? `متوقع ${item.expectedTotalGoals?.toFixed(2)} هدف` : 'الفريقان يسجلان'}</p>
            </div>
            <div className="text-left">
              <p className="text-[10px] text-slate-500">احتمال Poisson</p>
              <p className="font-num text-xl font-extrabold text-emerald-400">{item.probabilityPct.toFixed(1)}%</p>
            </div>
          </div>
        </button>
      ))}
      {report?.status === 'ready' && (
        <p className="text-center text-[11px] leading-5 text-slate-500">
          تم تحليل {report.analyzedMatches ?? 0} من أصل {report.totalMatches ?? 0} مباراة ضمن الفترة المحددة. اللائحة تعرض جميع النتائج المتاحة مرتبة تنازلياً.
        </p>
      )}
    </section>
  );
}
