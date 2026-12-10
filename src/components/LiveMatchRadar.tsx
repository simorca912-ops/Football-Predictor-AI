import { useEffect, useRef, useState } from 'react';
import type { PredictionResponse } from '../shared/types.ts';
import type { SelectedMatchContext } from './MatchSelectionPage.tsx';

interface LiveSnapshot {
  eventId: string;
  fetchedAt: string;
  state: 'pre' | 'in' | 'post' | 'unknown';
  analysisMode: 'pre_match' | 'live' | 'too_late' | 'finished' | 'unavailable';
  clock: string | null;
  home: { name: string; score: number | null };
  away: { name: string; score: number | null };
  recommendation: { label: string; probability: number; reason: string } | null;
  calculationNote: string;
}
interface LiveMatchRadarProps { match: SelectedMatchContext; prediction: PredictionResponse; }
const pct = (value: number) => `${value.toFixed(1)}%`;

export function LiveMatchRadar({ match, prediction }: LiveMatchRadarProps) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [history, setHistory] = useState<LiveSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matchIdentity = `${match.eventId}:${match.leagueSlug}:${match.homeTeamId}:${match.awayTeamId}`;
  const currentMatchIdentity = useRef(matchIdentity);
  const requestVersion = useRef(0);
  currentMatchIdentity.current = matchIdentity;

  useEffect(() => {
    let active = true;
    const version = ++requestVersion.current;
    setSnapshot(null);
    setHistory([]);
    setLoading(false);
    setError(null);
    fetch(`/api/live-match-radar?eventId=${encodeURIComponent(match.eventId)}&leagueSlug=${encodeURIComponent(match.leagueSlug)}&homeTeamId=${encodeURIComponent(match.homeTeamId)}&awayTeamId=${encodeURIComponent(match.awayTeamId)}`, { cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json() as { history?: LiveSnapshot[]; error?: string };
        if (!response.ok) throw new Error(result.error || 'تعذر تحميل التحليل المحفوظ');
        if (active && requestVersion.current === version) {
          const saved = Array.isArray(result.history) ? result.history : [];
          setHistory(saved);
          setSnapshot(saved[0] ?? null);
        }
      })
      .catch((err) => { if (active && requestVersion.current === version) setError(err instanceof Error ? err.message : 'تعذر تحميل التحليل المحفوظ'); });
    return () => { active = false; };
  }, [match.eventId, match.leagueSlug, match.homeTeamId, match.awayTeamId]);

  const refresh = async () => {
    const requestedMatchIdentity = matchIdentity;
    const version = ++requestVersion.current;
    if (!/^\d{1,12}$/.test(match.eventId)) { setError('معرّف المباراة غير متوفر من المصدر.'); return; }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/live-match-radar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: match.eventId,
          leagueSlug: match.leagueSlug,
          matchDate: match.date,
          homeTeamId: match.homeTeamId,
          awayTeamId: match.awayTeamId,
          lambdaHome: prediction.poisson.lambdaHome,
          lambdaAway: prediction.poisson.lambdaAway,
        }),
      });
      const result = await response.json() as { snapshot?: LiveSnapshot; history?: LiveSnapshot[]; error?: string };
      if (currentMatchIdentity.current !== requestedMatchIdentity || requestVersion.current !== version) return;
      if (!response.ok || !result.snapshot) throw new Error(result.error || 'تعذر تحديث التحليل المباشر');
      setSnapshot(result.snapshot);
      setHistory(Array.isArray(result.history) ? result.history : [result.snapshot]);
    } catch (err) {
      if (currentMatchIdentity.current === requestedMatchIdentity && requestVersion.current === version) {
        setError(err instanceof Error ? err.message : 'حدث خطأ أثناء التحديث');
      }
    } finally {
      if (currentMatchIdentity.current === requestedMatchIdentity && requestVersion.current === version) setLoading(false);
    }
  };

  const modeLabel = snapshot?.analysisMode === 'pre_match'
    ? 'تحليل قبل بداية المباراة'
    : snapshot?.analysisMode === 'live'
      ? 'تحليل أثناء المباراة'
      : snapshot?.analysisMode === 'too_late'
        ? 'توقف التحليل لأن المباراة وصلت لآخر خمس دقائق'
        : snapshot?.analysisMode === 'finished'
          ? 'المباراة انتهت'
          : 'حالة المباراة غير واضحة';

  return <section className="rounded-2xl border border-cyan-500/30 bg-[#101a29] p-4 sm:p-5 space-y-4">
    <div className="space-y-3">
      <div>
        <h3 className="font-bold text-slate-50">تحليل مباشر</h3>
        <p className="mt-1 text-xs text-slate-400">تحليل مستقل يعاود الحساب عند كل ضغطة ويحفظ النتيجة، دون تغيير تحليل Poisson الأصلي.</p>
      </div>
      <button
        type="button"
        onClick={() => void refresh()}
        disabled={loading}
        className="w-full rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-slate-950 disabled:opacity-50"
      >
        {loading ? 'جارٍ جلب المعطيات وإعادة الحساب...' : snapshot ? 'تحديث التحليل المباشر' : 'ابدأ التحليل المباشر'}
      </button>
    </div>

    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}

    {snapshot && <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>{modeLabel}</span>
        <span>آخر تحديث: {new Date(snapshot.fetchedAt).toLocaleString()}</span>
      </div>
      {snapshot.state === 'in' && (
        <p className="text-sm font-semibold text-slate-200">
          {snapshot.home.name} {snapshot.home.score ?? '؟'} - {snapshot.away.score ?? '؟'} {snapshot.away.name}
          {snapshot.clock ? ` · ${snapshot.clock}` : ''}
        </p>
      )}
      {snapshot.recommendation
        ? <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
            <p className="text-xs text-emerald-300">النتيجة الأقوى للتحليل الحالي</p>
            <p className="mt-2 text-lg font-bold text-white">{snapshot.recommendation.label}</p>
            <p className="mt-1 text-2xl font-extrabold text-emerald-300">{pct(snapshot.recommendation.probability)}</p>
            <p className="mt-2 text-xs leading-5 text-slate-300">{snapshot.recommendation.reason}</p>
          </div>
        : <p className="rounded-xl bg-slate-950/60 p-3 text-sm text-amber-200">
            {snapshot.analysisMode === 'too_late'
              ? 'ما غاديش نعطيك اختيار فآخر خمس دقائق من المباراة.'
              : snapshot.analysisMode === 'finished'
                ? 'المباراة سالات، ما كاينش توقع مباشر جديد.'
                : 'ما كاين حتى اختيار قوي كافي فهاد التحليل. الأفضل ما نعطيوش اختيار بالإجبار.'}
          </p>}
      <p className="text-xs leading-5 text-slate-400">{snapshot.calculationNote}</p>
      {history.length > 1 && (
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer">اللقطات السابقة المحفوظة ({history.length - 1})</summary>
          <div className="mt-2 space-y-2">
            {history.slice(1).map((item) => (
              <p key={item.fetchedAt}>
                {new Date(item.fetchedAt).toLocaleString()} · {item.recommendation
                  ? `${item.recommendation.label} (${pct(item.recommendation.probability)})`
                  : item.analysisMode === 'too_late' ? 'آخر دقائق المباراة' : 'لا يوجد اختيار قوي'}
              </p>
            ))}
          </div>
        </details>
      )}
    </>}

    {!snapshot && !loading && <p className="text-xs text-slate-400">اضغط على الزر باش يجيب آخر المعطيات ويحسب ليك توقع مستقل. ما كاين حتى تحديث تلقائي.</p>}
  </section>;
}
