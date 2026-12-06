import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Newspaper,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  MatchRecord,
  PlayerAvailabilityStatus,
  PredictionResponse,
  SplitStats,
  TeamDetailedAnalysis,
} from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';
import { PlayerReadinessSection } from './PlayerReadinessSection.tsx';
import { BestBetSection } from './BestBetSection.tsx';
import { ProbabilityValidationSection } from './ProbabilityValidationSection.tsx';

interface PredictionResultsProps {
  data: PredictionResponse;
  onOpenBacktest?: () => void;
}

function formatDateAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function formatDateTimeAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16);
  }
}

function isSafeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function statusTextColor(status: PlayerAvailabilityStatus, hasConflict: boolean): string {
  if (hasConflict) return 'text-amber-300';
  switch (status) {
    case 'confirmed_injury':
      return 'text-red-400';
    case 'suspended':
      return 'text-orange-400';
    case 'doubtful':
      return 'text-amber-300';
    case 'insufficient_data':
      return 'text-amber-200';
    case 'returned_to_play':
    case 'available':
      return 'text-emerald-400';
    case 'old_injury_unknown':
      return 'text-slate-400';
    default:
      return 'text-slate-400';
  }
}

function formatResultLetter(res: 'W' | 'D' | 'L'): {
  label: string;
  title: string;
  classes: string;
} {
  if (res === 'W') {
    return {
      label: 'ف',
      title: 'فوز',
      classes: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    };
  }
  if (res === 'D') {
    return {
      label: 'ت',
      title: 'تعادل',
      classes: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    };
  }
  return {
    label: 'خ',
    title: 'خسارة',
    classes: 'bg-red-500/20 text-red-300 border-red-500/40',
  };
}

function describeAttack(val: number): string {
  if (val >= 1.35) return 'هجوم قوي جداً';
  if (val >= 1.1) return 'فوق المتوسط';
  if (val >= 0.85) return 'متوسط';
  return 'أقل من المتوسط';
}

function describeDefense(val: number): string {
  if (val <= 0.78) return 'دفاع صلب جداً';
  if (val <= 0.98) return 'دفاع متماسك';
  if (val <= 1.2) return 'متوسط';
  return 'يستقبل أهدافاً بكثرة';
}

