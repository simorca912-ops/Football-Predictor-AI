import { useEffect, useState } from 'react';
import type { PredictionResponse } from '../shared/types.ts';
import type { SelectedMatchContext } from './MatchSelectionPage.tsx';

interface LiveSnapshot {
  eventId: string;
  fetchedAt: string;
  state: 'pre' | 'in' | 'post' | 'unknown';
  analysisMode: 'pre_match' | 'live' | 'too_late' | 'finished' | 'unavailable';
  clock: string | null;
  minute: number | null;
  home: { name: string; score: number | null };
  away: { name: string; score: number | null };
  markets: { homeWin: number | null; draw: number | null; awayWin: number | null; over25: number | null; btts: number | null };
  recommendation: { label: string; probability: number; reason: string } | null;
  calculationNote: string;
  lineupContext?: { homeOfficial: boolean; awayOfficial: boolean; homeFormation: string | null; awayFormation: string | null; homeStartersCount: number; awayStartersCount: number };
}
interface LiveMatchRadarProps { match: SelectedMatchContext; prediction: PredictionResponse; }
const pct = (value: number | null) => value === null ? 'غير متاح' : `${value.toFixed(1)}%`;
export function LiveMatchRadar({ match, prediction }: LiveMatchRadarProps) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [history, setHistory] = useState<LiveSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/live-match-radar?eventId=${encodeURIComponent(match.eventId)}`, { cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json() as { history?: LiveSnapshot[]; error?: string };
        if (!response.ok) throw new Error(result.error || 'تعذر تحميل التحليل المحفوظ');
        if (active) {
          const saved = Array.isArray(result.history) ? result.history : [];
          setHistory(saved);
          setSnapshot(saved[0] ?? null);
        }
      })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : 'تعذر تحميل التحليل المحفوظ'); });
    return () => { active = false; };
  }, [match.eventId]);

  const refresh = async () => {
    if (!/^\d{1,12}$/.test(match.eventId)) { setError('معرّف المباراة غير متوفر من المصدر.'); return; }
    setLoading(true); setError(null);
    try {
      const response = await fetch('/api/live-match-radar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: match.eventId, leagueSlug: match.leagueSlug, matchDate: match.date,
          homeTeamId: match.homeTeamId, awayTeamId: match.awayTeamId,
          lambdaHome: prediction.poisson.lambdaHome, lambdaAway: prediction.poisson.lambdaAway,
        }),
      });
      const result = await response.json() as { snapshot?: LiveSnapshot; history?: LiveSnapshot[]; error?: string };
      if (!response.ok || !result.snapshot) throw new Error(result.error || 'تعذر تحديث التحليل المباشر');
      setSnapshot(result.snapshot);
      setHistory(Array.isArray(result.history) ? result.history : [result.snapshot]);
    } catch (err) { setError(err instanceof Error ? err.message : 'حدث خطأ أثناء التحديث'); }
    finally { setLoading(false); }
  };

  const marketRows: Array<[string, number | null]> = snapshot ? [
    ['فوز المحلي', snapshot.markets.homeWin], ['التعادل', snapshot.markets.draw],
    ['فوز الضيف', snapshot.markets.awayWin], ['أكثر من 2.5', snapshot.markets.over25],
    ['الفريقان يسجلان', snapshot.markets.btts],
  ] : [];
  const lineupStatus = snapshot?.lineupContext
    ? 'المحلي: ' + (snapshot.lineupContext.homeOfficial ? 'رسمية (' + snapshot.lineupContext.homeStartersCount + ')' : 'غير مؤكدة') + '، الضيف: ' + (snapshot.lineupContext.awayOfficial ? 'رسمية (' + snapshot.lineupContext.awayStartersCount + ')' : 'غير مؤكدة')
    : 'لم يتم تحديث التشكيلة بعد';

  return <section className="rounded-2xl border border-cyan-500/30 bg-[#101a29] p-4 sm:p-5 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-bold text-slate-50">تحليل مباشر</h3><p className="text-xs text-slate-400 mt-1">تحليل مستقل جديد عند كل تحديث، مع حفظ كل لقطة في قاعدة البيانات.</p></div>
      <button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50">{loading ? 'جارٍ تحديث التحليل...' : 'تحديث التحليل المباشر'}</button>
    </div>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    {snapshot && <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-slate-200">{snapshot.clock || (snapshot.state === 'pre' ? 'قبل بداية المباراة' : 'وقت المباراة غير متاح')} · {snapshot.home.score ?? 0} - {snapshot.away.score ?? 0}</span>
        <span className="text-xs text-slate-400">تحديث: {new Date(snapshot.fetchedAt).toLocaleString()}</span>
      </div>
      <div className="rounded-xl bg-slate-950/60 p-3">
        <p className="text-xs text-slate-300">{snapshot.analysisMode === 'pre_match' ? 'تحليل قبل المباراة' : snapshot.analysisMode === 'live' ? 'تحليل أثناء المباراة' : snapshot.analysisMode === 'too_late' ? 'توقف التحليل: بقيت دقائق قليلة' : snapshot.analysisMode === 'finished' ? 'المباراة انتهت' : 'تعذر تحديد حالة المباراة'}</p>
        <p className="mt-1 text-xs text-slate-400">التشكيلة الرسمية: {lineupStatus}</p>
      </div>
      {snapshot.recommendation
        ? <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3"><p className="text-xs text-emerald-300">الاختيار الأقوى حالياً</p><p className="mt-1 font-bold text-white">{snapshot.recommendation.label} · {pct(snapshot.recommendation.probability)}</p><p className="mt-1 text-xs text-slate-300">{snapshot.recommendation.reason}</p></div>
        : <p className="rounded-xl bg-slate-950/60 p-3 text-sm text-amber-200">{snapshot.analysisMode === 'too_late' ? 'ما غاديش نعطيك اختيار فآخر دقائق المباراة.' : 'ما كاين حتى اختيار تجاوز عتبة 65% في هاد التحليل.'}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{marketRows.map(([label,value]) => <div key={label} className="rounded-lg bg-slate-950/60 p-3"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 font-bold text-cyan-300">{pct(value)}</p></div>)}</div>
      <p className="text-xs leading-5 text-slate-400">{snapshot.calculationNote}</p>
      {history.length > 1 && <details className="text-xs text-slate-400"><summary className="cursor-pointer">التحليلات السابقة ({history.length - 1})</summary><div className="mt-2 space-y-1">{history.slice(1).map((item) => <p key={item.fetchedAt}>{new Date(item.fetchedAt).toLocaleString()} · {item.clock || 'قبل البداية'} · {item.home.score ?? 0} - {item.away.score ?? 0}</p>)}</div></details>}
    </>}
    {!snapshot && !loading && <p className="text-sm text-slate-400">اضغط على الزر للحصول على تحليل جديد للمباراة. لا يتم تحديثه تلقائياً.</p>}
  </section>;
}
