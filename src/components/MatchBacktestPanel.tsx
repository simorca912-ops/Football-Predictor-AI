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
  const score = p.topCorrectScores?.[0];
  return (
    <section className="rounded-2xl border border-slate-800 bg-[#111827] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-slate-100">{title}</h3>
        {historical && (
          <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-xs font-semibold text-sky-200">
            تحليل تاريخي، ماشي توقع حي
          </span>
        )}
      </div>
      {historical && (
        <p className="text-xs leading-6 text-sky-100/80">
          اختبار رجعي باستعمال البيانات المتاحة قبل انطلاق المباراة فقط. النتيجة الحالية والمباريات اللاحقة لم تدخل في حساب التوقع.
        </p>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">{record.actualResult ? 'النتيجة الرسمية' : 'حالة المباراة'}</p>
          <p className="text-xl font-black font-num text-emerald-300" dir="ltr">
            {record.actualResult ? String(record.actualResult.homeGoals) + ' - ' + String(record.actualResult.awayGoals) : 'جارية'}
          </p>
        </div>
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">الاختيار</p>
          <p className="text-sm font-bold text-slate-100">
            {record.bestBet?.marketLabel ?? 'لا يوجد اختيار قوي'}
          </p>
        </div>
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">وقت الحساب</p>
          <p className="text-xs font-num text-slate-200">{new Date(record.predictedAt).toLocaleString('ar-MA')}</p>
        </div>
        <div className="rounded-xl bg-[#090D16] p-3">
          <p className="text-xs text-slate-400 mb-1">أقرب نتيجة دقيقة</p>
          <p className="text-xl font-black font-num text-slate-100" dir="ltr">
            {score ? String(score.homeGoals) + ' - ' + String(score.awayGoals) : '—'}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="rounded-xl bg-[#090D16] p-3 space-y-2">
          <p className="text-xs font-bold text-slate-300">احتمالات 1X2</p>
          <ProbabilityRow label="فوز المحلي" value={p.homeWinProb} />
          <ProbabilityRow label="التعادل" value={p.drawProb} />
          <ProbabilityRow label="فوز الضيف" value={p.awayWinProb} />
        </div>
        <div className="rounded-xl bg-[#090D16] p-3 space-y-2">
          <p className="text-xs font-bold text-slate-300">الأهداف</p>
          <ProbabilityRow label="Over 2.5" value={p.over25Prob} />
          <ProbabilityRow label="Under 3.5" value={p.under35Prob} />
          <ProbabilityRow label="BTTS" value={p.bttsYesProb} />
        </div>
        <div className="rounded-xl bg-[#090D16] p-3 space-y-2">
          <p className="text-xs font-bold text-slate-300">Lambda</p>
          <div className="flex justify-between text-sm"><span className="text-slate-400">المحلي</span><strong className="font-num">{p.lambdaHome.toFixed(2)}</strong></div>
          <div className="flex justify-between text-sm"><span className="text-slate-400">الضيف</span><strong className="font-num">{p.lambdaAway.toFixed(2)}</strong></div>
        </div>
      </div>
      {record.status === 'pending' && (
        <p className="text-xs text-sky-200">النتيجة الحية لم تدخل في الحساب. يمكن مقارنة التوقع بالنتيجة النهائية بعد انتهاء المباراة.</p>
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