function SplitRow({ title, split }: { title: string; split: SplitStats | null }) {
  if (!split || split.played === 0) {
    return (
      <tr className="border-b border-slate-800/70 last:border-b-0">
        <td className="py-2.5 text-xs text-slate-300 font-medium">{title}</td>
        <td colSpan={4} className="py-2.5 text-xs text-slate-500 text-left">
          لا توجد مباريات مسجلة في هذا التصنيف
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-b border-slate-800/70 last:border-b-0">
      <td className="py-2.5 text-xs text-slate-300 font-medium">{title}</td>
      <td className="py-2.5 text-xs text-slate-200 font-num text-center">{split.played}</td>
      <td className="py-2.5 text-xs text-slate-300 font-num text-center">
        {split.wins}-{split.draws}-{split.losses}
      </td>
      <td className="py-2.5 text-xs text-emerald-300 font-num text-center">
        {split.goalsFor} ({split.avgGoalsFor ?? '—'})
      </td>
      <td className="py-2.5 text-xs text-red-300 font-num text-left">
        {split.goalsAgainst} ({split.avgGoalsAgainst ?? '—'})
      </td>
    </tr>
  );
}

function MatchesTable({ matches, teamName }: { matches: MatchRecord[]; teamName: string }) {
  if (matches.length === 0) {
    return (
      <p className="text-sm text-slate-400 py-6 text-center">
        لم يتم العثور على مباريات مكتملة لفريق {teamName} في هذا الموسم.
      </p>
    );
  }

  return (
    <div className="divide-y divide-slate-800/70">
      {[...matches].reverse().map((m) => {
        const badge = formatResultLetter(m.result);
        return (
          <div key={m.id} className="py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span
                title={badge.title}
                className={`w-7 h-7 rounded-lg border text-xs font-bold flex items-center justify-center shrink-0 ${badge.classes}`}
              >
                {badge.label}
              </span>
              <TeamLogo logo={m.opponentLogo} name={m.opponentNameAr} size="sm" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-100 truncate">
                  {m.opponentNameAr}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                  <span>{m.isHome ? 'على أرضه' : 'خارج أرضه'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-num">{formatDateAr(m.date)}</span>
                  {m.opponentRank !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-num">المركز #{m.opponentRank}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="text-left shrink-0">
              <div className="text-sm font-bold text-slate-50 font-num" dir="ltr">
                {m.goalsFor} - {m.goalsAgainst}
              </div>
              <div className="text-[11px] text-slate-400 font-num">
                {m.shots !== null
                  ? `تسديد ${m.shots}${m.shotsOnTarget !== null ? ` (${m.shotsOnTarget})` : ''}`
                  : 'إحصاءات التسديد غير متاحة'}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TeamAbsenceImpactBlock({ team }: { team: TeamDetailedAnalysis }) {
  const impact = team.absenceImpact;
  return (
    <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-slate-100">{team.team.nameAr}</h4>
        <span
          className={`text-xs font-semibold ${
            impact.verified ? 'text-emerald-400' : 'text-amber-300'
          }`}
        >
          {impact.verified ? 'تم التحقق من المصادر' : 'غياب غير مؤكد (لم يتم التحقق)'}
        </span>
      </div>

      {!impact.verified ? (
        <div className="space-y-1.5">
          <p className="text-xs text-slate-400 leading-relaxed">
            {impact.summaryText} (<span className="font-num">×1.000</span>).
          </p>
          {(impact.oldInjuryUnknownCount > 0 || impact.returnedToPlayCount > 0) && (
            <p className="text-[11px] text-slate-400 font-num">
              استُبعدت من الغيابات الحالية: {impact.oldInjuryUnknownCount} إصابة قديمة غير معروفة الحالة · {impact.returnedToPlayCount} عاد للمشاركة
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-5 gap-1.5 text-center pt-1">
            <div className="bg-[#111827]/80 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">إصابة مؤكدة</p>
              <p className="text-sm font-bold text-red-400 font-num mt-0.5">{impact.confirmedOutCount}</p>
            </div>
            <div className="bg-[#111827]/80 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">إيقاف</p>
              <p className="text-sm font-bold text-orange-400 font-num mt-0.5">{impact.suspendedCount}</p>
            </div>
            <div className="bg-[#111827]/80 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">شكوك</p>
              <p className="text-sm font-bold text-amber-300 font-num mt-0.5">{impact.doubtfulCount}</p>
            </div>
            <div className="bg-[#111827]/80 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">بيانات غير كافية</p>
              <p className="text-sm font-bold text-amber-200 font-num mt-0.5">{impact.insufficientDataCount}</p>
            </div>
            <div className="bg-[#111827]/80 rounded-lg p-2">
              <p className="text-[10px] text-slate-400">تعارض</p>
              <p className="text-sm font-bold text-amber-300 font-num mt-0.5">{impact.conflictCount}</p>
            </div>
          </div>

          {(impact.oldInjuryUnknownCount > 0 || impact.returnedToPlayCount > 0) && (
            <p className="text-[11px] text-slate-400 font-num">
              استُبعدت من الغيابات الحالية: {impact.oldInjuryUnknownCount} إصابة قديمة غير معروفة الحالة · {impact.returnedToPlayCount} لاعب عاد للمشاركة
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 pt-1 font-num">
            <span>معامل الهجوم بعد الغيابات: ×{impact.attackMultiplier.toFixed(3)}</span>
            <span>معامل الدفاع: ×{impact.defenseMultiplier.toFixed(3)}</span>
          </div>

          {impact.keyAbsencesImpactNotes.length > 0 ? (
            <div className="space-y-1.5 border-t border-slate-800/80 pt-2">
              <p className="text-[11px] font-semibold text-emerald-400">
                تفصيل الحساب الرياضي للغيابات المؤكدة:
              </p>
              <ul className="space-y-1 text-xs text-amber-200/90 leading-relaxed">
                {impact.keyAbsencesImpactNotes.map((note, idx) => (
                  <li key={idx}>• {note}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-slate-300 border-t border-slate-800/80 pt-2 leading-relaxed">
              {impact.summaryText}
            </p>
          )}

          {impact.calculationMethodology.length > 0 && (
            <div className="border-t border-slate-800/80 pt-2 space-y-1">
              <p className="text-[11px] font-semibold text-slate-400">
                {impact.calculationMethodTitle}:
              </p>
              <ul className="space-y-1 text-[11px] text-slate-400 leading-relaxed">
                {impact.calculationMethodology.map((line, idx) => (
                  <li key={idx}>• {line}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {team.verificationSourcesChecked.length > 0 && (
        <div className="border-t border-slate-800/80 pt-2.5 space-y-1.5">
          <p className="text-[11px] font-semibold text-slate-400">المصادر المفحوصة وحالة استرجاع البيانات:</p>
          <div className="space-y-1">
            {team.verificationSourcesChecked.map((src) => (
              <div
                key={src.name}
                className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                title={src.note}
              >
                <span className="truncate">
                  {src.name} ·{' '}
                  <span
                    className={
                      src.status === 'بيانات مسترجعة'
                        ? 'text-emerald-400 font-semibold'
                        : src.status === 'متصل بلا نتائج للفريق'
                          ? 'text-amber-300'
                          : src.status === 'غير متوفر'
                            ? 'text-red-300'
                            : 'text-slate-500'
                    }
                  >
                    {src.status}
                  </span>
                  {src.articlesFetchedCount > 0 && (
                    <span className="text-slate-400 font-num"> · {src.articlesFetchedCount} خبر</span>
                  )}
                  {src.playerMatchesCount > 0 && (
                    <span className="text-slate-400 font-num"> · {src.playerMatchesCount} لاعب</span>
                  )}
                </span>
                <span className="font-num text-slate-500 shrink-0">
                  {formatDateTimeAr(src.updatedAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TeamVerifiedPlayersBlock({ team }: { team: TeamDetailedAnalysis }) {
  const impact = team.absenceImpact;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
        <div>
          <h4 className="text-sm font-bold text-slate-100">{team.team.nameAr}</h4>
          <p className="text-[11px] text-slate-400 mt-0.5">{impact.verificationStatusText}</p>
        </div>
        <span className="text-xs text-slate-400 font-num">
          {team.verifiedPlayers.length} حالة حالية
          {team.historicalAndReturnedPlayers.length > 0
            ? ` · ${team.historicalAndReturnedPlayers.length} قديمة/عائد`
            : ''}
        </span>
      </div>

      {team.verifiedPlayers.length === 0 ? (
        <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-4 text-xs text-amber-200/90 leading-relaxed">
          {!impact.verified
            ? `لم يتم العثور على أخبار حديثة أو بيانات غيابات حالية موثقة لـ ${team.team.nameAr}. لا يتم اختلاق أي غيابات ولا يُعدّل نموذج Poisson.`
            : `لا توجد إصابات أو إيقافات حالية مسجلة لـ ${team.team.nameAr} بعد استبعاد الحالات القديمة والعائدين للمشاركة.`}
        </div>
      ) : (
        <div className="space-y-2.5">
          {team.verifiedPlayers.map((p, idx) => (
            <div
              key={`${p.playerName}-${idx}`}
              className={`bg-[#090D16]/70 border rounded-xl p-3.5 space-y-2 ${
                p.hasConflict ? 'border-amber-500/50' : 'border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-slate-100">{p.playerName}</span>
                    <span className="text-[11px] text-slate-400">· {p.verifiedTeamName}</span>
                    {p.isKeyPlayer && (
                      <span className="text-[11px] font-semibold text-sky-400">
                        · لاعب مهم
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    المركز: {p.position ?? 'معلومة غير متوفرة'}
                    {p.importanceNote ? ` · ${p.importanceNote}` : ''}
                  </p>
                </div>
                <span className={`text-xs font-bold shrink-0 ${statusTextColor(p.finalStatus, p.hasConflict)}`}>
                  {p.finalStatusLabel}
                </span>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                السبب: {p.reason ?? 'معلومة غير متوفرة من المصدر'}
              </p>

              <div className="text-[11px] text-slate-400 space-y-0.5">
                <p>
                  آخر مشاركة فعلية:{' '}
                  <span className="text-slate-200 font-num">
                    {p.lastAppearanceDate
                      ? `${formatDateTimeAr(p.lastAppearanceDate)} (${p.lastAppearanceRole ?? 'مشارك'})`
                      : 'لم تُرصد مشاركة في آخر 5 مباريات مكتملة'}
                  </span>
                </p>
                <p>
                  آخر ظهور في التشكيلة:{' '}
                  <span className="text-slate-200 font-num">
                    {p.lastLineupDate
                      ? `${formatDateTimeAr(p.lastLineupDate)} (${p.lastLineupRole ?? 'ضمن القائمة'})`
                      : 'لم يُرصد في قوائم آخر 5 مباريات مكتملة'}
                  </span>
                </p>
                <p>
                  التحقق من القائمة: <span className={p.rosterVerified ? 'text-emerald-400' : 'text-amber-300'}>{p.rosterVerificationNote}</span>
                </p>
                <p>
                  حداثة الخبر: <span className={p.isRecentForMatch ? 'text-emerald-400' : 'text-amber-300'}>{p.recencyNote}</span>
                </p>
                <p>
                  تطابق المصادر المستقلة:{' '}
                  <span className={p.corroboratedByMultipleSources ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                    {p.corroboratedByMultipleSources
                      ? `مؤكد من ${p.independentSourceCount} مصادر مستقلة بمعلومات فعلية`
                      : `${p.independentSourceCount} مصدر فقط بمعلومات فعلية — يلزم مصدران مستقلان لتأكيد الغياب`}
                  </span>
                </p>
                {p.recheckNote && (
                  <p>
                    إعادة الفحص والعودة للمشاركة:{' '}
                    <span
                      className={
                        p.recheckOutcome === 'returned_to_match' || p.recheckOutcome === 'returned_to_training'
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                      }
                    >
                      {p.recheckNote}
                    </span>
                  </p>
                )}
                {p.impactFormulaNote && (
                  <p className="text-slate-300 pt-0.5 font-num">
                    الحساب الرياضي: {p.impactFormulaNote}
                  </p>
                )}
              </div>

              {p.hasConflict && p.conflictNote && (
                <div className="bg-amber-950/30 border border-amber-500/30 rounded-lg p-2.5 text-xs text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{p.conflictNote}</span>
                </div>
              )}

              <div className="pt-2 border-t border-slate-800/70 space-y-1">
                {p.sourceReports.map((rep, rIdx) => {
                  const repHref = isSafeHttpUrl(rep.link);
                  return (
                    <div
                      key={`${rep.source}-${rIdx}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400"
                    >
                      <span className="flex flex-wrap items-center gap-1">
                        <span>المصدر:</span>
                        {repHref ? (
                          <a
                            href={repHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-200 hover:text-emerald-300 inline-flex items-center gap-1 underline decoration-slate-700"
                          >
                            <span>{rep.source}</span>
                            <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="text-slate-300">{rep.source}</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="text-sky-300/90">{rep.sourceTierLabel}</span>
                        <span>({rep.sourceTeam} · {rep.statusLabel})</span>
                      </span>
                      <span className="font-num">
                        {rep.publishedAt ? `نشر: ${formatDateTimeAr(rep.publishedAt)}${rep.ageInDays !== null ? ` (منذ ${rep.ageInDays}ي)` : ''} · ` : 'بدون تاريخ نشر · '}
                        تحديث: {formatDateTimeAr(rep.updatedAt)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Historical Old Injuries & Returned-to-Play Cases (Strictly Excluded from Current Absences) */}
      {team.historicalAndReturnedPlayers.length > 0 && (
        <div className="pt-2 border-t border-slate-800/80 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-xs font-bold text-slate-300">
              حالات تاريخية وعائدون للمشاركة (مستبعدة من الغيابات الحالية)
            </h5>
            <span className="text-[11px] text-slate-400 font-num">
              {team.historicalAndReturnedPlayers.length} حالة مفصولة
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            هذه التقارير لا تُعرض كغيابات حالية ولا تدخل في تعديل نموذج Poisson، وتشمل الإصابات القديمة أو اللاعبين الذين عادوا للتشكيلة/المشاركة.
          </p>
          <div className="space-y-2">
            {team.historicalAndReturnedPlayers.map((p, idx) => (
              <div
                key={`hist-${p.playerName}-${idx}`}
                className="bg-[#090D16]/45 border border-slate-800/80 rounded-xl p-3 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-slate-200">{p.playerName}</span>
                    <span className="text-[11px] text-slate-400"> · {p.position ?? 'غير محدد'}</span>
                  </div>
                  <span className={`text-[11px] font-semibold shrink-0 ${statusTextColor(p.finalStatus, false)}`}>
                    {p.finalStatusLabel}
                  </span>
                </div>
                {p.reason && (
                  <p className="text-[11px] text-slate-400">سبب التقرير السابق: {p.reason}</p>
                )}
                <div className="text-[11px] text-slate-400 space-y-0.5 font-num">
                  <p>
                    آخر مشاركة فعلية:{' '}
                    <span className="text-slate-300">
                      {p.lastAppearanceDate
                        ? `${formatDateTimeAr(p.lastAppearanceDate)} (${p.lastAppearanceRole ?? 'مشارك'})`
                        : 'لم تُرصد في آخر 5 مباريات'}
                    </span>
                    {' · '}
                    آخر ظهور في التشكيلة:{' '}
                    <span className="text-slate-300">
                      {p.lastLineupDate
                        ? `${formatDateTimeAr(p.lastLineupDate)} (${p.lastLineupRole ?? 'ضمن القائمة'})`
                        : 'لم يُرصد'}
                    </span>
                  </p>
                  <p className="font-sans text-slate-400">{p.recencyNote}</p>
                </div>
                {p.sourceReports.length > 0 && (
                  <div className="pt-1 border-t border-slate-800/60 space-y-0.5">
                    {p.sourceReports.map((rep, rIdx) => {
                      const repHref = isSafeHttpUrl(rep.link);
                      return (
                        <div
                          key={`hist-rep-${rep.source}-${rIdx}`}
                          className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500"
                        >
                          <span className="flex items-center gap-1">
                            {repHref ? (
                              <a
                                href={repHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-slate-300 hover:text-emerald-300 inline-flex items-center gap-1 underline decoration-slate-700"
                              >
                                <span>{rep.source}</span>
                                <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              </a>
                            ) : (
                              <span>{rep.source}</span>
                            )}
                            <span>· {rep.sourceTierLabel}</span>
                          </span>
                          <span className="font-num">
                            {rep.publishedAt ? `نشر: ${formatDateTimeAr(rep.publishedAt)}` : 'بدون تاريخ نشر'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Actual Fetched Team News & Articles (Last 7 Days) */}
      <div className="pt-2 border-t border-slate-800/80 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
            <Newspaper className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>الأخبار والمقالات المسترجعة فعلياً (آخر 7 أيام · {team.team.nameAr})</span>
          </h5>
          <span className="text-[11px] text-sky-300 font-num">
            {team.fetchedNewsCount} مقال مسترجع
          </span>
        </div>
        {team.fetchedTeamNews.length === 0 ? (
          <p className="text-xs text-amber-200/90 bg-[#090D16]/60 border border-slate-800/80 rounded-lg p-3">
            لم يتم العثور على أخبار حديثة لـ {team.team.nameAr} خلال آخر 7 أيام في المصادر المفحوصة.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {team.fetchedTeamNews.map((n, idx) => {
              const safeHref = isSafeHttpUrl(n.link);
              return (
                <li
                  key={`${n.headline}-${idx}`}
                  className="bg-[#090D16]/60 border border-slate-800/80 rounded-lg p-2.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    {safeHref ? (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-slate-200 hover:text-emerald-300 inline-flex items-center gap-1"
                      >
                        <span>{n.headline}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    ) : (
                      <p className="text-xs font-medium text-slate-200">{n.headline}</p>
                    )}
                    <p className="text-[11px] text-slate-400 font-num">
                      {n.source} · {n.sourceTierLabel} ·{' '}
                      {n.isInjuryOrAvailabilityRelated ? 'خبر إصابات/جاهزية' : 'خبر فريق'} ·{' '}
                      نشر: {formatDateTimeAr(n.publishedAt)}
                    </p>
                    {n.relatedPlayers.length > 0 && (
                      <p className="text-[11px] text-sky-300/90">
                        اللاعبون المذكورون: {n.relatedPlayers.join('، ')}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function TeamLineupBlock({ team }: { team: TeamDetailedAnalysis }) {
  const lv = team.officialLineupVerification;
  const prev = lv.previousMatchLineup;

  return (
    <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-bold text-slate-100">{team.team.nameAr}</h4>
          <p
            className={`text-xs font-semibold mt-0.5 ${
              lv.officialConfirmed ? 'text-emerald-400' : 'text-amber-300'
            }`}
          >
            {lv.verificationLabel}
          </p>
          {lv.officialConfirmed && (
            <p className="text-[11px] text-slate-400 font-num mt-0.5">
              {lv.source ?? 'المصدر الرسمي'}
              {lv.publishedAt ? ` · ${formatDateTimeAr(lv.publishedAt)}` : ''}
            </p>
          )}
        </div>
        {lv.officialConfirmed && lv.formation && (
          <span className="text-xs font-bold font-num text-emerald-400" dir="ltr">
            {lv.formation}
          </span>
        )}
      </div>

      {lv.officialConfirmed && lv.starters.length > 0 ? (
        <div className="space-y-3 pt-2 border-t border-slate-800/70">
          {lv.missingPreviousStarters.length > 0 && (
            <div className="bg-amber-950/25 border border-amber-500/30 rounded-lg p-2.5 text-xs text-amber-200">
              تغييرات مؤكدة مقارنة بآخر مباراة (غائبون عن التشكيلة الأساسية اليوم):{' '}
              <span className="font-semibold">{lv.missingPreviousStarters.join('، ')}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {lv.starters.map((p, i) => (
              <div
                key={`${p.name}-${i}`}
                className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-lg bg-[#111827]/70"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-num text-slate-400 w-5 text-center shrink-0">
                    {p.jersey ?? '—'}
                  </span>
                  <span className="text-slate-100 truncate">{p.name}</span>
                </div>
                <span className="text-[11px] text-emerald-400 shrink-0">
                  {p.position ? `${p.position} · متاح` : 'لاعب متاح'}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3 pt-2 border-t border-slate-800/70">
          <p className="text-xs text-slate-400 leading-relaxed">
            التشكيلة الرسمية للمباراة القادمة غير صادرة بعد، ولا تُعامل التشكيلة السابقة كتشكيلة رسمية للمباراة الحالية.
          </p>

          {prev && prev.starters.length > 0 && (
            <div className="bg-[#111827]/60 border border-slate-800/80 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-slate-300">
                  مرجع تاريخي (غير رسمي للمباراة القادمة): آخر تشكيلة مكتملة
                  {prev.matchDate ? ` · ${formatDateAr(prev.matchDate)}` : ''}
                </p>
                {prev.formation && (
                  <span className="text-[11px] font-num text-slate-400" dir="ltr">
                    {prev.formation}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {prev.starters.map((p, i) => (
                  <div
                    key={`${p.name}-${i}`}
                    className="flex items-center justify-between gap-2 text-[11px] py-1 px-2 rounded bg-[#090D16]/60 text-slate-300"
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="text-slate-500 shrink-0">{p.position ?? ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function PredictionResults({ data, onOpenBacktest }: PredictionResultsProps) {
  const {
    league,
    home,
    away,
    poisson,
    enhancedMarketModel,
    recalculation,
    uncertainKeyPlayerScenarios,
    bestBet,
    probabilityValidation,
    dataQuality,
    injuryDataQuality,
    confidenceBreakdown,
    warnings,
    sourceRecords,
    backtestSaved,
    headToHead,
    aiAnalysis,
  } = data;
  const [activeTeamTab, setActiveTeamTab] = useState<'home' | 'away'>('home');
  const [activeVerifTab, setActiveVerifTab] = useState<'home' | 'away'>('home');
  const [matchHistoryRange, setMatchHistoryRange] = useState<'last5' | 'last10'>('last5');

  const newlyDiscoveredAll = [
    ...home.newlyDiscoveredAbsences.map((item) => ({ ...item, teamName: home.team.nameAr })),
    ...away.newlyDiscoveredAbsences.map((item) => ({ ...item, teamName: away.team.nameAr })),
  ];

  const markets = [
    { label: 'أكثر من 1.5 هدف (Over 1.5)', value: poisson.over15Prob, color: 'bg-emerald-400' },
    { label: 'أقل من 1.5 هدف (Under 1.5)', value: poisson.unifiedMarkets?.under15Prob ?? Number((100 - poisson.over15Prob).toFixed(1)), color: 'bg-sky-400' },
    { label: 'أكثر من 2.5 هدف (Over 2.5)', value: poisson.over25Prob, color: 'bg-emerald-400' },
    { label: 'أقل من 2.5 هدف (Under 2.5)', value: poisson.unifiedMarkets?.under25Prob ?? Number((100 - poisson.over25Prob).toFixed(1)), color: 'bg-sky-400' },
    { label: 'أكثر من 3.5 هدف (Over 3.5)', value: poisson.unifiedMarkets?.over35Prob ?? Number((100 - poisson.under35Prob).toFixed(1)), color: 'bg-emerald-400' },
    { label: 'أقل من 3.5 هدف (Under 3.5)', value: poisson.under35Prob, color: 'bg-sky-400' },
    { label: 'كلا الفريقين يسجل: نعم (BTTS Yes)', value: poisson.bttsYesProb, color: 'bg-emerald-400' },
    { label: 'كلا الفريقين يسجل: لا (BTTS No)', value: poisson.bttsNoProb, color: 'bg-slate-400' },
  ];

  const displayedCorrectScores =
    enhancedMarketModel?.available && enhancedMarketModel.topCorrectScores?.length
      ? enhancedMarketModel.topCorrectScores
      : poisson.topCorrectScores;

  const restAdvantageText = (() => {
    const hDays = home.congestion.daysSinceLastMatch;
    const aDays = away.congestion.daysSinceLastMatch;
    if (hDays === null || aDays === null) return null;
    const diff = hDays - aDays;
    if (diff >= 2) return `أفضلية راحة للمضيف (${home.team.nameAr}) بفارق +${diff} أيام`;
    if (diff <= -2) return `أفضلية راحة للضيف (${away.team.nameAr}) بفارق +${Math.abs(diff)} أيام`;
    return 'توازن في أيام الراحة بين الفريقين';
  })();

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      {/* Match Overview Banner */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800/80 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-200">{league.nameAr}</span>
            <span aria-hidden="true">·</span>
            <span>{league.countryAr}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold ${
                dataQuality.reliabilityLabel === 'موثوقية عالية'
                  ? 'text-emerald-400'
                  : dataQuality.reliabilityLabel === 'موثوقية متوسطة'
                    ? 'text-amber-300'
                    : 'text-red-400'
              }`}
            >
              موثوقية التحليل: {dataQuality.reliabilityLabel} ({dataQuality.score}%)
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold ${
                injuryDataQuality.levelLabel === 'جودة عالية'
                  ? 'text-emerald-400'
                  : injuryDataQuality.levelLabel === 'جودة متوسطة'
                    ? 'text-amber-300'
                    : 'text-red-400'
              }`}
            >
              جودة بيانات الإصابات: {injuryDataQuality.levelLabel} ({injuryDataQuality.score}%)
            </span>
          </div>
          <span className="font-num">تحديث: {formatDateTimeAr(data.generatedAt)}</span>
        </div>

        {dataQuality.cappedByMissingInjuryOrLineup && dataQuality.capReason && (
          <div className="mt-3 bg-amber-950/25 border border-amber-500/30 rounded-xl px-3.5 py-2 text-xs text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{dataQuality.capReason}</span>
          </div>
        )}

        {/* 5 Separated Confidence & Quality Dimensions */}
        <div className="mt-4 pt-4 border-t border-slate-800/70 space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {[
              { title: '1. جودة بيانات المباريات', dim: confidenceBreakdown.matchDataQuality },
              { title: '2. جودة بيانات الإصابات', dim: confidenceBreakdown.injuryDataQuality },
              { title: '3. جودة بيانات التشكيلات', dim: confidenceBreakdown.lineupDataQuality },
              { title: '4. جودة مؤشرات الأداء وxG', dim: confidenceBreakdown.footballMetricsQuality },
              { title: '5. موثوقية التوقع النهائي', dim: confidenceBreakdown.finalPredictionReliability },
            ].map((item) => (
              <div
                key={item.title}
                className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-2.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-400 truncate">{item.title}</span>
                  <span
                    className={`font-num font-bold shrink-0 ${
                      item.dim.score >= 75
                        ? 'text-emerald-400'
                        : item.dim.score >= 50
                          ? 'text-amber-300'
                          : 'text-red-400'
                    }`}
                  >
                    {item.dim.score}%
                  </span>
                </div>
                <p className="text-[11px] font-semibold text-slate-200 truncate">{item.dim.label}</p>
                <p className="text-[10px] text-slate-400 leading-snug line-clamp-2">{item.dim.detail}</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-400">{confidenceBreakdown.explicitDisclaimer}</p>
        </div>

        <div className="py-6 grid grid-cols-1 md:grid-cols-3 items-center gap-6">
          {/* Home Team */}
          <div className="flex items-center gap-4">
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
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 mt-0.5">
                {home.team.nameAr !== home.team.nameEn && (
                  <>
                    <span>{home.team.nameEn}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="font-num">
                  {home.leagueRank !== null ? `المركز #${home.leagueRank}` : 'الترتيب غير متاح'}
                </span>
                {home.leaguePoints !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-num">{home.leaguePoints} نقطة</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Expected Goals Centerpiece */}
          <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 text-center">
            <p className="text-xs text-slate-400 mb-1.5">
              الأهداف المتوقعة وفق نموذج بواسون (λ)
            </p>
            <div className="flex items-center justify-center gap-5 font-num" dir="ltr">
              <span className="text-3xl font-bold text-emerald-400">
                {poisson.lambdaHome.toFixed(2)}
              </span>
              <span className="text-sm text-slate-500 font-sans">مقابل</span>
              <span className="text-3xl font-bold text-sky-400">
                {poisson.lambdaAway.toFixed(2)}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5 font-num">
              متوسط الدوري المرجعي: {poisson.leagueAvgHomeGoals} للمضيف · {poisson.leagueAvgAwayGoals} للضيف
            </p>
          </div>

          {/* Away Team */}
          <div className="flex items-center md:flex-row-reverse md:text-left gap-4">
            <TeamLogo
              logo={away.team.logo}
              name={away.team.nameAr}
              size="lg"
              accentColor={away.team.color}
            />
            <div className="min-w-0">
              <p className="text-xs font-medium text-sky-400">الضيف</p>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-50 truncate">
                {away.team.nameAr}
              </h2>
              <div className="flex flex-wrap items-center md:justify-end gap-1.5 text-xs text-slate-400 mt-0.5">
                {away.team.nameAr !== away.team.nameEn && (
                  <>
                    <span>{away.team.nameEn}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="font-num">
                  {away.leagueRank !== null ? `المركز #${away.leagueRank}` : 'الترتيب غير متاح'}
                </span>
                {away.leaguePoints !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-num">{away.leaguePoints} نقطة</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Probabilistic Disclaimer */}
        <div className="pt-3 border-t border-slate-800/80 text-xs text-slate-400 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            تنبيه منهجي: جميع النسب المعروضة هي تقديرات احتمالية مبنية على التحليل الإحصائي وتوزيع بواسون للبيانات التاريخية الحقيقية، ولا تُعد نتائج مضمونة أو مؤكدة بأي حال.
          </p>
        </div>

        {/* Pre-kickoff Backtest Save Notice */}
        {backtestSaved && (
          <div
            className={`mt-3 pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
              backtestSaved.saved ? 'text-emerald-300' : 'text-slate-400'
            }`}
          >
            <div className="flex items-start gap-2">
              {backtestSaved.saved ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{backtestSaved.note}</span>
            </div>
            {onOpenBacktest && (
              <button
                type="button"
                onClick={onOpenBacktest}
                className="text-emerald-400 hover:text-emerald-300 font-semibold whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
              >
                فتح صفحة اختبار دقة التوقعات ←
              </button>
            )}
          </div>
        )}
      </section>

      {/* Missing Data Warnings */}
      {warnings.length > 0 && (
        <section
          aria-label="تحذيرات نقص البيانات"
          className="bg-amber-950/20 border border-amber-500/40 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-bold">تحذيرات شفافية ونقص البيانات</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {warnings.map((w) => (
              <div
                key={w.code}
                className="bg-[#090D16]/70 border border-amber-500/20 rounded-xl p-3 space-y-1"
              >
                <p className="text-xs font-semibold text-amber-200">{w.title}</p>
                <p className="text-xs text-slate-300 leading-relaxed">{w.message}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pre-Match Player Readiness & Lineup Changes (must appear BEFORE final Poisson prediction) */}
      <PlayerReadinessSection
        home={home}
        away={away}
        uncertainKeyPlayerScenarios={uncertainKeyPlayerScenarios ?? []}
      />

      {/* Poisson Predictions Grid */}
      <section id="poisson-section" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* 1X2 & Markets */}
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
                <Target className="w-5 h-5 text-emerald-400" aria-hidden="true" />
                <span>احتمالات نتيجة المباراة (1X2)</span>
              </h3>
              <span className="text-xs text-slate-400">توزيع بواسون</span>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 text-center">
                <p className="text-xs text-emerald-400 font-medium truncate">
                  فوز {home.team.nameAr}
                </p>
                <p className="text-2xl sm:text-3xl font-bold text-slate-50 font-num mt-1">
                  {poisson.homeWinProb}%
                </p>
              </div>
              <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 text-center">
                <p className="text-xs text-amber-400 font-medium">التعادل</p>
                <p className="text-2xl sm:text-3xl font-bold text-slate-50 font-num mt-1">
                  {poisson.drawProb}%
                </p>
              </div>
              <div className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 text-center">
                <p className="text-xs text-sky-400 font-medium truncate">
                  فوز {away.team.nameAr}
                </p>
                <p className="text-2xl sm:text-3xl font-bold text-slate-50 font-num mt-1">
                  {poisson.awayWinProb}%
                </p>
              </div>
            </div>

            <div
              className="h-3 w-full rounded-full overflow-hidden flex bg-slate-800"
              role="img"
              aria-label={`فوز المضيف ${poisson.homeWinProb}%، تعادل ${poisson.drawProb}%، فوز الضيف ${poisson.awayWinProb}%`}
            >
              <div style={{ width: `${poisson.homeWinProb}%` }} className="bg-emerald-400 h-full transition-all" />
              <div style={{ width: `${poisson.drawProb}%` }} className="bg-amber-400 h-full transition-all" />
              <div style={{ width: `${poisson.awayWinProb}%` }} className="bg-sky-400 h-full transition-all" />
            </div>
          </div>

          {/* Over / Under & BTTS */}
          <div className="space-y-3 pt-4 border-t border-slate-800/80">
            <h4 className="text-sm font-semibold text-slate-200">
              احتمالات الأهداف وكلا الفريقين يسجل
            </h4>
            <div className="space-y-3">
              {markets.map((m) => (
                <div key={m.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300 font-medium">{m.label}</span>
                    <span className="text-slate-100 font-bold font-num">{m.value}%</span>
                  </div>
                  <div className="h-2 bg-[#090D16] rounded-full overflow-hidden">
                    <div style={{ width: `${m.value}%` }} className={`h-full rounded-full ${m.color}`} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Top 5 Correct Scores */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-lg font-bold text-slate-50">
              أعلى 5 نتائج دقيقة متوقعة
            </h3>
            <p className="text-xs text-slate-400">
              النتائج الأكثر احتمالاً بناءً على مصفوفة بواسون (المضيف - الضيف)
            </p>
          </div>

          <div className="divide-y divide-slate-800/80 flex-1 flex flex-col justify-center">
            {displayedCorrectScores.map((cs, index) => (
              <div
                key={`${cs.homeGoals}-${cs.awayGoals}`}
                className="py-3.5 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3">
                  <span className="w-7 h-7 rounded-lg bg-[#090D16] border border-slate-800 text-xs font-num font-bold text-slate-300 flex items-center justify-center">
                    {index + 1}
                  </span>
                  <div className="text-base font-bold text-slate-50 font-num" dir="ltr">
                    {cs.homeGoals} - {cs.awayGoals}
                  </div>
                  <span className="text-xs text-slate-400">
                    {cs.homeGoals > cs.awayGoals
                      ? `فوز ${home.team.nameAr}`
                      : cs.homeGoals < cs.awayGoals
                        ? `فوز ${away.team.nameAr}`
                        : 'تعادل'}
                  </span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="w-20 h-2 bg-[#090D16] rounded-full overflow-hidden hidden sm:block">
                    <div
                      style={{ width: `${Math.min(100, cs.probability * 4)}%` }}
                      className="h-full bg-emerald-400 rounded-full"
                    />
                  </div>
                  <span className="text-sm font-bold text-emerald-300 font-num w-14 text-left">
                    {cs.probability}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Poisson Recalculation Comparison (Baseline vs Absence/Lineup Adjusted) */}
      <section
        aria-label="إعادة احتساب نموذج بواسون بناءً على الغيابات والتشكيلة"
        className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <RefreshCw
              className={`w-4 h-4 ${recalculation.recalculated ? 'text-emerald-400' : 'text-slate-400'}`}
              aria-hidden="true"
            />
            <h3 className="text-sm font-bold text-slate-100">
              {recalculation.recalculated
                ? 'تمت إعادة احتساب نموذج بواسون تلقائياً بناءً على الغيابات المؤكدة / التشكيلة الرسمية'
                : 'حالة إعادة احتساب نموذج بواسون من الإصابات والتشكيلات'}
            </h3>
          </div>
          {recalculation.recalculated && (
            <span className="text-xs font-num text-emerald-400 font-semibold">
              تغير λ: المضيف ({recalculation.lambdaHomeDelta >= 0 ? `+${recalculation.lambdaHomeDelta}` : recalculation.lambdaHomeDelta}) · الضيف ({recalculation.lambdaAwayDelta >= 0 ? `+${recalculation.lambdaAwayDelta}` : recalculation.lambdaAwayDelta})
            </span>
          )}
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">{recalculation.reason}</p>

        {recalculation.recalculated && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-400">النموذج الأساسي (قبل الغيابات)</span>
              <span className="font-num text-slate-200" dir="ltr">
                λ {recalculation.baselinePoisson.lambdaHome} - {recalculation.baselinePoisson.lambdaAway} · {recalculation.baselinePoisson.homeWinProb}% / {recalculation.baselinePoisson.drawProb}% / {recalculation.baselinePoisson.awayWinProb}%
              </span>
            </div>
            <div className="bg-[#090D16]/70 border border-emerald-500/40 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-emerald-400 font-semibold">النموذج المعدّل (المعتمد الآن)</span>
              <span className="font-num text-emerald-300 font-bold" dir="ltr">
                λ {recalculation.adjustedPoisson.lambdaHome} - {recalculation.adjustedPoisson.lambdaAway} · {recalculation.adjustedPoisson.homeWinProb}% / {recalculation.adjustedPoisson.drawProb}% / {recalculation.adjustedPoisson.awayWinProb}%
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Empirically calibrated Dixon-Coles low-score correction */}
      {enhancedMarketModel && (
        <section className="bg-[#111827] border border-sky-500/30 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-100">تصحيح Dixon-Coles للنتائج المنخفضة</h3>
            <span className="text-[11px] text-sky-300 font-num">
              {enhancedMarketModel.available ? `ρ = ${enhancedMarketModel.rho}` : 'غير متاح'}
            </span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">{enhancedMarketModel.note}</p>
          {enhancedMarketModel.available && enhancedMarketModel.markets && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { label: 'فوز المضيف', value: enhancedMarketModel.markets.home },
                { label: 'تعادل', value: enhancedMarketModel.markets.draw },
                { label: 'فوز الضيف', value: enhancedMarketModel.markets.away },
                { label: 'Over 2.5', value: enhancedMarketModel.markets.o25 },
                { label: 'Under 2.5', value: enhancedMarketModel.markets.u25 },
                { label: 'Over 3.5', value: enhancedMarketModel.markets.o35 },
                { label: 'Under 3.5', value: enhancedMarketModel.markets.u35 },
                { label: 'BTTS', value: enhancedMarketModel.markets.btts },
              ].map((item) => (
                <div key={item.label} className="bg-[#090D16] border border-slate-800 rounded-lg p-2.5">
                  <p className="text-[11px] text-slate-400">{item.label}</p>
                  <p className="text-sm font-bold text-sky-200 font-num mt-1">{item.value}%</p>
                </div>
              ))}
            </div>
          )}
          <p className="text-[10px] text-slate-500">
            العينة: {enhancedMarketModel.sampleSize} مباراة مكتملة، منها {enhancedMarketModel.lowScoreSampleSize} بنتائج منخفضة. هذا تصحيح إضافي ولا يستبدل Poisson الأساسي عند غياب عينة كافية.
          </p>
        </section>
      )}

      {/* Best Bet Section */}
      <BestBetSection bestBet={bestBet} hasAiAnalysis={Boolean(aiAnalysis)} />

      {/* Probability & Odds-Independence Validation Section */}
      <ProbabilityValidationSection validation={probabilityValidation} />

      {/* AI 2-Stage Football Analysis & 3-Market Comparison */}
      {aiAnalysis && (
        <section
          id="ai-analysis-section"
          className="bg-[#111827] border border-emerald-500/30 rounded-2xl p-4 sm:p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
            <div>
              <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>تحليل الذكاء الاصطناعي ومقارنة الأسواق الثلاثة</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 font-num">
                النموذج: <span dir="ltr">{aiAnalysis.modelName}</span> · تحديث{' '}
                {formatDateTimeAr(aiAnalysis.generatedAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="bg-[#090D16] border border-slate-800 rounded-xl px-3 py-2 text-right">
                <span className="text-slate-400 block text-[11px]">ثقة البيانات</span>
                <span
                  className={`font-num font-bold ${
                    aiAnalysis.stage1RawAnalysis.dataConfidenceScore >= 75
                      ? 'text-emerald-400'
                      : aiAnalysis.stage1RawAnalysis.dataConfidenceScore >= 50
                        ? 'text-amber-300'
                        : 'text-red-400'
                  }`}
                >
                  {aiAnalysis.stage1RawAnalysis.dataConfidenceLabel} ({aiAnalysis.stage1RawAnalysis.dataConfidenceScore}%)
                </span>
              </div>
              <div className="bg-[#090D16] border border-slate-800 rounded-xl px-3 py-2 text-right">
                <span className="text-slate-400 block text-[11px]">تقدير λ بالذكاء الاصطناعي</span>
                <span className="font-num font-bold text-slate-100" dir="ltr">
                  {aiAnalysis.stage1RawAnalysis.estimatedLambdaHome.toFixed(2)} -{' '}
                  {aiAnalysis.stage1RawAnalysis.estimatedLambdaAway.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          {/* AI Poisson vs Baseline Statistical Poisson */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-[#090D16]/80 border border-slate-800 rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-400 font-medium">بواسون الإحصائي المرجعي (قبل AI)</span>
              <span className="font-num text-slate-200" dir="ltr">
                λ {recalculation.baselinePoisson.lambdaHome.toFixed(2)} -{' '}
                {recalculation.baselinePoisson.lambdaAway.toFixed(2)} ·{' '}
                {recalculation.baselinePoisson.homeWinProb}% / {recalculation.baselinePoisson.drawProb}% /{' '}
                {recalculation.baselinePoisson.awayWinProb}%
              </span>
            </div>
            <div className="bg-[#090D16]/80 border border-emerald-500/35 rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs">
              <span className="text-emerald-400 font-semibold">بواسون المعتمد (حساب رياضي بالكود)</span>
              <span className="font-num text-emerald-300 font-bold" dir="ltr">
                λ {aiAnalysis.aiPoisson.lambdaHome.toFixed(2)} -{' '}
                {aiAnalysis.aiPoisson.lambdaAway.toFixed(2)} ·{' '}
                {aiAnalysis.aiPoisson.homeWinProb}% / {aiAnalysis.aiPoisson.drawProb}% /{' '}
                {aiAnalysis.aiPoisson.awayWinProb}%
              </span>
            </div>
          </div>

          {/* Stage 2 Final Decision Summary */}
          <div
            className={`rounded-xl p-4 border space-y-2.5 ${
              aiAnalysis.stage2Decision.hasRecommendation
                ? 'bg-emerald-950/20 border-emerald-500/35'
                : 'bg-amber-950/20 border-amber-500/35'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scale
                  className={`w-4 h-4 shrink-0 ${
                    aiAnalysis.stage2Decision.hasRecommendation ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                  aria-hidden="true"
                />
                <h4 className="text-sm font-bold text-slate-50">
                  {aiAnalysis.stage2Decision.hasRecommendation &&
                  aiAnalysis.stage2Decision.selectedMarketLabelAr
                    ? `القرار النهائي (المرحلة 2): ${aiAnalysis.stage2Decision.selectedMarketLabelAr}`
                    : 'القرار النهائي (المرحلة 2): لا توجد توصية رهان مبررة'}
                </h4>
              </div>
              {aiAnalysis.stage2Decision.hasRecommendation &&
                aiAnalysis.stage2Decision.aiEstimatedProbPct !== null && (
                  <span className="font-num text-sm font-bold text-emerald-300">
                    احتمال التوقع: {aiAnalysis.stage2Decision.aiEstimatedProbPct}%
                  </span>
                )}
            </div>

            {aiAnalysis.stage2Decision.noBetReasonAr && (
              <p className="text-xs text-amber-200 leading-relaxed">
                {aiAnalysis.stage2Decision.noBetReasonAr}
              </p>
            )}
            <p className="text-xs text-slate-200 leading-relaxed">
              {aiAnalysis.stage2Decision.detailedReasoningAr ||
                aiAnalysis.stage2Decision.shortExplanationAr}
            </p>
          </div>

          {/* 3 Allowed Markets Comparison */}
          <div className="space-y-2.5">
            <h4 className="text-sm font-bold text-slate-200">
              مقارنة الأسواق الثلاثة المعتمدة (فوز فريق / Over 2.5 / BTTS نعم)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-stretch">
              {aiAnalysis.stage2Decision.evaluatedThreeMarkets.map((mkt) => {
                const isSelected =
                  aiAnalysis.stage2Decision.hasRecommendation &&
                  aiAnalysis.stage2Decision.selectedMarketKey === mkt.marketKey;
                return (
                  <div
                    key={mkt.marketKey}
                    className={`rounded-xl p-3.5 border space-y-2 flex flex-col justify-between ${
                      isSelected
                        ? 'bg-emerald-950/25 border-emerald-500/50'
                        : 'bg-[#090D16]/75 border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`text-xs font-bold ${
                          isSelected ? 'text-emerald-300' : 'text-slate-100'
                        }`}
                      >
                        {mkt.marketLabelAr}
                      </span>
                      <span className="font-num text-sm font-bold text-slate-50 shrink-0">
                        {mkt.poissonProbPct}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.min(100, Math.max(0, mkt.poissonProbPct))}%` }}
                        className={`h-full rounded-full ${
                          isSelected ? 'bg-emerald-400' : 'bg-slate-500'
                        }`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      {mkt.aiSupportNote}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Stage 1 Football Evaluation Cards */}
          <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
            <h4 className="text-sm font-bold text-slate-200">
              مقارنة الفريقين وتقييم البيانات الخام المستقلة (المرحلة 1)
            </h4>
            {aiAnalysis.stage1RawAnalysis.teamComparison && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pb-1">
                {[
                  {
                    title: 'الهجوم الأقوى',
                    text: aiAnalysis.stage1RawAnalysis.teamComparison.strongerAttackAr,
                  },
                  {
                    title: 'الدفاع الأقوى',
                    text: aiAnalysis.stage1RawAnalysis.teamComparison.strongerDefenseAr,
                  },
                  {
                    title: 'ظروف الأرض والخارج',
                    text: aiAnalysis.stage1RawAnalysis.teamComparison.venuePerformanceEdgeAr,
                  },
                  {
                    title: 'قوة الخصوم السابقين',
                    text: aiAnalysis.stage1RawAnalysis.teamComparison.opponentStrengthComparisonAr,
                  },
                  {
                    title: 'الأقرب للفوز',
                    text: aiAnalysis.stage1RawAnalysis.teamComparison.moreLikelyWinnerAr,
                  },
                  {
                    title: 'توقع الأهداف لكل فريق',
                    text: aiAnalysis.stage1RawAnalysis.teamComparison.expectedGoalsOutlookAr,
                  },
                ].map((c) => (
                  <div
                    key={c.title}
                    className="bg-[#090D16] border border-emerald-500/25 rounded-xl p-3 space-y-1"
                  >
                    <p className="text-xs font-bold text-emerald-400">{c.title}</p>
                    <p className="text-xs text-slate-300 leading-relaxed">{c.text}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[
                {
                  title: `هجوم ${home.team.nameAr} (المضيف)`,
                  text: aiAnalysis.stage1RawAnalysis.homeAttackEvaluation,
                },
                {
                  title: `دفاع ${home.team.nameAr} (المضيف)`,
                  text: aiAnalysis.stage1RawAnalysis.homeDefenseEvaluation,
                },
                {
                  title: `هجوم ${away.team.nameAr} (الضيف)`,
                  text: aiAnalysis.stage1RawAnalysis.awayAttackEvaluation,
                },
                {
                  title: `دفاع ${away.team.nameAr} (الضيف)`,
                  text: aiAnalysis.stage1RawAnalysis.awayDefenseEvaluation,
                },
                {
                  title: 'تحليل المستوى وجودة الخصوم',
                  text: aiAnalysis.stage1RawAnalysis.formAndOpponentQualityAnalysis,
                },
                {
                  title: 'أنماط التسجيل والاستقبال',
                  text: aiAnalysis.stage1RawAnalysis.scoringAndConcedingPatterns,
                },
                {
                  title: 'تقييم تأثير الغيابات المؤكدة',
                  text: aiAnalysis.stage1RawAnalysis.absenceImpactAssessment,
                },
                {
                  title: 'النتائج المضللة وفجوات البيانات',
                  text: aiAnalysis.stage1RawAnalysis.misleadingResultsAndGaps,
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3.5 space-y-1.5"
                >
                  <p className="text-xs font-bold text-emerald-400">{card.title}</p>
                  <p className="text-xs text-slate-300 leading-relaxed">{card.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Advanced Analysis Section */}
      <section
        id="advanced-section"
        className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
          <div>
            <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-emerald-400" aria-hidden="true" />
              <span>التحليل المتقدم، قوة الخصوم، والإرهاق بين المباريات</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {restAdvantageText ? restAdvantageText : 'مقارنة شاملة للقوة الهجومية والدفاعية والراحة بين المباريات'}
            </p>
          </div>
          <div className="text-xs text-slate-400 font-num">
            {dataQuality.reliabilityLabel}:{' '}
            <span className="text-emerald-400 font-bold">{dataQuality.score}%</span>
          </div>
        </div>

        {/* Core Metrics Comparison Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse min-w-[560px]">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-3 font-medium">المؤشر الإحصائي</th>
                <th className="py-3 font-semibold text-emerald-400 text-center">
                  {home.team.nameAr} (المضيف)
                </th>
                <th className="py-3 font-semibold text-sky-400 text-center">
                  {away.team.nameAr} (الضيف)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-sm">
              <tr>
                <td className="py-3.5 text-slate-300 font-medium">قوة الهجوم النسبية</td>
                <td className="py-3.5 text-center">
                  <span className="font-num font-bold text-slate-100">{home.attackStrength}</span>
                  <span className="block text-[11px] text-slate-400">{describeAttack(home.attackStrength)}</span>
                </td>
                <td className="py-3.5 text-center">
                  <span className="font-num font-bold text-slate-100">{away.attackStrength}</span>
                  <span className="block text-[11px] text-slate-400">{describeAttack(away.attackStrength)}</span>
                </td>
              </tr>
              <tr>
                <td className="py-3.5 text-slate-300 font-medium">
                  معامل استقبال الأهداف (الأقل = دفاع أقوى)
                </td>
                <td className="py-3.5 text-center">
                  <span className="font-num font-bold text-slate-100">{home.defenseStrength}</span>
                  <span className="block text-[11px] text-slate-400">{describeDefense(home.defenseStrength)}</span>
                </td>
                <td className="py-3.5 text-center">
                  <span className="font-num font-bold text-slate-100">{away.defenseStrength}</span>
                  <span className="block text-[11px] text-slate-400">{describeDefense(away.defenseStrength)}</span>
                </td>
              </tr>
              <tr>
                <td className="py-3.5 text-slate-300 font-medium">تقييم قوة الخصوم (معدل نقاط الخصوم)</td>
                <td className="py-3.5 text-center">
                  <span className="font-num font-bold text-slate-100">
                    {home.opponentQualityScore !== null ? `${home.opponentQualityScore} نقطة/مباراة` : 'غير متاح'}
                  </span>
                  <span className="block text-[11px] text-slate-400">{home.opponentQualityLabel}</span>
                </td>
                <td className="py-3.5 text-center">
                  <span className="font-num font-bold text-slate-100">
                    {away.opponentQualityScore !== null ? `${away.opponentQualityScore} نقطة/مباراة` : 'غير متاح'}
                  </span>
                  <span className="block text-[11px] text-slate-400">{away.opponentQualityLabel}</span>
                </td>
              </tr>
              <tr>
                <td className="py-3.5 text-slate-300 font-medium">المستوى الأخير (آخر 5 مباريات)</td>
                <td className="py-3.5 text-center">
                  <div className="flex items-center justify-center gap-1">
                    {home.recentFormSequence.map((r, i) => {
                      const b = formatResultLetter(r);
                      return (
                        <span
                          key={i}
                          title={b.title}
                          className={`w-6 h-6 rounded border text-[11px] font-bold flex items-center justify-center ${b.classes}`}
                        >
                          {b.label}
                        </span>
                      );
                    })}
                  </div>
                  <span className="block text-[11px] text-slate-400 font-num mt-1">
                    {home.recentFormPoints} من 15 نقطة
                  </span>
                </td>
                <td className="py-3.5 text-center">
                  <div className="flex items-center justify-center gap-1">
                    {away.recentFormSequence.map((r, i) => {
                      const b = formatResultLetter(r);
                      return (
                        <span
                          key={i}
                          title={b.title}
                          className={`w-6 h-6 rounded border text-[11px] font-bold flex items-center justify-center ${b.classes}`}
                        >
                          {b.label}
                        </span>
                      );
                    })}
                  </div>
                  <span className="block text-[11px] text-slate-400 font-num mt-1">
                    {away.recentFormPoints} من 15 نقطة
                  </span>
                </td>
              </tr>
              <tr>
                <td className="py-3.5 text-slate-300 font-medium">تحليل الإرهاق والراحة بين المباريات</td>
                <td className="py-3.5 text-center">
                  <span className="font-semibold text-slate-100">{home.congestion.fatigueLabel}</span>
                  <span className="block text-[11px] text-slate-400 font-num">
                    الفاصل بين آخر مباراتين: {home.congestion.restDaysBetweenLastTwo ?? '—'} ي · منذ آخر مباراة:{' '}
                    {home.congestion.daysSinceLastMatch ?? '—'} ي · {home.congestion.matchesInLast14Days} في 14 ي
                  </span>
                </td>
                <td className="py-3.5 text-center">
                  <span className="font-semibold text-slate-100">{away.congestion.fatigueLabel}</span>
                  <span className="block text-[11px] text-slate-400 font-num">
                    الفاصل بين آخر مباراتين: {away.congestion.restDaysBetweenLastTwo ?? '—'} ي · منذ آخر مباراة:{' '}
                    {away.congestion.daysSinceLastMatch ?? '—'} ي · {away.congestion.matchesInLast14Days} في 14 ي
                  </span>
                </td>
              </tr>
              <tr>
                <td className="py-3.5 text-slate-300 font-medium">متوسط الأهداف المتوقعة الفعلي (xG / xGA)</td>
                <td className="py-3.5 text-center font-num text-xs">
                  {home.avgXG !== null ? `${home.avgXG} / ${home.avgXGA ?? '—'}` : 'غير متاح من المصدر'}
                </td>
                <td className="py-3.5 text-center font-num text-xs">
                  {away.avgXG !== null ? `${away.avgXG} / ${away.avgXGA ?? '—'}` : 'غير متاح من المصدر'}
                </td>
              </tr>
              <tr>
                <td className="py-3.5 text-slate-300 font-medium">متوسط التسديدات (على المرمى) / الاستحواذ</td>
                <td className="py-3.5 text-center font-num text-xs text-slate-200">
                  {home.avgShots !== null
                    ? `${home.avgShots} (${home.avgShotsOnTarget ?? '—'}) · ${home.avgPossession ?? '—'}%`
                    : 'غير متاح'}
                </td>
                <td className="py-3.5 text-center font-num text-xs text-slate-200">
                  {away.avgShots !== null
                    ? `${away.avgShots} (${away.avgShotsOnTarget ?? '—'}) · ${away.avgPossession ?? '—'}%`
                    : 'غير متاح'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Home vs Away Performance Separation */}
        <div className="pt-4 border-t border-slate-800/80 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-4">
            <h4 className="text-sm font-bold text-emerald-400 mb-3">
              تفصيل أداء {home.team.nameAr} (داخل وخارج الأرض)
            </h4>
            <table className="w-full text-right">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="pb-2 font-medium">النطاق</th>
                  <th className="pb-2 font-medium text-center">لعب</th>
                  <th className="pb-2 font-medium text-center">ف-ت-خ</th>
                  <th className="pb-2 font-medium text-center">له (معدل)</th>
                  <th className="pb-2 font-medium text-left">عليه (معدل)</th>
                </tr>
              </thead>
              <tbody>
                <SplitRow title="آخر 5 (إجمالي)" split={home.last5Overall} />
                <SplitRow title="آخر 5 (على أرضه)" split={home.last5Home} />
                <SplitRow title="آخر 5 (خارج أرضه)" split={home.last5Away} />
                <SplitRow title="آخر 10 (إجمالي)" split={home.last10Overall ?? null} />
                <SplitRow title="آخر 10 (على أرضه)" split={home.last10Home ?? null} />
                <SplitRow title="الموسم كامل (على أرضه)" split={home.seasonHome} />
              </tbody>
            </table>
          </div>

          <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-4">
            <h4 className="text-sm font-bold text-sky-400 mb-3">
              تفصيل أداء {away.team.nameAr} (داخل وخارج الأرض)
            </h4>
            <table className="w-full text-right">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="pb-2 font-medium">النطاق</th>
                  <th className="pb-2 font-medium text-center">لعب</th>
                  <th className="pb-2 font-medium text-center">ف-ت-خ</th>
                  <th className="pb-2 font-medium text-center">له (معدل)</th>
                  <th className="pb-2 font-medium text-left">عليه (معدل)</th>
                </tr>
              </thead>
              <tbody>
                <SplitRow title="آخر 5 (إجمالي)" split={away.last5Overall} />
                <SplitRow title="آخر 5 (على أرضه)" split={away.last5Home} />
                <SplitRow title="آخر 5 (خارج أرضه)" split={away.last5Away} />
                <SplitRow title="آخر 10 (إجمالي)" split={away.last10Overall ?? null} />
                <SplitRow title="آخر 10 (خارج أرضه)" split={away.last10Away ?? null} />
                <SplitRow title="الموسم كامل (خارج أرضه)" split={away.seasonAway} />
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Head-to-Head (H2H) History */}
      {headToHead && (
        <section
          id="h2h-section"
          className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
            <div>
              <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
                <History className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>سجل المواجهات المباشرة (Head-to-Head)</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">{headToHead.note}</p>
            </div>
            {headToHead.matchesCount > 0 && (
              <span className="text-xs font-num text-slate-300">
                {headToHead.matchesCount} مواجهة مرصودة
              </span>
            )}
          </div>

          {headToHead.matchesCount > 0 && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
                <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3">
                  <p className="text-[11px] text-emerald-400 truncate">فوز {home.team.nameAr}</p>
                  <p className="text-lg font-bold text-slate-100 font-num mt-0.5">{headToHead.homeWins}</p>
                </div>
                <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3">
                  <p className="text-[11px] text-amber-300">تعادل</p>
                  <p className="text-lg font-bold text-slate-100 font-num mt-0.5">{headToHead.draws}</p>
                </div>
                <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3">
                  <p className="text-[11px] text-sky-400 truncate">فوز {away.team.nameAr}</p>
                  <p className="text-lg font-bold text-slate-100 font-num mt-0.5">{headToHead.awayWins}</p>
                </div>
                <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3">
                  <p className="text-[11px] text-slate-400">معدل الأهداف</p>
                  <p className="text-lg font-bold text-slate-100 font-num mt-0.5">
                    {headToHead.avgTotalGoals ?? '—'}
                  </p>
                </div>
                <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-3 col-span-2 sm:col-span-1">
                  <p className="text-[11px] text-slate-400">كلا الفريقين سجل (BTTS)</p>
                  <p className="text-lg font-bold text-slate-100 font-num mt-0.5">
                    {headToHead.bttsCount}/{headToHead.matchesCount}
                  </p>
                </div>
              </div>

              <div className="divide-y divide-slate-800/70 bg-[#090D16]/50 border border-slate-800 rounded-xl px-4">
                {headToHead.matches.map((h2h) => (
                  <div
                    key={h2h.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <span className="font-num text-slate-400">{formatDateAr(h2h.date)}</span>
                    <div className="flex items-center gap-3 font-medium text-slate-100">
                      <span>{h2h.homeTeamNameAr}</span>
                      <span
                        className="font-num font-bold text-sm text-emerald-300 px-2.5 py-0.5 rounded bg-[#111827] border border-slate-800"
                        dir="ltr"
                      >
                        {h2h.homeGoals} - {h2h.awayGoals}
                      </span>
                      <span>{h2h.awayTeamNameAr}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      {/* Last 5 / Last 10 Matches + Injuries & Lineups */}
      <section id="matches-section" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
            <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
              <Activity className="w-5 h-5 text-emerald-400" aria-hidden="true" />
              <span>
                {matchHistoryRange === 'last10' ? 'آخر 10 مباريات مكتملة' : 'آخر 5 مباريات مكتملة'}
              </span>
            </h3>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => setMatchHistoryRange('last5')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    matchHistoryRange === 'last5'
                      ? 'bg-emerald-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  آخر 5
                </button>
                <button
                  type="button"
                  onClick={() => setMatchHistoryRange('last10')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    matchHistoryRange === 'last10'
                      ? 'bg-emerald-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  آخر 10
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl lg:hidden">
                <button
                  type="button"
                  onClick={() => setActiveTeamTab('home')}
                  className={`flex-1 min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    activeTeamTab === 'home'
                      ? 'bg-emerald-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {home.team.nameAr}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTeamTab('away')}
                  className={`flex-1 min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    activeTeamTab === 'away'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {away.team.nameAr}
                </button>
              </div>
            </div>
          </div>

          <div className="lg:hidden">
            {activeTeamTab === 'home' ? (
              <MatchesTable
                matches={
                  matchHistoryRange === 'last10'
                    ? (home.last10Matches ?? home.last5Matches)
                    : home.last5Matches
                }
                teamName={home.team.nameAr}
              />
            ) : (
              <MatchesTable
                matches={
                  matchHistoryRange === 'last10'
                    ? (away.last10Matches ?? away.last5Matches)
                    : away.last5Matches
                }
                teamName={away.team.nameAr}
              />
            )}
          </div>

          <div className="hidden lg:grid lg:grid-cols-2 gap-6">
            <div>
              <p className="text-xs font-semibold text-emerald-400 mb-2">
                {home.team.nameAr} (المضيف)
              </p>
              <MatchesTable
                matches={
                  matchHistoryRange === 'last10'
                    ? (home.last10Matches ?? home.last5Matches)
                    : home.last5Matches
                }
                teamName={home.team.nameAr}
              />
            </div>
            <div>
              <p className="text-xs font-semibold text-sky-400 mb-2">
                {away.team.nameAr} (الضيف)
              </p>
              <MatchesTable
                matches={
                  matchHistoryRange === 'last10'
                    ? (away.last10Matches ?? away.last5Matches)
                    : away.last5Matches
                }
                teamName={away.team.nameAr}
              />
            </div>
          </div>
        </div>

        {/* Absence Impact & Verification Summary */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="pb-3 border-b border-slate-800/80">
            <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
              <Clock className="w-5 h-5 text-amber-400" aria-hidden="true" />
              <span>تأثير الغيابات وفحص المصادر</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              يُحسب تأثير الهجوم والدفاع فقط للغيابات المؤكدة الخالية من تضارب المصادر
            </p>
          </div>

          <TeamAbsenceImpactBlock team={home} />
          <TeamAbsenceImpactBlock team={away} />
        </div>
      </section>

      {/* Multi-Source Player Availability & Conflict Verification */}
      <section
        id="verification-section"
        className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div>
            <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" aria-hidden="true" />
              <span>نظام التحقق متعدد المصادر للإصابات والإيقافات وأخبار آخر 7 أيام</span>
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              يُعطى الترتيب الأعلى لأخبار النادي والمدرب الرسمية، ثم الإعلام الرياضي الموثوق، ولا يُعتمد الغياب في نموذج Poisson إلا بتطابق مصدرين مستقلين على الأقل وتأثير فعلي للاعب
            </p>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-1.5">
              <span className="text-red-400">إصابة حالية مؤكدة (مصدران+)</span>
              <span aria-hidden="true">·</span>
              <span className="text-orange-400">غياب بسبب الإيقاف</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-300">شكوك أو تعارض</span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-200">بيانات غير كافية</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-400">لاعب عاد للمشاركة / متاح</span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-400">إصابة قديمة غير معروفة الحالة (مفصولة)</span>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl lg:hidden">
            <button
              type="button"
              onClick={() => setActiveVerifTab('home')}
              className={`flex-1 min-h-[44px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                activeVerifTab === 'home'
                  ? 'bg-emerald-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {home.team.nameAr}
            </button>
            <button
              type="button"
              onClick={() => setActiveVerifTab('away')}
              className={`flex-1 min-h-[44px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                activeVerifTab === 'away'
                  ? 'bg-sky-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {away.team.nameAr}
            </button>
          </div>
        </div>

        {/* Newly Discovered Absences (Last 7 Days) */}
        <div className="bg-[#090D16]/75 border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Newspaper className="w-4 h-4 text-sky-400" aria-hidden="true" />
              <span>الغيابات المكتشفة حديثاً خلال آخر 7 أيام</span>
            </h4>
            <span className="text-xs text-slate-400 font-num">
              {newlyDiscoveredAll.length} حالة مكتشفة
            </span>
          </div>

          {newlyDiscoveredAll.length === 0 ? (
            <p className="text-xs text-slate-400 leading-relaxed">
              لم تُرصد غيابات جديدة في أخبار آخر 7 أيام أو التقارير المرتبطة بمباراة الفريقين الحالية.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {newlyDiscoveredAll.map((item, idx) => {
                const safeHref = isSafeHttpUrl(item.link);
                return (
                  <div
                    key={`${item.teamName}-${item.playerName}-${idx}`}
                    className="bg-[#111827]/90 border border-slate-800 rounded-xl p-3 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-100">
                          {item.playerName} · <span className="text-slate-400 font-medium">{item.teamName}</span>
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          المركز: {item.position ?? 'غير محدد'} ·{' '}
                          {item.discoveryOrigin === 'news_7d'
                            ? 'رُصد عبر أخبار آخر 7 أيام'
                            : item.discoveryOrigin === 'match_suspension'
                              ? 'إيقاف من المباراة السابقة'
                              : 'مؤكد عبر مقارنة المصادر'}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          item.corroboratedBySecondSource ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {item.statusLabel}
                      </span>
                    </div>

                    {item.reason && (
                      <p className="text-xs text-slate-300 leading-relaxed">{item.reason}</p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-800/70 text-[11px] text-slate-400">
                      <span className="flex flex-wrap items-center gap-1">
                        {safeHref ? (
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-200 hover:text-emerald-300 inline-flex items-center gap-1 underline decoration-slate-700"
                          >
                            <span>{item.source}</span>
                            <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="text-slate-300">{item.source}</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="text-sky-300/90">{item.sourceTierLabel}</span>
                      </span>
                      <span className="font-num">
                        {item.publishedAt ? `نشر: ${formatDateTimeAr(item.publishedAt)}` : 'بدون تاريخ نشر'}
                        {' · '}
                        {item.corroboratedBySecondSource ? 'مؤكد بمصدرين+' : 'مصدر واحد (لم يُعدّل بواسون)'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:hidden">
          {activeVerifTab === 'home' ? (
            <TeamVerifiedPlayersBlock team={home} />
          ) : (
            <TeamVerifiedPlayersBlock team={away} />
          )}
        </div>

        <div className="hidden lg:grid lg:grid-cols-2 gap-6">
          <TeamVerifiedPlayersBlock team={home} />
          <TeamVerifiedPlayersBlock team={away} />
        </div>
      </section>

      {/* Official Upcoming vs Previous Match Lineups */}
      <section className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="pb-3 border-b border-slate-800/80">
          <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-400" aria-hidden="true" />
            <span>التحقق من التشكيلة الرسمية للمباراة الحالية</span>
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            تُعرض التشكيلة الرسمية للمباراة الحالية فور صدورها فقط، وتُفصل عن تشكيلة آخر مباراة مكتملة منعاً لأي خلط
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <TeamLineupBlock team={home} />
          <TeamLineupBlock team={away} />
        </div>
      </section>

      {/* Standalone Injury Data Quality Section */}
      <section
        id="injury-quality-section"
        className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div>
            <h3 className="text-lg font-bold text-slate-50 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-sky-400" aria-hidden="true" />
              <span>
                المؤشر المستقل لجودة بيانات الإصابات والغيابات ({injuryDataQuality.score}% · {injuryDataQuality.levelLabel})
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              يُحسب فقط من الأخبار الفعلية المسترجعة وحداثتها وتعدد المصادر ذات النتائج الحقيقية وفحص آخر مشاركة والتشكيلة، ولا يرتفع بمجرد اتصال الموقع
            </p>
          </div>
          <div className="w-full sm:w-48 h-2.5 bg-[#090D16] rounded-full overflow-hidden shrink-0">
            <div
              style={{ width: `${injuryDataQuality.score}%` }}
              className={`h-full rounded-full ${
                injuryDataQuality.score >= 75
                  ? 'bg-emerald-400'
                  : injuryDataQuality.score >= 45
                    ? 'bg-amber-400'
                    : 'bg-red-400'
              }`}
            />
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">{injuryDataQuality.summary}</p>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 items-stretch">
          <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3 text-center">
            <p className="text-[11px] text-slate-400">مصادر استرجعت نتائج فعلية</p>
            <p className="text-base font-bold text-slate-100 font-num mt-1">
              {injuryDataQuality.sourcesWithActualDataCount}
            </p>
            <p className="text-[10px] text-slate-500 font-num mt-0.5">
              من أصل {injuryDataQuality.connectedHttpSourcesCount} متصلة
            </p>
          </div>
          <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3 text-center">
            <p className="text-[11px] text-slate-400">أخبار فعلية مسترجعة</p>
            <p className="text-base font-bold text-sky-300 font-num mt-1">
              {injuryDataQuality.news7dArticlesCount}
            </p>
            <p className="text-[10px] text-slate-500 font-num mt-0.5">
              {injuryDataQuality.freshNews7dCount} خبر جاهزية حديث
            </p>
          </div>
          <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3 text-center">
            <p className="text-[11px] text-slate-400">إصابات مؤكدة بمصدرين+</p>
            <p className="text-base font-bold text-emerald-400 font-num mt-1">
              {injuryDataQuality.confirmedMultiSourceCount}
            </p>
          </div>
          <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3 text-center">
            <p className="text-[11px] text-slate-400">شكوك أو تعارض</p>
            <p className="text-base font-bold text-amber-300 font-num mt-1">
              {injuryDataQuality.conflictOrDoubtCount}
            </p>
          </div>
          <div className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3 text-center col-span-2 sm:col-span-1">
            <p className="text-[11px] text-slate-400">قديمة/عائدون مستبعدون</p>
            <p className="text-base font-bold text-slate-100 font-num mt-1">
              {injuryDataQuality.oldOrReturnedExcludedCount}
            </p>
            <p className="text-[10px] text-slate-500 font-num mt-0.5">
              {injuryDataQuality.recheckedUnconfirmedCount} مفحوص · {injuryDataQuality.returnedToTrainingOrMatchCount} عاد
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
          {injuryDataQuality.factors.map((fac) => (
            <div
              key={fac.key}
              className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3.5 flex items-start gap-3"
            >
              {fac.met ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <XCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-100">{fac.label}</p>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{fac.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* General Statistical Data Reliability & Sources Section */}
      <section
        id="quality-section"
        className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
          <div>
            <h3 className="text-lg font-bold text-slate-50">
              درجة موثوقية التحليل والإحصائيات العامة ({dataQuality.score}% · {dataQuality.reliabilityLabel})
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              مؤشر محسوب فعلياً بناءً على اكتمال بيانات المباريات والأداء، ولا يرتفع إلى «موثوقية عالية» عند نقص الإصابات أو التشكيلات الرسمية
            </p>
          </div>
          <div className="w-full sm:w-48 h-2.5 bg-[#090D16] rounded-full overflow-hidden">
            <div style={{ width: `${dataQuality.score}%` }} className="h-full bg-emerald-400 rounded-full" />
          </div>
        </div>

        {dataQuality.cappedByMissingInjuryOrLineup && dataQuality.capReason && (
          <div className="bg-amber-950/25 border border-amber-500/30 rounded-xl p-3.5 text-xs text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{dataQuality.capReason}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-stretch">
          {dataQuality.checks.map((chk) => (
            <div
              key={chk.key}
              className="bg-[#090D16]/70 border border-slate-800 rounded-xl p-3.5 flex items-start gap-3"
            >
              {chk.available ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <XCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-100">{chk.label}</p>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{chk.detail}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Data Sources & Update Timestamps */}
        <div className="pt-4 border-t border-slate-800/80 space-y-3">
          <h4 className="text-sm font-bold text-slate-200">مصادر البيانات وتواريخ التحديث</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse min-w-[520px]">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-2.5 font-medium">المصدر</th>
                  <th className="py-2.5 font-medium">النطاق</th>
                  <th className="py-2.5 font-medium text-center">الحالة</th>
                  <th className="py-2.5 font-medium text-left">تاريخ التحديث</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {sourceRecords.map((src) => (
                  <tr key={src.name}>
                    <td className="py-2.5 text-slate-100 font-semibold" dir="ltr">
                      {src.name}
                    </td>
                    <td className="py-2.5 text-slate-300">{src.scope}</td>
                    <td className="py-2.5 text-center">
                      <span
                        className={
                          src.status === 'بيانات مسترجعة' || src.status === 'متصل'
                            ? 'text-emerald-400 font-semibold'
                            : src.status === 'متصل بلا نتائج' || src.status === 'جزئي'
                              ? 'text-amber-300 font-semibold'
                              : 'text-slate-400'
                        }
                      >
                        {src.status}
                        {src.articlesCount !== undefined && (
                          <span className="font-num text-slate-400 font-normal">
                            {' '}({src.articlesCount} سجل)
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-2.5 text-left font-num text-slate-400">
                      {formatDateTimeAr(src.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
