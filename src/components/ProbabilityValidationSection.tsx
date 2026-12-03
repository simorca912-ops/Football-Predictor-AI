import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { ProbabilityValidationReport } from '../shared/types.ts';

interface ProbabilityValidationSectionProps {
  validation: ProbabilityValidationReport;
}

function statusMeta(status: 'passed' | 'warning' | 'failed') {
  if (status === 'passed') {
    return {
      label: 'ناجح',
      color: 'text-emerald-400',
      Icon: CheckCircle2,
    };
  }
  if (status === 'warning') {
    return {
      label: 'تنبيه',
      color: 'text-amber-300',
      Icon: AlertTriangle,
    };
  }
  return {
    label: 'فشل',
    color: 'text-red-400',
    Icon: XCircle,
  };
}

export function ProbabilityValidationSection({
  validation,
}: ProbabilityValidationSectionProps) {
  const {
    overallStatus,
    haltBestBet,
    haltReason,
    tests,
    detectedErrors,
    originalVsAdjustedAudit,
  } = validation;

  const baseP = originalVsAdjustedAudit.baselinePoisson;
  const adjP = originalVsAdjustedAudit.adjustedPoisson;

  return (
    <section
      id="validation-section"
      aria-label="Probability Validation — اختبارات اتساق الاحتمالات واستقلالية النموذج"
      className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div>
          <p className="text-xs font-medium text-slate-400" dir="ltr">
            Probability &amp; Odds-Independence Validation
          </p>
          <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2 mt-0.5">
            <ClipboardCheck className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>اختبارات اتساق الاحتمالات واستقلالية النموذج عن الكوط</span>
          </h3>
        </div>

        <div
          className={`px-3.5 py-2 rounded-xl border text-xs font-bold shrink-0 flex items-center gap-1.5 ${
            overallStatus === 'passed'
              ? 'bg-emerald-950/35 border-emerald-500/45 text-emerald-300'
              : overallStatus === 'passed_with_warnings'
                ? 'bg-amber-950/30 border-amber-500/45 text-amber-200'
                : 'bg-red-950/35 border-red-500/50 text-red-300'
          }`}
        >
          {overallStatus === 'passed' ? (
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : overallStatus === 'passed_with_warnings' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {overallStatus === 'passed'
              ? 'اجتاز جميع الاختبارات الرياضية والاستقلالية'
              : overallStatus === 'passed_with_warnings'
                ? 'اتساق رياضي سليم مع تنبيه'
                : 'فشل التحقق — تم إيقاف ترشيح Best Bet'}
          </span>
        </div>
      </div>

      {/* Halt Notice */}
      {haltBestBet && haltReason && (
        <div className="bg-red-950/30 border border-red-500/45 rounded-xl p-4 flex items-start gap-3 text-xs text-red-200">
          <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-bold text-sm text-red-200">
              تم إيقاف الترشيح بسبب عدم اتساق البيانات الرياضية في النموذج
            </p>
            <p className="leading-relaxed text-red-300">{haltReason}</p>
          </div>
        </div>
      )}

      {/* Automated Validation Checklist Table */}
      <div className="overflow-x-auto border border-slate-800 rounded-xl bg-[#090D16]/70">
        <table className="w-full min-w-[740px] text-right border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] text-slate-400">
              <th className="py-2.5 px-3 font-medium">الاختبار التلقائي</th>
              <th className="py-2.5 px-2.5 font-medium text-center">الحالة</th>
              <th className="py-2.5 px-2.5 font-medium">النتيجة المقاسة</th>
              <th className="py-2.5 px-2.5 font-medium">القاعدة المرجعية</th>
              <th className="py-2.5 px-3 font-medium">التفصيل</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {tests.map((t) => {
              const meta = statusMeta(t.status);
              const Icon = meta.Icon;
              return (
                <tr key={t.key}>
                  <td className="py-2.5 px-3 font-semibold text-slate-100 whitespace-nowrap">
                    {t.label}
                  </td>
                  <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                    <span className={`inline-flex items-center gap-1 font-bold ${meta.color}`}>
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{meta.label}</span>
                    </span>
                  </td>
                  <td className="py-2.5 px-2.5 font-num text-slate-200">{t.measuredValue}</td>
                  <td className="py-2.5 px-2.5 text-slate-400">{t.expectedRule}</td>
                  <td className="py-2.5 px-3 text-slate-300 leading-relaxed">{t.detail}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Detected Errors */}
      <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-4 space-y-2.5 text-xs">
        <h4 className="text-sm font-bold text-slate-100">قائمة الأخطاء والتضاربات المكتشفة</h4>
        {detectedErrors.length === 0 ? (
          <div className="flex items-center gap-2 text-emerald-400 pt-1">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              لم تُكتشف أي أخطاء اتساق في احتمالات بواسون، مع تأكيد الفصل الكامل عن الكوط وأسعار شركات المراهنات.
            </span>
          </div>
        ) : (
          <ul className="space-y-1.5 text-red-300 pr-4 list-disc leading-relaxed">
            {detectedErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Preserved Original Baseline vs Final Adjusted Calculations for Comparison */}
      <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-slate-100">
            حفظ الحسابات الأصلية للمقارنة (النموذج الأساسي مقابل النموذج الموحد المعتمد)
          </h4>
          <span className="text-[11px] font-num text-slate-400">
            تغطية المصفوفة ({adjP.unifiedMarkets?.maxGoalsGrid ? `${adjP.unifiedMarkets.maxGoalsGrid + 1}×${adjP.unifiedMarkets.maxGoalsGrid + 1}` : '11×11'}): {originalVsAdjustedAudit.rawMatrixMassPct}% · متبقي البتر: {originalVsAdjustedAudit.truncationResidualPct}%
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-right border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                <th className="py-2 font-medium">المؤشر</th>
                <th className="py-2 font-medium text-center">الحساب الأصلي (قبل الغيابات/التشكيلة)</th>
                <th className="py-2 font-medium text-center">الحساب الموحد المعتمد الآن</th>
                <th className="py-2 font-medium text-left">حالة التعديل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-num">
              <tr>
                <td className="py-2 font-sans text-slate-300">الأهداف المتوقعة (λ المضيف - λ الضيف)</td>
                <td className="py-2 text-center text-slate-300" dir="ltr">
                  {baseP.lambdaHome.toFixed(2)} - {baseP.lambdaAway.toFixed(2)}
                </td>
                <td className="py-2 text-center text-emerald-300 font-bold" dir="ltr">
                  {adjP.lambdaHome.toFixed(2)} - {adjP.lambdaAway.toFixed(2)}
                </td>
                <td className="py-2 text-left font-sans text-slate-400">
                  {originalVsAdjustedAudit.absenceAdjustmentApplied ? 'معدّل بالغيابات المؤكدة' : 'مطابق للأصل'}
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-300">نتيجة المباراة 1 / X / 2</td>
                <td className="py-2 text-center text-slate-300" dir="ltr">
                  {baseP.homeWinProb}% / {baseP.drawProb}% / {baseP.awayWinProb}%
                </td>
                <td className="py-2 text-center text-slate-100 font-bold" dir="ltr">
                  {adjP.homeWinProb}% / {adjP.drawProb}% / {adjP.awayWinProb}%
                </td>
                <td className="py-2 text-left text-slate-400">
                  مجموع = {Number((adjP.homeWinProb + adjP.drawProb + adjP.awayWinProb).toFixed(1))}%
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-300">أكثر من 1.5 / 2.5 / أقل من 3.5</td>
                <td className="py-2 text-center text-slate-300" dir="ltr">
                  {baseP.over15Prob}% / {baseP.over25Prob}% / {baseP.under35Prob}%
                </td>
                <td className="py-2 text-center text-slate-100 font-bold" dir="ltr">
                  {adjP.over15Prob}% / {adjP.over25Prob}% / {adjP.under35Prob}%
                </td>
                <td className="py-2 text-left font-sans text-slate-400">نفس مصفوفة النتائج الدقيقة</td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-300">تسجيل الفريقين BTTS (نعم / لا)</td>
                <td className="py-2 text-center text-slate-300" dir="ltr">
                  {baseP.bttsYesProb}% / {baseP.bttsNoProb}%
                </td>
                <td className="py-2 text-center text-slate-100 font-bold" dir="ltr">
                  {adjP.bttsYesProb}% / {adjP.bttsNoProb}%
                </td>
                <td className="py-2 text-left text-slate-400">
                  مجموع = {Number((adjP.bttsYesProb + adjP.bttsNoProb).toFixed(1))}%
                </td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-300">أعلى نتيجة دقيقة</td>
                <td className="py-2 text-center text-slate-300" dir="ltr">
                  {baseP.topCorrectScores[0]
                    ? `${baseP.topCorrectScores[0].homeGoals}-${baseP.topCorrectScores[0].awayGoals} (${baseP.topCorrectScores[0].probability}%)`
                    : '—'}
                </td>
                <td className="py-2 text-center text-slate-100 font-bold" dir="ltr">
                  {adjP.topCorrectScores[0]
                    ? `${adjP.topCorrectScores[0].homeGoals}-${adjP.topCorrectScores[0].awayGoals} (${adjP.topCorrectScores[0].probability}%)`
                    : '—'}
                </td>
                <td className="py-2 text-left text-slate-400">
                  أعلى 5 = {adjP.unifiedMarkets?.top5CorrectScoresSumPct ?? '—'}%
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
