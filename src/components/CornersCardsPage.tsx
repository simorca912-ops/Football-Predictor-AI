import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarDays, ChevronDown, ChevronUp, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import type { DailyMatchItem, DailyMatchesResponse } from '../shared/types.ts';
import { safeFetchJson } from '../shared/safeFetchJson.ts';
import { TeamLogo } from './TeamLogo.tsx';
import { getEspnSoccerTeamLogoUrl } from '../shared/teamLogo.ts';

type LineProbability = { line: number; overPct: number; underPct: number };
type MetricPrediction = {
  expectedHome: number;
  expectedAway: number;
  expectedTotal: number;
  lines: LineProbability[];
  sampleSize: number;
};
type MatchPrediction = {
  status: 'ready' | 'unavailable';
  reason?: string;
  source: string;
  model?: string;
  trainingMatches?: number;
  coverage?: { inspected: number; corners: number; yellowCards: number; requiredPct: number };
  corners?: MetricPrediction;
  yellowCards?: MetricPrediction;
  note?: string;
};
type Props = { initialDate: string };

function ProbabilityTable({ title, prediction, unit }: { title: string; prediction: MetricPrediction; unit: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b1320] p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-slate-100">{title}</h3>
        <span className="text-xs text-slate-400">المتوسط المتوقع: <b className="text-emerald-300">{prediction.expectedTotal.toFixed(2)} {unit}</b></span>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">المضيف {prediction.expectedHome.toFixed(2)} · الضيف {prediction.expectedAway.toFixed(2)} · عينة التدريب {prediction.sampleSize}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[280px] text-xs">
          <thead><tr className="text-slate-500"><th className="py-2 text-right">الخط</th><th className="py-2 text-center">Over</th><th className="py-2 text-center">Under</th></tr></thead>
          <tbody>{prediction.lines.map((line) => (
            <tr key={line.line} className="border-t border-slate-800/80">
              <td className="py-2 font-bold text-slate-200">{line.line}</td>
              <td className="py-2 text-center font-bold text-emerald-300">{line.overPct.toFixed(1)}%</td>
              <td className="py-2 text-center font-bold text-sky-300">{line.underPct.toFixed(1)}%</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

export function CornersCardsPage({ initialDate }: Props) {
  const [date, setDate] = useState(initialDate);
  const [matches, setMatches] = useState<DailyMatchItem[]>([]);
  const [loadingMatches, setLoadingMatches] = useState(true);
  const [matchesError, setMatchesError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [predictions, setPredictions] = useState<Record<string, MatchPrediction>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const loadMatches = useCallback(async (signal?: AbortSignal) => {
    setLoadingMatches(true);
    setMatchesError(null);
    try {
      const data = await safeFetchJson<DailyMatchesResponse>(`/api/matches?date=${encodeURIComponent(date)}`, { signal }, 'تعذر تحميل مباريات هاد التاريخ');
      if (!signal?.aborted) {
        setMatches(data.matches.filter((match) => match.statusState === 'pre').slice(0, 20));
        setPredictions({});
        setSelected(null);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setMatchesError(error instanceof Error ? error.message : 'تعذر تحميل المباريات');
    } finally {
      if (!signal?.aborted) setLoadingMatches(false);
    }
  }, [date, retry]);

  useEffect(() => {
    const controller = new AbortController();
    void loadMatches(controller.signal);
    return () => controller.abort();
  }, [loadMatches]);

  const loadPrediction = useCallback(async (match: DailyMatchItem) => {
    setSelected(match.eventId);
    if (predictions[match.eventId]) return;
    setLoadingId(match.eventId);
    try {
      const params = new URLSearchParams({
        league: match.competitionSlug,
        eventId: match.eventId,
        homeId: match.homeTeamId,
        awayId: match.awayTeamId,
      });
      const data = await safeFetchJson<MatchPrediction>(`/api/corners-cards? ${params.toString()}`.replace('? ', '?'), undefined, 'تعذر حساب الركنيات والبطاقات');
      setPredictions((current) => ({ ...current, [match.eventId]: data }));
    } catch (error) {
      setPredictions((current) => ({
        ...current,
        [match.eventId]: { status: 'unavailable', source: 'ESPN', reason: error instanceof Error ? error.message : 'تعذر جلب البيانات' },
      }));
    } finally {
      setLoadingId(null);
    }
  }, [predictions]);

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-950/40 via-[#111827] to-[#0b1220] p-4 sm:p-5">
        <div className="flex items-center gap-2 text-emerald-300">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          <h1 className="text-lg font-extrabold">الركنيات والبطاقات الصفراء</h1>
        </div>
        <p className="mt-2 text-sm leading-6 text-slate-300">محرك Recent Form مستقل، كيعتمد على نتائج وإحصائيات ESPN السابقة. كنفعّلو التوقع غير فالدوريات اللي كتجتاز فحص التغطية.</p>
        <p className="mt-2 text-xs text-slate-400">التغطية المطلوبة: 90% على الأقل من آخر 20 مباراة لكل من الركنيات والبطاقات. غياب الإحصائية ما كيتحسبش صفر.</p>
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/50 px-3 py-2">
          <CalendarDays className="h-4 w-4 text-emerald-300" />
          <label htmlFor="corners-cards-date" className="text-xs text-slate-400">التاريخ</label>
          <input id="corners-cards-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="mr-auto rounded-lg bg-slate-900 px-2 py-1.5 text-sm text-slate-100 outline-none" />
        </div>
      </div>

      {loadingMatches && <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center"><Loader2 className="mx-auto h-6 w-6 animate-spin text-emerald-300" /><p className="mt-2 text-sm text-slate-300">كنحمّلو مباريات هاد التاريخ...</p></div>}
      {matchesError && <div className="rounded-xl border border-rose-800/60 bg-rose-950/20 p-4"><p className="text-sm text-rose-300">{matchesError}</p><button type="button" onClick={() => setRetry((value) => value + 1)} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold"><RefreshCw className="h-3.5 w-3.5" />إعادة المحاولة</button></div>}
      {!loadingMatches && !matchesError && matches.length === 0 && <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 text-center text-sm text-slate-400">ما كايناش مباريات قادمة متاحة فهاد التاريخ.</div>}

      <div className="space-y-3">
        {matches.map((match) => {
          const expanded = selected === match.eventId;
          const result = predictions[match.eventId];
          const busy = loadingId === match.eventId;
          return (
            <article key={match.eventId} className="overflow-hidden rounded-2xl border border-slate-800 bg-[#111827]">
              <button type="button" onClick={() => expanded ? setSelected(null) : void loadPrediction(match)} className="flex w-full items-center gap-3 p-3 text-right">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <TeamLogo logo={match.homeLogo} fallbackLogo={getEspnSoccerTeamLogoUrl(match.homeTeamId)} name={match.homeTeamNameAr} size="md" />
                  <span className="min-w-0 flex-1 text-center text-xs font-bold text-slate-100">{match.homeTeamNameAr}<span className="block py-1 text-[10px] font-medium text-slate-500">ضد</span>{match.awayTeamNameAr}</span>
                  <TeamLogo logo={match.awayLogo} fallbackLogo={getEspnSoccerTeamLogoUrl(match.awayTeamId)} name={match.awayTeamNameAr} size="md" />
                </div>
                <div className="flex shrink-0 flex-col items-center gap-1">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin text-emerald-300" /> : expanded ? <ChevronUp className="h-4 w-4 text-emerald-300" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
                  <span className="max-w-[90px] truncate text-[9px] text-slate-500">{match.competitionNameAr}</span>
                </div>
              </button>
              {expanded && (
                <div className="space-y-3 border-t border-slate-800 p-3">
                  {busy && <div className="flex items-center justify-center gap-2 py-4 text-sm text-slate-300"><Loader2 className="h-4 w-4 animate-spin" />كنحسبو التوقعات من بيانات ESPN...</div>}
                  {!busy && result?.status === 'unavailable' && <div className="rounded-xl border border-amber-700/40 bg-amber-950/20 p-3"><p className="flex items-center gap-2 text-sm font-bold text-amber-200"><AlertTriangle className="h-4 w-4" />التوقع غير متاح</p><p className="mt-1 text-xs leading-5 text-slate-300">{result.reason}</p>{result.coverage && <p className="mt-2 text-[11px] text-slate-500">التغطية: الركنيات {result.coverage.corners}/{result.coverage.inspected} · البطاقات {result.coverage.yellowCards}/{result.coverage.inspected}</p>}</div>}
                  {!busy && result?.status === 'ready' && result.corners && result.yellowCards && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400"><span className="rounded-full border border-emerald-500/30 px-2 py-1 text-emerald-300">محرك {result.model}</span><span>تدريب: {result.trainingMatches} مباراة · فحص التغطية: {result.coverage?.inspected} مباراة</span></div>
                      <ProbabilityTable title="الركنيات" prediction={result.corners} unit="ركنية" />
                      <ProbabilityTable title="البطاقات الصفراء" prediction={result.yellowCards} unit="بطاقة" />
                      <p className="text-[10px] leading-5 text-slate-500">{result.note}</p>
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
