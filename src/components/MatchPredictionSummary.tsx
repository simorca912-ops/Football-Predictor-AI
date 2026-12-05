import { ArrowUpLeft, Calendar, ShieldAlert } from 'lucide-react';
import { buildUnifiedPoissonMatrix } from '../shared/poisson.ts';
import type { PredictionResponse } from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface MatchPredictionSummaryProps {
  data: PredictionResponse;
  matchDate: string | null;
  onOpenAdvanced: () => void;
}

function formatMatchDateTimeAr(iso: string | null): string {
  if (!iso) return 'الموعد غير محدد';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
}

export function MatchPredictionSummary({
  data,
  matchDate,
  onOpenAdvanced,
}: MatchPredictionSummaryProps) {
  const { league, home, away, poisson, probabilityValidation } = data;

  const ftProbs =
    poisson.unifiedMarkets ??
    buildUnifiedPoissonMatrix(poisson.lambdaHome, poisson.lambdaAway, 14).markets;

  const homeWin = poisson.homeWinProb;
  const drawProb = poisson.drawProb;
  const awayWin = poisson.awayWinProb;

  const hasValidProbs =
    Number.isFinite(homeWin) &&
    Number.isFinite(drawProb) &&
    Number.isFinite(awayWin) &&
    Number.isFinite(ftProbs.over15Prob) &&
    Number.isFinite(ftProbs.over25Prob) &&
    Number.isFinite(ftProbs.under25Prob) &&
    Number.isFinite(ftProbs.under35Prob) &&
    Number.isFinite(poisson.bttsYesProb) &&
    Number.isFinite(poisson.bttsNoProb) &&
    poisson.topCorrectScores.length > 0;

  const insufficientData =
    home.last5Matches.length < 3 ||
    away.last5Matches.length < 3 ||
    probabilityValidation.haltBestBet ||
    !hasValidProbs;

  const top5Scores = [...poisson.topCorrectScores]
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 5);

  const maxScoreProb = top5Scores[0]?.probability ?? 1;

  const goalsRows = [
    { label: 'أكثر من 1.5 هدف (Over 1.5)', value: ftProbs.over15Prob },
    { label: 'أكثر من 2.5 هدف (Over 2.5)', value: ftProbs.over25Prob },
    { label: 'أقل من 2.5 هدف (Under 2.5)', value: ftProbs.under25Prob },
    { label: 'أقل من 3.5 هدف (Under 3.5)', value: ftProbs.under35Prob },
  ];

  const effectiveDate =
    matchDate || home.congestion.nextMatchDate || away.congestion.nextMatchDate || data.generatedAt;

  return (
    <div id="match-analysis-summary" className="space-y-5 pb-20 md:pb-6">
      {/* MATCH HEADER */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-semibold text-emerald-400">{league.nameAr}</span>
            <span aria-hidden="true">·</span>
            <span>{league.countryAr}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 font-num text-slate-300">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              {formatMatchDateTimeAr(effectiveDate)}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenAdvanced}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-100 inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>التحليل المتقدم</span>
            <ArrowUpLeft className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-7 items-center gap-4 py-2">
          {/* Home Team */}
          <div className="sm:col-span-3 flex items-center gap-3.5 sm:justify-start">
            <TeamLogo
              logo={home.team.logo}
              name={home.team.nameAr}
              size="lg"
              accentColor={home.team.color}
            />
            <div className="min-w-0">
              <p className="text-xs font-medium text-emerald-400">المضيف</p>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-50 truncate">
                {home.team.nameAr}
              </h2>
              {home.team.nameAr !== home.team.nameEn && (
                <p className="text-xs text-slate-400 truncate">{home.team.nameEn}</p>
              )}
            </div>
          </div>

          {/* VS */}
          <div className="sm:col-span-1 flex items-center justify-center">
            <span
              className="text-sm sm:text-base font-bold tracking-widest text-slate-400 font-num"
              dir="ltr"
            >
              VS
            </span>
          </div>

          {/* Away Team */}
          <div className="sm:col-span-3 flex items-center gap-3.5 sm:flex-row-reverse sm:text-left">
            <TeamLogo
              logo={away.team.logo}
              name={away.team.nameAr}
              size="lg"
              accentColor={away.team.color}
            />
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-400">الضيف</p>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-50 truncate">
                {away.team.nameAr}
              </h2>
              {away.team.nameAr !== away.team.nameEn && (
                <p className="text-xs text-slate-400 truncate">{away.team.nameEn}</p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* TRANSPARENT SOURCE / INPUT AUDIT */}
      <details className="bg-[#111827] border border-sky-500/25 rounded-2xl p-4 sm:p-5">
        <summary className="cursor-pointer list-none flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-slate-100">تدقيق مصدر التوقع والبيانات</span>
          <span className="text-xs text-sky-300">عرض التفاصيل</span>
        </summary>
        <div className="mt-4 space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-[#090D16] border border-slate-800 p-3">
              <p className="text-xs text-slate-400">محرك حساب الاحتمالات</p>
              <p className="font-semibold text-emerald-300 mt-1">Poisson الرياضي</p>
              <p className="text-xs text-slate-500 mt-1">نسب الفوز والأهداف المعروضة محسوبة رياضياً، وليست ناتجة عن مزود AI وحده.</p>
            </div>
            <div className="rounded-xl bg-[#090D16] border border-slate-800 p-3">
              <p className="text-xs text-slate-400">حالة هذه الاستجابة</p>
              <p className="font-semibold text-slate-100 mt-1">
                {data.analysisAudit?.cacheStatus === 'persistent'
                  ? 'نتيجة محفوظة (Cache)'
                  : data.analysisAudit?.cacheStatus === 'refreshed'
                    ? 'إعادة حساب مؤكدة'
                    : data.analysisAudit?.cacheStatus === 'saved'
                      ? 'حساب جديد وتم حفظه'
                      : 'غير محددة في النسخة الحالية'}
              </p>
              <p className="text-xs text-slate-500 mt-1">وقت إنشاء التحليل: {new Date(data.generatedAt).toLocaleString('ar-MA')}</p>
            </div>
          </div>

          <div className="rounded-xl bg-[#090D16] border border-slate-800 p-3 space-y-2">
            <p className="font-semibold text-slate-200">مساهمة الذكاء الاصطناعي</p>
            <p className="text-slate-300">
              {data.aiAnalysis
                ? `المزود: ${data.aiAnalysis.provider ?? 'غير محدد'} · النموذج: ${data.aiAnalysis.modelName}`
                : 'لم ينجح أو لم يُستخدم مزود AI في هذا التحليل. النسب الرياضية تعتمد على Poisson.'}
            </p>
            {data.aiAnalysis?.fallbackReason && (
              <p className="text-xs text-amber-300">سبب الانتقال إلى مزود احتياطي: {data.aiAnalysis.fallbackReason}</p>
            )}
          </div>

          <div className="rounded-xl bg-[#090D16] border border-slate-800 p-3 space-y-2">
            <p className="font-semibold text-slate-200">العينة والإحصائيات المستعملة</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {[{ team: home.team.nameAr, stats: home }, { team: away.team.nameAr, stats: away }].map(({ team, stats }) => (
                <div key={team} className="space-y-1 text-slate-300">
                  <p className="font-semibold text-slate-100">{team}</p>
                  <p>آخر 5 مباريات: {stats.last5Matches.length}</p>
                  <p>آخر 10 مباريات: {stats.last10Matches?.length ?? 'غير متوفر'}</p>
                  <p>xG / xGA: {stats.avgXG ?? 'غير متوفر'} / {stats.avgXGA ?? 'غير متوفر'}</p>
                  <p>قوة الهجوم / الدفاع: {stats.attackStrength.toFixed(2)} / {stats.defenseStrength.toFixed(2)}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-400">جودة البيانات: {data.dataQuality.reliabilityLabel} ({data.dataQuality.score}/100)</p>
          </div>

          <div className="rounded-xl bg-[#090D16] border border-slate-800 p-3 space-y-2">
            <p className="font-semibold text-slate-200">التشكيلة الرسمية</p>
            {[{ team: home.team.nameAr, lineup: home.officialLineupVerification }, { team: away.team.nameAr, lineup: away.officialLineupVerification }].map(({ team, lineup }) => (
              <p key={team} className="text-xs text-slate-300">
                {team}: {lineup.officialConfirmed ? 'رسمية ومؤكدة' : 'غير مؤكدة بعد'} · {lineup.verificationLabel}
                {lineup.source ? ` · المصدر: ${lineup.source}` : ''}
              </p>
            ))}
          </div>

          <div className="rounded-xl bg-[#090D16] border border-slate-800 p-3 space-y-2">
            <p className="font-semibold text-slate-200">حالة مصادر البيانات</p>
            {data.sourceRecords.length > 0 ? (
              <ul className="space-y-1 text-xs text-slate-300">
                {data.sourceRecords.map((source, index) => (
                  <li key={`${source.name}-${index}`} className="flex flex-wrap justify-between gap-2">
                    <span>{source.name}</span>
                    <span className={source.status === 'بيانات مسترجعة' ? 'text-emerald-300' : 'text-amber-300'}>{source.status}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-400">لا توجد سجلات مصادر مفصلة محفوظة لهذا التحليل.</p>
            )}
          </div>
        </div>
      </details>

      {data.aiAnalysis && (
        <section className="bg-[#101B2D] border border-sky-500/40 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-sky-300">تحليل الذكاء الاصطناعي المستقل</h3>
            <span className="text-xs text-sky-200">لا يعتمد على Poisson</span>
          </div>
          <p className="text-xs text-slate-400">المزود: {data.aiAnalysis.provider ?? 'غير محدد'} · النموذج: {data.aiAnalysis.modelName}</p>
          <div className="grid grid-cols-2 gap-3">
            {data.aiAnalysis.aiPoisson.topCorrectScores.slice(0, 5).map((score) => (
              <div key={`${score.homeGoals}-${score.awayGoals}`} className="rounded-xl bg-[#090D16] border border-sky-500/20 p-3 flex items-center justify-between gap-2">
                <span className="font-num font-bold text-slate-100" dir="ltr">{score.homeGoals} - {score.awayGoals}</span>
                <span className="font-num font-bold text-sky-300">{score.probability}%</span>
              </div>
            ))}
          </div>
          <p className="text-sm text-slate-200">{(data.aiAnalysis.stage1RawAnalysis.teamComparison?.expectedGoalsOutlookAr ?? data.aiAnalysis.stage1RawAnalysis.formAndOpponentQualityAnalysis)}</p>
          <p className="text-xs text-slate-400">جودة البيانات: {data.aiAnalysis.stage1RawAnalysis.dataConfidenceLabel} ({data.aiAnalysis.stage1RawAnalysis.dataConfidenceScore}/100)</p>
          <p className="text-sm text-slate-300">{data.aiAnalysis.stage2Decision.detailedReasoningAr}</p>
        </section>
      )}

      {data.aiFinalAnalysis && (
        <section className="bg-[#1B1530] border border-violet-500/50 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-violet-300">تحليل AI النهائي بعد المقارنة</h3>
            <span className="text-xs text-violet-200">الطبقة الثالثة</span>
          </div>
          <p className="text-xs text-slate-400">المزود: {data.aiFinalAnalysis.provider} · النموذج: {data.aiFinalAnalysis.modelName}</p>
          <div className="grid grid-cols-2 gap-3">
            {data.aiFinalAnalysis.poisson.topCorrectScores.slice(0, 5).map((score) => (
              <div key={`${score.homeGoals}-${score.awayGoals}`} className="rounded-xl bg-[#090D16] border border-violet-500/25 p-3 flex items-center justify-between gap-2">
                <span className="font-num font-bold text-slate-100" dir="ltr">{score.homeGoals} - {score.awayGoals}</span>
                <span className="font-num font-bold text-violet-300">{score.probability}%</span>
              </div>
            ))}
          </div>
          <div className="space-y-2 text-sm text-slate-200">
            <p>{data.aiFinalAnalysis.analysisAr}</p>
            <p className="text-violet-200">{data.aiFinalAnalysis.comparisonAr}</p>
            <p className="text-slate-300">{data.aiFinalAnalysis.decisionReasonAr}</p>
          </div>
          <p className="text-xs text-slate-400">جودة البيانات: {data.aiFinalAnalysis.dataConfidenceLabel} ({data.aiFinalAnalysis.dataConfidenceScore}/100)</p>
        </section>
      )}

      {/* INSUFFICIENT DATA STATE OR 4 PREDICTION SECTIONS */}
      {insufficientData ? (
        <section
          role="status"
          className="bg-[#111827] border border-amber-500/40 rounded-2xl p-6 sm:p-8 text-center space-y-3"
        >
          <ShieldAlert className="w-9 h-9 text-amber-300 mx-auto" aria-hidden="true" />
          <h3 className="text-lg font-bold text-slate-50">
            بيانات غير كافية · Insufficient Data
          </h3>
          <p className="text-xs sm:text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            {probabilityValidation.haltReason
              ? probabilityValidation.haltReason
              : `عدد المباريات المكتملة غير كافٍ لحساب نسب موثوقة (${home.last5Matches.length} للمضيف و${away.last5Matches.length} للضيف).`}
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onOpenAdvanced}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>عرض التفاصيل في التحليل المتقدم</span>
              <ArrowUpLeft className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left Column (7 cols): Win Probabilities + Goals Probabilities + BTTS */}
          <div className="lg:col-span-7 space-y-5 flex flex-col">
            {/* SECTION A: WIN PROBABILITIES */}
            <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base sm:text-lg font-bold text-slate-50">
                  احتمالات الفوز (1X2)
                </h3>
                <span className="text-xs text-slate-400 font-num">100%</span>
              </div>

              <div className="space-y-4">
                {[
                  {
                    label: `فوز ${home.team.nameAr}`,
                    value: homeWin,
                    barClass: 'bg-emerald-400',
                    textClass: 'text-emerald-400',
                  },
                  {
                    label: 'التعادل',
                    value: drawProb,
                    barClass: 'bg-slate-400',
                    textClass: 'text-slate-200',
                  },
                  {
                    label: `فوز ${away.team.nameAr}`,
                    value: awayWin,
                    barClass: 'bg-emerald-500/75',
                    textClass: 'text-emerald-300',
                  },
                ].map((row) => (
                  <div key={row.label} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="font-medium text-slate-200 truncate">{row.label}</span>
                      <span className={`font-num font-bold text-base shrink-0 ${row.textClass}`}>
                        {row.value}%
                      </span>
                    </div>
                    <div className="h-3 bg-[#090D16] rounded-full overflow-hidden border border-slate-800/80">
                      <div
                        style={{ width: `${Math.max(0, Math.min(100, row.value))}%` }}
                        className={`h-full rounded-full transition-all ${row.barClass}`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* SECTION B: GOALS PROBABILITIES */}
            <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-slate-50">
                احتمالات الأهداف
              </h3>

              <div className="space-y-3.5">
                {goalsRows.map((g) => (
                  <div key={g.label} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-slate-200 font-medium">{g.label}</span>
                      <span className="font-num font-bold text-emerald-400 shrink-0">
                        {g.value}%
                      </span>
                    </div>
                    <div className="h-2.5 bg-[#090D16] rounded-full overflow-hidden border border-slate-800/80">
                      <div
                        style={{ width: `${Math.max(0, Math.min(100, g.value))}%` }}
                        className="h-full bg-emerald-400 rounded-full transition-all"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* SECTION C: BOTH TEAMS TO SCORE (BTTS) */}
            <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-slate-50">
                كلا الفريقين يسجل (BTTS)
              </h3>

              <div className="grid grid-cols-2 gap-3.5">
                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-200">نعم (YES)</span>
                  </div>
                  <p className="text-2xl sm:text-3xl font-bold text-emerald-400 font-num">
                    {poisson.bttsYesProb}%
                  </p>
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.max(0, Math.min(100, poisson.bttsYesProb))}%` }}
                      className="h-full bg-emerald-400 rounded-full"
                    />
                  </div>
                </div>

                <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-300">لا (NO)</span>
                  </div>
                  <p className="text-2xl sm:text-3xl font-bold text-slate-100 font-num">
                    {poisson.bttsNoProb}%
                  </p>
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.max(0, Math.min(100, poisson.bttsNoProb))}%` }}
                      className="h-full bg-slate-400 rounded-full"
                    />
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column (5 cols): SECTION D: MOST LIKELY CORRECT SCORES */}
          <section className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-bold text-slate-50">
                أكثر 5 نتائج دقيقة احتمالاً
              </h3>
              <p className="text-xs text-slate-400">
                مرتبة من الأعلى إلى الأقل احتمالاً
              </p>
            </div>

            <div className="divide-y divide-slate-800/80 flex-1 flex flex-col justify-center">
              {top5Scores.map((cs, idx) => {
                const barWidth = maxScoreProb > 0 ? Math.min(100, (cs.probability / maxScoreProb) * 100) : 0;
                return (
                  <div
                    key={`${cs.homeGoals}-${cs.awayGoals}`}
                    className="py-4 first:pt-1 last:pb-1 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-[#090D16] border border-slate-800 text-xs font-num font-bold text-slate-300 flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="flex items-center gap-2 text-sm min-w-0">
                          <span className="text-slate-300 truncate">{home.team.nameAr}</span>
                          <span
                            className="px-2.5 py-0.5 rounded-lg bg-[#090D16] border border-slate-800 font-num font-bold text-base text-slate-50 shrink-0"
                            dir="ltr"
                          >
                            {cs.homeGoals} - {cs.awayGoals}
                          </span>
                          <span className="text-slate-300 truncate">{away.team.nameAr}</span>
                        </div>
                      </div>
                      <span className="text-base font-bold text-emerald-400 font-num shrink-0">
                        {cs.probability}%
                      </span>
                    </div>

                    <div className="h-2 bg-[#090D16] rounded-full overflow-hidden border border-slate-800/80">
                      <div
                        style={{ width: `${barWidth}%` }}
                        className="h-full bg-emerald-400 rounded-full transition-all"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-800/80">
              <button
                type="button"
                onClick={onOpenAdvanced}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-400/10 hover:bg-emerald-400/20 border border-emerald-500/30 text-emerald-300 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>فتح التحليل المتقدم الكامل</span>
                <ArrowUpLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
