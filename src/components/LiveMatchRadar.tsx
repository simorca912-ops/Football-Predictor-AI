import { useEffect, useState } from 'react';
import type { PredictionResponse } from '../shared/types.ts';
import type { SelectedMatchContext } from './MatchSelectionPage.tsx';

interface LiveMatchRadarProps {
  match: SelectedMatchContext;
  prediction: PredictionResponse;
}
interface LiveSnapshot {
  eventId: string; source: 'ESPN'; fetchedAt: string; state: 'pre' | 'in' | 'post' | 'unknown';
  clock: string | null; minute: number | null;
  home: Record<string, string | number | null>;
  away: Record<string, string | number | null>;
  dataQuality: { available: number; possible: number; percent: number; label: string };
  markets: { homeWin: number | null; draw: number | null; awayWin: number | null; over25: number | null; btts: number | null };
  recommendation: { label: string; probability: number; reason: string } | null;
  calculationNote: string;
}
const storageKey = (eventId: string) => `simou-kora-live-radar:${eventId}`;
const pct = (value: number | null) => value === null ? 'غير متاح' : `${value.toFixed(1)}%`;
export function LiveMatchRadar({ match, prediction }: LiveMatchRadarProps) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [history, setHistory] = useState<LiveSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(match.eventId)) || '[]') as LiveSnapshot[];
      setHistory(saved);
      setSnapshot(saved[0] ?? null);
    } catch { setHistory([]); setSnapshot(null); }
  }, [match.eventId]);
  const refresh = async () => {
    if (!/^\d+$/.test(match.eventId)) { setError('معرّف المباراة غير متوفر من المصدر.'); return; }
    setLoading(true); setError(null);
    try {
      const response = await fetch('/api/live-match-radar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: match.eventId, leagueSlug: match.leagueSlug,
          homeTeamId: match.homeTeamId, awayTeamId: match.awayTeamId,
          lambdaHome: prediction.poisson.lambdaHome, lambdaAway: prediction.poisson.lambdaAway,
        }),
      });
      const result = await response.json() as LiveSnapshot & { error?: string };
      if (!response.ok) throw new Error(result.error || 'تعذر جلب الإحصائيات الحية');
      const next = result as LiveSnapshot;
      const updated = [next, ...history].slice(0, 12);
      setSnapshot(next); setHistory(updated);
      try { localStorage.setItem(storageKey(match.eventId), JSON.stringify(updated)); } catch { /* UI still works if storage is full */ }
    } catch (err) { setError(err instanceof Error ? err.message : 'حدث خطأ أثناء التحديث'); }
    finally { setLoading(false); }
  };
  const statRows = [
    ['الاستحواذ', 'possession', '%'], ['التسديدات', 'shots', ''], ['على المرمى', 'shotsOnTarget', ''],
    ['الركنيات', 'corners', ''], ['الهجمات الخطيرة', 'dangerousAttacks', ''], ['الأهداف المتوقعة xG', 'expectedGoals', ''], ['البطاقات الصفراء', 'yellowCards', ''], ['الحمراء', 'redCards', ''],
  ] as const;
  const marketRows = snapshot ? [
    ['فوز المحلي', snapshot.markets.homeWin], ['تعادل', snapshot.markets.draw],
    ['فوز الضيف', snapshot.markets.awayWin], ['أكثر من 2.5', snapshot.markets.over25], ['الفريقان يسجلان', snapshot.markets.btts],
  ] as Array<[string, number | null]> : [];
  return <section className="rounded-2xl border border-cyan-500/30 bg-[#101a29] p-4 sm:p-5 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-bold text-slate-50">📡 الرادار والتحليل المباشر</h3><p className="text-xs text-slate-400 mt-1">تحديث يدوي فقط، دون استدعاء أي محرك AI.</p></div>
      <button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50">{loading ? 'جارٍ جلب اللقطة...' : 'تحديث وتحليل الآن'}</button>
    </div>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {snapshot && <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="text-slate-200">{snapshot.clock || 'وقت المباراة غير متاح'} · {snapshot.home.score ?? '?'} - {snapshot.away.score ?? '?'}</span><span className="text-xs text-slate-400">آخر جلب: {new Date(snapshot.fetchedAt).toLocaleTimeString()}</span></div>
      <div className="rounded-xl bg-slate-950/60 p-3"><div className="flex justify-between text-xs"><span>جودة البيانات</span><strong>{snapshot.dataQuality.label} · {snapshot.dataQuality.percent}%</strong></div><div className="mt-2 h-2 rounded-full bg-slate-700"><div className="h-2 rounded-full bg-cyan-400" style={{width: `${snapshot.dataQuality.percent}%`}} /></div></div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-slate-950/60 p-3"><p className="text-sm font-bold text-slate-100">{String(snapshot.home.name || match.homeTeamNameAr)}</p>{statRows.map(([label,key,unit]) => <p key={key} className="mt-2 flex justify-between gap-2 text-xs text-slate-400"><span>{label}</span><strong className="text-slate-100">{snapshot.home[key] == null ? '—' : `${snapshot.home[key]}${unit}`}</strong></p>)}</div>
        <div className="rounded-xl bg-slate-950/60 p-3"><p className="text-sm font-bold text-slate-100">{String(snapshot.away.name || match.awayTeamNameAr)}</p>{statRows.map(([label,key,unit]) => <p key={key} className="mt-2 flex justify-between gap-2 text-xs text-slate-400"><span>{label}</span><strong className="text-slate-100">{snapshot.away[key] == null ? '—' : `${snapshot.away[key]}${unit}`}</strong></p>)}</div>
      </div>
      {snapshot.state === 'in' && <div className="space-y-3">
        <h4 className="font-bold text-sm text-slate-100">احتمالات اللقطة الحالية</h4>
        {snapshot.recommendation
          ? <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3"><p className="text-xs text-emerald-300">الاختيار الأقوى الآن</p><p className="mt-1 font-bold text-white">{snapshot.recommendation.label} · {pct(snapshot.recommendation.probability)}</p><p className="mt-1 text-xs text-slate-400">{snapshot.recommendation.reason}</p></div>
          : <p className="rounded-xl bg-slate-950/60 p-3 text-sm text-amber-200">لا يوجد اختيار مباشر تجاوز 65% في هذه اللقطة.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{marketRows.map(([label,value]) => <div key={label} className="rounded-lg bg-slate-950/60 p-3"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 font-bold text-cyan-300">{pct(value)}</p></div>)}</div>
      </div>}
      <p className="text-xs leading-5 text-slate-400">{snapshot.calculationNote}</p>
      {history.length > 1 && <details className="text-xs text-slate-400"><summary className="cursor-pointer">سجل اللقطات السابقة ({history.length - 1})</summary><div className="mt-2 space-y-1">{history.slice(1).map((item) => <p key={item.fetchedAt}>{new Date(item.fetchedAt).toLocaleString()} · {item.clock || '—'} · {item.home.score ?? '?'} - {item.away.score ?? '?'}</p>)}</div></details>}
    </>}
    {!snapshot && <p className="text-sm text-slate-400">اضغط على الزر لجلب إحصائيات المباراة في هذه اللحظة. لن يتم تشغيل التحديث تلقائياً.</p>}
  </section>;
}
