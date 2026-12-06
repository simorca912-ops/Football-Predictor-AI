import { useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import type { BestBetAnalysis, BestBetSupportTier } from '../shared/types.ts';

interface BestBetSectionProps {
  bestBet: BestBetAnalysis;
  hasAiAnalysis?: boolean;
}

function tierStyle(tier: BestBetSupportTier): { text: string; box: string } {
  switch (tier) {
    case 'دعم إحصائي قوي':
      return {
        text: 'text-emerald-300',
        box: 'bg-emerald-950/35 border-emerald-500/45',
      };
    case 'دعم إحصائي متوسط':
      return {
        text: 'text-sky-300',
        box: 'bg-sky-950/35 border-sky-500/45',
      };
    case 'دعم إحصائي ضعيف':
      return {
        text: 'text-amber-300',
        box: 'bg-amber-950/35 border-amber-500/45',
      };
    case 'لا يوجد اختيار مناسب':
    default:
      return {
        text: 'text-slate-300',
        box: 'bg-slate-900/90 border-slate-700',
      };
  }
}

export function BestBetSection({ bestBet, hasAiAnalysis = false }: BestBetSectionProps) {
  const [showAllMarkets, setShowAllMarkets] = useState(false);
  const style = bestBet.haltedByValidation
    ? { text: 'text-red-300', box: 'bg-red-950/35 border-red-500/45' }
    : tierStyle(bestBet.supportTier);

  return (
    <section
      id="best-bet-section"
      aria-label="أفضل رهان في المباراة"
      className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-semibold text-emerald-400">
              {hasAiAnalysis ? 'Best Bet (Gemini AI + Poisson)' : 'Best Bet (نموذج Poisson الرياضي)'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{bestBet.matchTitle}</span>
            <span aria-hidden="true">·</span>
            <span>{bestBet.leagueNameAr}</span>
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-slate-50 flex items-center gap-2">
            <Award className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>أفضل اختيار إحصائي في المباراة (مستقل عن الكوط)</span>
          </h3>
        </div>

        <div className={`px-3.5 py-2 rounded-xl border text-xs font-bold shrink-0 self-start sm:self-center ${style.box} ${style.text}`}>
          {bestBet.haltedByValidation ? 'موقوف لحماية اتساق البيانات' : `درجة الدعم: ${bestBet.supportTier}`}
        </div>
      </div>

      {/* Main Decision Card */}
      {bestBet.haltedByValidation || !bestBet.hasClearBet ? (
        <div
          className={`rounded-2xl p-5 space-y-4 border ${
            bestBet.haltedByValidation
              ? 'bg-red-950/25 border-red-500/45'
              : 'bg-[#090D16] border-slate-700'
          }`}
        >
          <div className="flex items-start gap-3">
            <ShieldAlert
              className={`w-6 h-6 shrink-0 mt-0.5 ${
                bestBet.haltedByValidation ? 'text-red-400' : 'text-amber-400'
              }`}
              aria-hidden="true"
            />
            <div className="space-y-1.5">
              <p
                className={`text-base sm:text-lg font-bold ${
                  bestBet.haltedByValidation ? 'text-red-200' : 'text-amber-200'
                }`}
              >
                {bestBet.headline}
              </p>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {bestBet.haltedByValidation
                  ? bestBet.haltReason ??
                    'توقف المحرك تلقائياً عن إصدار ترشيح لأن أحد اختبارات الاتساق الرياضي في مصفوفة بواسون لم ينجح.'
                  : 'ما كاين edge واضح: محرك المقارنة ما كيفرضش اختيار سوق عند غياب أفضلية إحصائية كافية أو تقارب الأسواق أو تضارب الأرقام.'}
              </p>
            </div>
          </div>

          {bestBet.noBetReasons.length > 0 && (
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <p className="text-xs font-bold text-slate-200">
                {bestBet.haltedByValidation ? 'تفاصيل سبب إيقاف الترشيح:' : 'أسباب عدم ترشيح سوق واضح:'}
              </p>
              <ul className="space-y-1.5 text-xs text-slate-300 pr-4 list-disc">
                {bestBet.noBetReasons.map((reason, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {bestBet.risks.length > 0 && (
            <div className="pt-3 border-t border-slate-800 space-y-1.5">
              <p className="text-xs font-bold text-amber-300">عوامل عدم اليقين المرصودة:</p>
              <ul className="space-y-1 text-xs text-slate-400 pr-4 list-disc">
                {bestBet.risks.map((risk, idx) => (
                  <li key={idx}>{risk}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Primary Pick Headline + Separated Football Probabilities */}
          <div className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${style.box}`}>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <p className="text-xs text-slate-300 font-medium">
                  أفضل سوق إحصائي ({bestBet.selectedCategoryLabel})
                </p>
                <p className="text-xl sm:text-2xl font-bold text-slate-50 mt-0.5">
                  {bestBet.selectedMarketLabel}
                </p>
                {bestBet.modelSourceLabel && (
                  <p className="text-[11px] text-slate-400 mt-1">
                    مصدر الحساب: {bestBet.modelSourceLabel}
                  </p>
                )}
              </div>
              <div className="text-xs text-slate-300 font-num">
                درجة التوازن الإحصائي:{' '}
                <span className="font-bold text-emerald-300">
                  {bestBet.compositeScore ?? '—'}/100
                </span>
              </div>
            </div>

            {/* Strictly Separated Football Probability & Form Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[#090D16]/90 border border-slate-800 rounded-xl p-3">
                <p className="text-[11px] text-slate-400">1) احتمال نموذج Poisson</p>
                <p className="text-lg font-bold text-emerald-300 font-num mt-0.5">
                  {bestBet.poissonProbPct}%
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">مشتق من المصفوفة الموحدة</p>
              </div>

              <div className="bg-[#090D16]/90 border border-slate-800 rounded-xl p-3">
                <p className="text-[11px] text-slate-400">2) معدل آخر 5 مباريات</p>
                <p className="text-lg font-bold text-slate-100 font-num mt-0.5">
                  {bestBet.empiricalProbPct !== null ? `${bestBet.empiricalProbPct}%` : 'غير متاح'}
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">تكرار تجريبي في آخر 5 جولات فقط</p>
              </div>

              <div className="bg-[#090D16]/90 border border-slate-800 rounded-xl p-3">
                <p className="text-[11px] text-slate-400">3) نجاح السوق في الاختبارات السابقة</p>
                <p className="text-lg font-bold text-sky-300 font-num mt-0.5">
                  {bestBet.historicalHitRatePct !== null
                    ? `${bestBet.historicalHitRatePct}%`
                    : 'عينة غير كافية'}
                </p>
                <p className="text-[10px] text-slate-400 mt-0.5">{bestBet.historicalSampleNote}</p>
              </div>

              <div className="bg-[#090D16]/90 border border-slate-800 rounded-xl p-3">
                <p className="text-[11px] text-slate-400">4) التوافق وحساسية الغيابات</p>
                <p className="text-lg font-bold text-slate-100 font-num mt-0.5">
                  {bestBet.modelFormAlignmentPct}%
                </p>
                <p className="text-[10px] text-slate-400 font-num mt-0.5">
                  حساسية لاعبين غير محسومين: ±{bestBet.keyPlayerSensitivityPct ?? 0}%
                </p>
              </div>
            </div>

            <p className="text-[11px] text-slate-300 leading-relaxed">{bestBet.analysisBasisNote}</p>
          </div>

          {/* Reasons + Risks + Why Other Markets Ranked Lower */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="bg-[#090D16]/80 border border-slate-800 rounded-xl p-4 space-y-2.5">
              <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>أسباب الاختيار وتفوقه على باقي الأسواق</span>
              </p>
              <ul className="space-y-1.5 text-slate-200 pr-4 list-disc leading-relaxed">
                {bestBet.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              {bestBet.whyOtherMarketsLower.length > 0 && (
                <div className="pt-2 border-t border-slate-800/80 space-y-1">
                  <p className="font-semibold text-slate-300">لماذا كانت الأسواق الأخرى أقل دعماً:</p>
                  <ul className="space-y-1 text-slate-400 pr-4 list-disc">
                    {bestBet.whyOtherMarketsLower.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="bg-[#090D16]/80 border border-slate-800 rounded-xl p-4 space-y-2.5">
              <p className="font-bold text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>المخاطر ونقاط الضعف المحتملة</span>
              </p>
              <ul className="space-y-1.5 text-slate-300 pr-4 list-disc leading-relaxed">
                {bestBet.risks.map((risk, i) => (
                  <li key={i}>{risk}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Alternative Picks (Top 2 after #1) */}
      {!bestBet.haltedByValidation && bestBet.alternatives.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-slate-800/80">
          <h4 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Scale className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span>الاختيارات البديلة (أفضل سوقين بعد الاختيار الأول)</span>
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {bestBet.alternatives.map((alt) => (
              <div
                key={alt.marketKey}
                className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] text-slate-400">
                      البديل #{alt.rank} · {alt.categoryLabel}
                    </p>
                    <p className="text-sm font-bold text-slate-100 mt-0.5">
                      {alt.marketLabel}
                    </p>
                    <p className="text-[10px] text-slate-500 mt-0.5">{alt.modelSourceLabel}</p>
                  </div>
                  <span className="text-xs font-bold text-sky-300 font-num shrink-0">
                    Poisson {alt.poissonProbPct}%
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-300 font-num">
                  <span>
                    معدل آخر 5: {alt.empiricalProbPct !== null ? `${alt.empiricalProbPct}%` : '—'}
                  </span>
                  <span>·</span>
                  <span>توافق: {alt.modelFormAlignmentPct}%</span>
                  <span>·</span>
                  <span>
                    نجاح سابق:{' '}
                    {alt.historicalHitRatePct !== null
                      ? `${alt.historicalHitRatePct}% (${alt.historicalSampleSize})`
                      : `عينة ${alt.historicalSampleSize}/10`}
                  </span>
                  <span>·</span>
                  <span>التوازن: {alt.compositeScore}/100</span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed pt-1 border-t border-slate-800/70">
                  سبب انخفاض الترتيب: {alt.whyRankedLower}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Transparency on unavailable markets & half-time model */}
      {(bestBet.unavailableMarketsNote.length > 0 || bestBet.halfTimeModelInfo.note) && (
        <div className="bg-[#090D16]/60 border border-slate-800 rounded-xl p-3.5 text-xs text-slate-400 space-y-1">
          <p className="text-slate-300 font-semibold">{bestBet.halfTimeModelInfo.note}</p>
          {bestBet.unavailableMarketsNote.map((note, idx) => (
            <p key={idx}>· {note}</p>
          ))}
        </div>
      )}

      {/* Expandable Full Mathematical Market Comparison Matrix */}
      <div className="pt-2 border-t border-slate-800/80 space-y-3">
        <button
          type="button"
          onClick={() => setShowAllMarkets((v) => !v)}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 flex items-center gap-2 transition-colors cursor-pointer"
        >
          <BarChart3 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <span>
            {showAllMarkets
              ? 'إخفاء جدول مقارنة جميع الأسواق المتاحة'
              : `عرض مقارنة جميع الأسواق المتاحة رياضياً (${bestBet.allAnalyzedMarkets.length} سوقاً)`}
          </span>
          {showAllMarkets ? (
            <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
        </button>

        {showAllMarkets && (
          <div className="overflow-x-auto border border-slate-800 rounded-xl bg-[#090D16]/70">
            <table className="w-full min-w-[780px] text-right border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                  <th className="py-2.5 px-3">السوق والمصدر</th>
                  <th className="py-2.5 px-2.5">نموذج Poisson</th>
                  <th className="py-2.5 px-2.5">معدل آخر 5</th>
                  <th className="py-2.5 px-2.5">التوافق</th>
                  <th className="py-2.5 px-2.5">النجاح السابق</th>
                  <th className="py-2.5 px-2.5">حساسية الغياب</th>
                  <th className="py-2.5 px-3">درجة التوازن</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {bestBet.allAnalyzedMarkets.map((m) => {
                  const isWinner = bestBet.selectedMarketKey === m.marketKey;
                  return (
                    <tr
                      key={m.marketKey}
                      className={isWinner ? 'bg-emerald-950/25' : 'hover:bg-slate-800/30'}
                    >
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-slate-100">{m.marketLabel}</p>
                        <p className="text-[10px] text-slate-500">
                          {m.categoryLabel} · {m.modelSourceLabel}
                        </p>
                      </td>
                      <td className="py-2.5 px-2.5 font-num font-bold text-slate-100">
                        {m.poissonProbPct}%
                      </td>
                      <td className="py-2.5 px-2.5 font-num text-slate-300">
                        {m.empiricalProbPct !== null ? `${m.empiricalProbPct}%` : 'غير متاح'}
                      </td>
                      <td className="py-2.5 px-2.5 font-num text-slate-300">
                        {m.modelFormAlignmentPct}%
                      </td>
                      <td className="py-2.5 px-2.5 font-num text-slate-300">
                        {m.historicalHitRatePct !== null
                          ? `${m.historicalHitRatePct}% (${m.historicalSampleSize})`
                          : `عينة ${m.historicalSampleSize}/10`}
                      </td>
                      <td className="py-2.5 px-2.5 font-num text-slate-400">
                        ±{m.keyPlayerSensitivityPct}%
                      </td>
                      <td className="py-2.5 px-3 font-num font-bold text-slate-100">
                        {m.compositeScore}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-800/70">
        تذكير: هذا التحليل إحصائي احتمالي بحت مبني على بيانات كرة القدم الفعلية ونموذج بواسون الموحد دون أي تدخل من الكوط؛ لا توجد نتائج مضمونة في كرة القدم.
      </p>
    </section>
  );
}
