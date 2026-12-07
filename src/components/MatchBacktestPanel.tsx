import type { BacktestPredictionRecord } from '../shared/types.ts';

interface MatchBacktestPanelProps {
  savedRecord: BacktestPredictionRecord | null;
  savedRecordLoading: boolean;
  historicalRecord: BacktestPredictionRecord | null;
  error: string | null;
}

function ProbabilityRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-slate-400">{label}</span>
      <strong className="font-num text-slate-100">{value.toFixed(1)}%</strong>
    </div>
  );
}

function PredictionSnapshot({ record, title, historical = false }: {
  record: BacktestPredictionRecord;
  title: string;
  historical?: boolean;
}) {
  const p = record.adjustedPoisson;
  const markets = p.unifiedMarkets;
  const strength = record.strengthSnapshot;
  return (
    <section className="rounded-2xl border border-slate-800 bg-[#111827] p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-slate-100">{title}</h3>
        {historical && (
          <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-200">
            تحليل تاريخي، ماشي توقع حي
          </span>
        )}
      </div>
      <div className="flex items-center justify-center gap-3 text-center">
        <div className="min-w-0 flex-1">
          {record.homeLogo && <img src={record.homeLogo} alt="" className="mx-auto mb-2 h-10 w-10 object-contain" />}
          <p className="font-bold text-slate-100">{record.homeTeamNameAr}</p>
          {strength && <p className="mt-1 text-xs text-slate-400">الترتيب: {strength.homeRank ?? 'غير متوفر'}</p>}
        </div>
        <span className="text-xs font-bold text-slate-500">ضد</span>
        <div className="min-w-0 flex-1">
          {record.awayLogo && <img src={record.awayLogo} alt="" className="mx-auto mb-2 h-10 w-10 object-contain" />}
          <p className="font-bold text-slate-100">{record.awayTeamNameAr}</p>
          {strength && <p className="mt-1 text-xs text-slate-400">الترتيب: {strength.awayRank ?? 'غير متوفر'}</p>}
        </div>
      </div>
      {historical && (
        <p className="rounded-xl bg-sky-500/5 p-3 text-xs leading-6 text-sky-100/80">
          إعادة بناء تاريخية باستعمال المباريات المكتملة قبل موعد الانطلاق فقط. نتيجة المباراة المستهدفة وأحداثها الحية والمباريات اللاحقة لم تدخل في حساب التوقع. هذا العرض يبيّن كل مؤشرات Poisson المحفوظة في السجل التاريخي، ولا يختلق معلومات غيابات أو تشكيلات غير متاحة تاريخياً.
        </p>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">{record.actualResult ? 'النتيجة الرسمية للمقارنة' : 'حالة المباراة'}</p>
          <p className="text-xl font-black font-num text-emerald-300" dir="ltr">
            {record.actualResult ? String(record.actualResult.homeGoals) + ' - ' + String(record.actualResult.awayGoals) : 'جارية'}
          </p>
        </div>
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">أفضل سوق حسب السجل</p>
          <p className="text-sm font-bold text-slate-100">{record.bestBet?.marketLabel ?? 'لا يوجد اختيار قوي'}</p>
          {record.bestBet?.poissonProbPct != null && <p className="mt-1 text-xs text-emerald-300">{record.bestBet.poissonProbPct.toFixed(1)}%</p>}
        </div>
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">وقت بناء التوقع</p>
          <p className="text-xs font-num text-slate-200">{new Date(record.predictedAt).toLocaleString('ar-MA')}</p>
        </div>
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">النتيجة الدقيقة الأعلى</p>
          <p className="text-xl font-black font-num text-slate-100" dir="ltr">
            {p.topCorrectScores?.[0] ? String(p.topCorrectScores[0].homeGoals) + ' - ' + String(p.topCorrectScores[0].awayGoals) : '—'}
          </p>
          {p.topCorrectScores?.[0] && <p className="mt-1 text-xs text-slate-400">{p.topCorrectScores[0].probability.toFixed(1)}%</p>}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-xl bg-[#090D16] p-4 space-y-2">
          <h4 className="text-sm font-bold text-slate-200">احتمالات النتيجة 1X2</h4>
          <ProbabilityRow label="فوز المحلي" value={p.homeWinProb} />
          <ProbabilityRow label="التعادل" value={p.drawProb} />
          <ProbabilityRow label="فوز الضيف" value={p.awayWinProb} />
        </div>
        <div className="rounded-xl bg-[#090D16] p-4 space-y-2">
          <h4 className="text-sm font-bold text-slate-200">أسواق الأهداف وBTTS</h4>
          <ProbabilityRow label="Over 1.5" value={markets?.over15Prob ?? p.over15Prob} />
          <ProbabilityRow label="Under 1.5" value={markets?.under15Prob ?? Math.max(0, 100 - p.over15Prob)} />
          <ProbabilityRow label="Over 2.5" value={p.over25Prob} />
          <ProbabilityRow label="Under 2.5" value={markets?.under25Prob ?? Math.max(0, 100 - p.over25Prob)} />
          <ProbabilityRow label="Over 3.5" value={markets?.over35Prob ?? Math.max(0, 100 - p.under35Prob)} />
          <ProbabilityRow label="Under 3.5" value={p.under35Prob} />
          <ProbabilityRow label="BTTS نعم" value={p.bttsYesProb} />
          <ProbabilityRow label="BTTS لا" value={p.bttsNoProb} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-xl bg-[#090D16] p-4 space-y-2">
          <h4 className="text-sm font-bold text-slate-200">الأهداف المتوقعة وقوة الفريقين</h4>
          <div className="flex justify-between gap-3 text-sm"><span className="text-slate-400">{record.homeTeamNameAr} · Lambda</span><strong className="font-num text-slate-100">{p.lambdaHome.toFixed(2)}</strong></div>
          <div className="flex justify-between gap-3 text-sm"><span className="text-slate-400">{record.awayTeamNameAr} · Lambda</span><strong className="font-num text-slate-100">{p.lambdaAway.toFixed(2)}</strong></div>
          {strength && <>
            <div className="my-2 border-t border-slate-800" />
            <p className="text-xs font-semibold text-slate-400">قوة الهجوم والدفاع المحسوبة تاريخياً</p>
            <div className="flex justify-between gap-2 text-xs"><span className="text-slate-400">هجوم المحلي / دفاعه</span><strong className="font-num">{strength.homeAttackStrength.toFixed(2)} / {strength.homeDefenseStrength.toFixed(2)}</strong></div>
            <div className="flex justify-between gap-2 text-xs"><span className="text-slate-400">هجوم الضيف / دفاعه</span><strong className="font-num">{strength.awayAttackStrength.toFixed(2)} / {strength.awayDefenseStrength.toFixed(2)}</strong></div>
            <div className="flex justify-between gap-2 text-xs"><span className="text-slate-400">عينة مباريات المحلي</span><strong className="font-num">{strength.homeSampleMatches}</strong></div>
            <div className="flex justify-between gap-2 text-xs"><span className="text-slate-400">عينة مباريات الضيف</span><strong className="font-num">{strength.awaySampleMatches}</strong></div>
          </>}
        </div>
        <div className="rounded-xl bg-[#090D16] p-4 space-y-2">
          <h4 className="text-sm font-bold text-slate-200">النتائج الدقيقة الأكثر احتمالاً</h4>
          {(p.topCorrectScores ?? []).slice(0, 8).map((item) => (
            <div key={String(item.homeGoals) + '-' + String(item.awayGoals)} className="flex items-center justify-between gap-3 text-sm">
              <span className="font-num text-slate-100" dir="ltr">{item.homeGoals} - {item.awayGoals}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                <div className="h-full rounded-full bg-emerald-400" style={{ width: Math.max(0, Math.min(100, item.probability)) + '%' }} />
              </div>
              <strong className="font-num text-slate-200">{item.probability.toFixed(1)}%</strong>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 p-3 space-y-1">
        <p className="text-xs text-slate-400">مرجع الدوري</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-300">
          <span>متوسط أهداف أصحاب الأرض: <strong className="font-num">{p.leagueAvgHomeGoals.toFixed(2)}</strong></span>
          <span>متوسط أهداف الضيوف: <strong className="font-num">{p.leagueAvgAwayGoals.toFixed(2)}</strong></span>
          {strength && <span>حجم الدوري في تاريخ المباراة: <strong className="font-num">{strength.leagueSize}</strong></span>}
        </div>
        {(p.usedLeagueBaselineFallback || strength?.usedLeagueBaselineFallback) && (
          <p className="text-xs text-amber-300">تنبيه: استُعمل متوسط بديل للدوري بسبب نقص البيانات التاريخية.</p>
        )}
        {record.hasAbsenceAdjustment && (
          <p className="text-xs text-amber-200">{record.absenceSummaryNote}</p>
        )}
        {!record.hasAbsenceAdjustment && (
          <p className="text-xs text-slate-400">لم يُطبّق تعديل غيابات تاريخي غير موثق.</p>
        )}
      </div>

      {record.status === 'pending' && (
        <p className="text-xs text-sky-200">النتيجة الحية لم تدخل في الحساب. يمكن مقارنة هذا التوقع بالنتيجة النهائية بعد انتهاء المباراة.</p>
      )}
      {!historical && record.evaluation?.adjusted && (
        <p className="text-xs text-slate-300">
          {record.evaluation.adjusted.hit1X2 ? '✓' : '✕'} مقارنة توقع 1X2 بالنتيجة الرسمية
          {' · '}
          {record.evaluation.adjusted.hitOver25 ? '✓' : '✕'} مقارنة Over 2.5
          {' · '}
          {record.evaluation.adjusted.hitBtts ? '✓' : '✕'} مقارنة BTTS
        </p>
      )}
    </section>
  );
}

export function MatchBacktestPanel({ savedRecord, savedRecordLoading, historicalRecord, error }: MatchBacktestPanelProps) {
  return (
    <div className="space-y-4">
      {savedRecordLoading ? (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 text-sm text-slate-300">
          جاري البحث عن التوقع الأصلي ومزامنة النتيجة الرسمية...
        </div>
      ) : savedRecord ? (
        <PredictionSnapshot record={savedRecord} title="التوقع الحقيقي المحفوظ قبل المباراة" />
      ) : (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-100">
ما تسجلش توقع أصلي قبل انطلاق المباراة. التحليل المعروض هنا إعادة بناء مستقلة من البيانات السابقة للبداية.
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {historicalRecord && (
        <PredictionSnapshot record={historicalRecord} title="تحليل المباراة من بيانات ما قبل البداية" historical />
      )}
    </div>
  );
}
