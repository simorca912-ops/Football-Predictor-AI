import {
  AlertTriangle,
  ArrowUpLeft,
  Award,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { PredictionResponse } from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface BettingAnalysisPageProps {
  data: PredictionResponse;
  showDeepAuditLink: boolean;
  historicalMode?: boolean;
  onOpenDeepAudit?: () => void;
  onOpenBettingMarkets?: () => void;
}

export function BettingAnalysisPage({
  data,
  historicalMode = false,
  onOpenDeepAudit,
  onOpenBettingMarkets,
}: BettingAnalysisPageProps) {
  const {
    league,
    home,
    away,
    poisson,
    bestBet,
    probabilityValidation,
    dataQuality,
    warnings,
    aiAnalysis,
  } = data;

  const activePoisson = aiAnalysis?.aiPoisson ?? poisson;
  const stage1 = aiAnalysis?.stage1RawAnalysis;
  const stage2 = aiAnalysis?.stage2Decision;

  const hasRecommendation = aiAnalysis
    ? Boolean(
        stage2?.hasRecommendation &&
          stage2.selectedMarketLabelAr &&
          stage2.aiEstimatedProbPct !== null &&
          !probabilityValidation.haltBestBet
      )
    : Boolean(bestBet.hasClearBet && !bestBet.haltedByValidation && !probabilityValidation.haltBestBet);

  const selectedMarketLabel = aiAnalysis
    ? stage2?.selectedMarketLabelAr
    : bestBet.selectedMarketLabel;

  const estimatedProbPct = aiAnalysis
    ? stage2?.aiEstimatedProbPct
    : bestBet.poissonProbPct;

  const shortExplanation = aiAnalysis
    ? stage2?.shortExplanationAr || stage2?.noBetReasonAr || ''
    : bestBet.reasons[0] ||
      bestBet.haltReason ||
      bestBet.noBetReasons[0] ||
      'لا يوجد سوق يحقق الأفضلية الإحصائية المطلوبة.';

  const noBetMessage = aiAnalysis
    ? stage2?.noBetReasonAr ||
      stage2?.shortExplanationAr ||
      'لم تتوفر معطيات كافية أو أفضلية واضحة لأي من الأسواق الثلاثة، لذلك لم يفرض الذكاء الاصطناعي رهانا.'
    : bestBet.haltReason ||
      bestBet.noBetReasons[0] ||
      'لا يوجد سوق يملك فارقاً إحصائياً واضحاً ومستقراً بناءً على البيانات المتوفرة.';

  const confidenceScore = stage1?.dataConfidenceScore ?? dataQuality.score;
  const confidenceLabel =
    stage1?.dataConfidenceLabel ??
    (dataQuality.reliabilityLabel === 'موثوقية عالية'
      ? 'عالية'
      : dataQuality.reliabilityLabel === 'موثوقية متوسطة'
        ? 'متوسطة'
        : 'محدودة');

  const confidenceColorClass =
    confidenceLabel === 'عالية'
      ? 'text-emerald-400'
      : confidenceLabel === 'متوسطة'
        ? 'text-amber-300'
        : 'text-red-400';

  const expectedTotalGoals = Number(
    (
      activePoisson.unifiedMarkets?.expectedTotalGoals ??
      activePoisson.lambdaHome + activePoisson.lambdaAway
    ).toFixed(2)
  );

  const comparison = stage1?.teamComparison;

  return (
    <div className="space-y-4">
      <section
        aria-label={
          aiAnalysis
            ? 'النتيجة النهائية للتحليل الذكي'
            : 'النتيجة النهائية لنموذج Poisson الرياضي'
        }
        className="bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5"
      >
        {/* Match & Teams Summary + Separate Data Confidence */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center -space-x-2 space-x-reverse shrink-0">
              <TeamLogo logo={home.team.logo} name={home.team.nameAr} size="sm" />
              <TeamLogo logo={away.team.logo} name={away.team.nameAr} size="sm" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-slate-400 truncate">
                {league.nameAr} · {league.countryAr}
              </p>
              <h2 className="text-base sm:text-lg font-bold text-slate-50 truncate">
                {home.team.nameAr} <span className="text-slate-500 font-normal">ضد</span> {away.team.nameAr}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <ShieldCheck className={`w-4 h-4 shrink-0 ${confidenceColorClass}`} aria-hidden="true" />
            <span className="text-slate-400">ثقة جودة البيانات:</span>
            <span className={`font-bold font-num ${confidenceColorClass}`}>
              {confidenceLabel} ({confidenceScore}%)
            </span>
          </div>
        </div>

        {aiAnalysis && (aiAnalysis.provider === 'groq' || aiAnalysis.provider === 'cloudflare') && (
          <div
            role="status"
            className="bg-sky-950/25 border border-sky-700/50 rounded-xl px-4 py-3 text-xs text-sky-200 flex items-start gap-2.5"
          >
            <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                تم التحليل عبر محرك {aiAnalysis.provider === 'cloudflare' ? 'Cloudflare Workers AI' : 'Groq الاحتياطي'} ({aiAnalysis.modelName}) مع الحفاظ على حسابات Poisson
              </p>
              {aiAnalysis.fallbackReason && (
                <p className="text-[11px] text-sky-200/80 mt-0.5">
                  سبب التحويل: {aiAnalysis.fallbackReason}
                </p>
              )}
            </div>
          </div>
        )}

        {!historicalMode && ((data.aiStatus && !data.aiStatus.available) || !aiAnalysis) ? (
          <div
            role="status"
            className="bg-amber-950/25 border border-amber-700/50 rounded-xl px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                تحذير: تعذر التحليل عبر Gemini وGroq وCloudflare Workers AI — تم إنشاء هذا التوقع باستخدام نموذج Poisson الرياضي فقط (بدون تحليل الذكاء الاصطناعي)
              </p>
              {data.aiStatus?.errorMessage && (
                <p className="text-[11px] text-amber-200/80 mt-0.5">
                  سبب التعذر ({data.aiStatus.errorCode || 'ERROR'}): {data.aiStatus.errorMessage}
                </p>
              )}
            </div>
          </div>
        ) : null}

        {/* 1. Selected Betting Market & Short Explanation */}
        {!hasRecommendation || !selectedMarketLabel || estimatedProbPct === null ? (
          <div className="bg-[#090D16] border border-amber-500/40 rounded-xl p-5 space-y-2.5">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="text-base font-bold text-amber-200">
                  لا توجد توصية رهان لهذه المباراة
                </p>
                <p className="text-sm text-slate-200 leading-relaxed">{noBetMessage}</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-[#090D16] border border-emerald-500/45 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
                  <Award className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {aiAnalysis
                      ? aiAnalysis.provider === 'cloudflare'
                        ? 'سوق الرهان المختار (تحليل Cloudflare Workers AI + Poisson)'
                        : aiAnalysis.provider === 'groq'
                          ? 'سوق الرهان المختار (تحليل Groq الاحتياطي + Poisson)'
                          : 'سوق الرهان المختار (تحليل Gemini AI + Poisson)'
                      : 'سوق الرهان المختار (نموذج Poisson الرياضي فقط)'}
                  </span>
                </p>
                <p className="text-xl sm:text-2xl font-bold text-slate-50">
                  {selectedMarketLabel}
                </p>
              </div>

              <div className="sm:text-left shrink-0 bg-[#111827] border border-slate-800 rounded-xl px-4 py-3">
                <p className="text-[11px] text-slate-400">الاحتمال المقدر (Poisson)</p>
                <p className="text-2xl sm:text-3xl font-bold text-emerald-400 font-num">
                  {estimatedProbPct}%
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800/80 space-y-1">
              <p className="text-xs font-semibold text-slate-400">تفسير القرار</p>
              <p className="text-sm text-slate-200 leading-relaxed">{shortExplanation}</p>
            </div>
          </div>
        )}

        {/* 2. Win / Draw / Loss Probabilities & Expected Goals Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          {/* 1X2 Probabilities */}
          <div className="lg:col-span-7 bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3">
            <p className="text-xs font-bold text-slate-200">احتمالات نتيجة المباراة (فوز / تعادل / خسارة)</p>
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="bg-[#111827] border border-slate-800/90 rounded-lg p-3">
                <p className="text-[11px] text-slate-400 truncate">فوز {home.team.nameAr}</p>
                <p className="text-lg font-extrabold font-num text-emerald-400 mt-1">
                  {activePoisson.homeWinProb}%
                </p>
              </div>
              <div className="bg-[#111827] border border-slate-800/90 rounded-lg p-3">
                <p className="text-[11px] text-slate-400">التعادل</p>
                <p className="text-lg font-extrabold font-num text-slate-200 mt-1">
                  {activePoisson.drawProb}%
                </p>
              </div>
              <div className="bg-[#111827] border border-slate-800/90 rounded-lg p-3">
                <p className="text-[11px] text-slate-400 truncate">فوز {away.team.nameAr}</p>
                <p className="text-lg font-extrabold font-num text-sky-400 mt-1">
                  {activePoisson.awayWinProb}%
                </p>
              </div>
            </div>
            <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-800">
              <div
                style={{ width: `${activePoisson.homeWinProb}%` }}
                className="bg-emerald-400 h-full"
                title={`فوز ${home.team.nameAr}: ${activePoisson.homeWinProb}%`}
              />
              <div
                style={{ width: `${activePoisson.drawProb}%` }}
                className="bg-slate-500 h-full"
                title={`تعادل: ${activePoisson.drawProb}%`}
              />
              <div
                style={{ width: `${activePoisson.awayWinProb}%` }}
                className="bg-sky-400 h-full"
                title={`فوز ${away.team.nameAr}: ${activePoisson.awayWinProb}%`}
              />
            </div>
          </div>

          {/* Expected Goals + BTTS + Over 2.5 */}
          <div className="lg:col-span-5 bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3">
            <p className="text-xs font-bold text-slate-200">الأهداف المتوقعة واحتمالات الأهداف</p>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="bg-[#111827] border border-slate-800/90 rounded-lg p-2.5">
                <p className="text-[10px] text-slate-400 truncate">{home.team.nameAr}</p>
                <p className="text-base font-bold font-num text-emerald-400 mt-0.5">
                  {activePoisson.lambdaHome.toFixed(2)}
                </p>
              </div>
              <div className="bg-[#111827] border border-slate-800/90 rounded-lg p-2.5">
                <p className="text-[10px] text-slate-400 truncate">{away.team.nameAr}</p>
                <p className="text-base font-bold font-num text-sky-400 mt-0.5">
                  {activePoisson.lambdaAway.toFixed(2)}
                </p>
              </div>
              <div className="bg-[#111827] border border-slate-800/90 rounded-lg p-2.5">
                <p className="text-[10px] text-slate-400">إجمالي الأهداف</p>
                <p className="text-base font-bold font-num text-slate-100 mt-0.5">
                  {expectedTotalGoals.toFixed(2)}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs pt-0.5">
              <div className="flex items-center justify-between bg-[#111827] border border-slate-800/90 rounded-lg px-3 py-2">
                <span className="text-slate-300">كلاهما يسجل (BTTS)</span>
                <span className="font-bold font-num text-emerald-400">
                  {activePoisson.bttsYesProb}%
                </span>
              </div>
              <div className="flex items-center justify-between bg-[#111827] border border-slate-800/90 rounded-lg px-3 py-2">
                <span className="text-slate-300">أكثر من 2.5 هدف</span>
                <span className="font-bold font-num text-slate-100">
                  {activePoisson.over25Prob}%
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 3. Most Likely Exact Scores */}
        {activePoisson.topCorrectScores.length > 0 && (
          <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-200">النتائج الدقيقة الأكثر احتمالاً</p>
              <span className="text-[11px] text-slate-400">ترتيب نموذج بواسون</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {activePoisson.topCorrectScores.slice(0, 5).map((sc, idx) => (
                <div
                  key={`${sc.homeGoals}-${sc.awayGoals}`}
                  className={`rounded-lg p-2.5 text-center border ${
                    idx === 0
                      ? 'bg-emerald-950/25 border-emerald-500/45'
                      : 'bg-[#111827] border-slate-800/90'
                  }`}
                >
                  <p className="text-base font-extrabold font-num text-slate-100" dir="ltr">
                    {sc.homeGoals} - {sc.awayGoals}
                  </p>
                  <p
                    className={`text-xs font-bold font-num mt-0.5 ${
                      idx === 0 ? 'text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    {sc.probability}%
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 4. Independent AI Team Comparison */}
        {comparison && (
          <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <p className="text-xs sm:text-sm font-bold text-slate-100">
                مقارنة الفريقين المستقلة (الذكاء الاصطناعي)
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3 space-y-1">
                <p className="font-bold text-emerald-400">الهجوم الأقوى</p>
                <p className="text-slate-300 leading-relaxed">{comparison.strongerAttackAr}</p>
              </div>
              <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3 space-y-1">
                <p className="font-bold text-emerald-400">الدفاع الأقوى</p>
                <p className="text-slate-300 leading-relaxed">{comparison.strongerDefenseAr}</p>
              </div>
              <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3 space-y-1">
                <p className="font-bold text-slate-200">أداء الأرض والخارج</p>
                <p className="text-slate-300 leading-relaxed">{comparison.venuePerformanceEdgeAr}</p>
              </div>
              <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3 space-y-1">
                <p className="font-bold text-slate-200">جودة المنافسين السابقين</p>
                <p className="text-slate-300 leading-relaxed">
                  {comparison.opponentStrengthComparisonAr}
                </p>
              </div>
              <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3 space-y-1">
                <p className="font-bold text-emerald-400">الأقرب للفوز</p>
                <p className="text-slate-300 leading-relaxed">{comparison.moreLikelyWinnerAr}</p>
              </div>
              <div className="bg-[#111827] border border-slate-800/80 rounded-lg p-3 space-y-1">
                <p className="font-bold text-slate-200">التوقع التهديفي للطرفين</p>
                <p className="text-slate-300 leading-relaxed">{comparison.expectedGoalsOutlookAr}</p>
              </div>
            </div>
          </div>
        )}

        {/* Confidence Clarification & Missing/Unverified Data Warnings */}
        <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-300 font-semibold">
              درجة الثقة في جودة البيانات المتاحة:{' '}
              <span className={`font-num font-bold ${confidenceColorClass}`}>
                {confidenceScore}% ({confidenceLabel})
              </span>
            </span>
            <span className="text-[11px] text-slate-500">
              تقيس اكتمال البيانات لا ضمان النتيجة
            </span>
          </div>

          {warnings.length > 0 && (
            <div className="pt-2 border-t border-slate-800/70 space-y-1">
              <p className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>ملاحظات نقص أو قيود البيانات</span>
              </p>
              <ul className="space-y-1 text-xs text-slate-300 pr-4 list-disc">
                {warnings.slice(0, 3).map((w) => (
                  <li key={w.code}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {onOpenBettingMarkets && (
          <div className="pt-1">
            <button
              type="button"
              onClick={onOpenBettingMarkets}
              className="w-full min-h-[58px] px-5 py-3 rounded-2xl bg-gradient-to-r from-emerald-950/70 to-[#111827] hover:from-emerald-900/70 border-2 border-emerald-400/70 text-sm sm:text-base font-extrabold text-emerald-300 inline-flex items-center justify-between gap-3 transition-colors cursor-pointer shadow-lg shadow-emerald-950/20"
            >
              <span className="flex items-center gap-2">🎯 أسواق الرهان <span className="text-[11px] font-medium text-emerald-100/70">عرض جميع الأسواق والنسب</span></span>
              <ArrowUpLeft className="w-5 h-5 shrink-0" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Link to Separate Advanced Analysis Page */}
        {onOpenDeepAudit && (
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onOpenDeepAudit}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-400/10 hover:bg-emerald-400/20 border border-emerald-500/35 text-xs sm:text-sm font-bold text-emerald-300 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <span>عرض صفحة التحليل المتقدم والتفاصيل الإحصائية</span>
              <ArrowUpLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
