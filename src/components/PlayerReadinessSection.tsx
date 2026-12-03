import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitBranch,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type {
  PlayerConfidenceLevel,
  PlayerReadinessCategory,
  PlayerReadinessRow,
  PoissonPrediction,
  TeamDetailedAnalysis,
  UncertainKeyPlayerScenario,
} from '../shared/types.ts';

interface PlayerReadinessSectionProps {
  home: TeamDetailedAnalysis;
  away: TeamDetailedAnalysis;
  uncertainKeyPlayerScenarios: UncertainKeyPlayerScenario[];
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

function getCategoryStyle(category: PlayerReadinessCategory): string {
  switch (category) {
    case 'injured':
      return 'text-red-300 bg-red-950/40 border-red-700/50';
    case 'suspended':
      return 'text-orange-300 bg-orange-950/40 border-orange-700/50';
    case 'doubtful':
      return 'text-amber-300 bg-amber-950/40 border-amber-700/50';
    case 'tactically_omitted':
      return 'text-sky-300 bg-sky-950/40 border-sky-700/50';
    case 'returned_after_absence':
    case 'available_starter':
      return 'text-emerald-300 bg-emerald-950/40 border-emerald-700/50';
    case 'substitute':
      return 'text-cyan-300 bg-cyan-950/40 border-cyan-700/50';
    case 'no_info':
    default:
      return 'text-slate-300 bg-slate-900 border-slate-700';
  }
}

function getConfidenceColor(level: PlayerConfidenceLevel): string {
  switch (level) {
    case 'عالٍ':
      return 'text-emerald-400';
    case 'متوسط':
      return 'text-amber-300';
    case 'منخفض':
      return 'text-orange-300';
    case 'غير متاح':
    default:
      return 'text-slate-400';
  }
}

function sortReadinessRows(rows: PlayerReadinessRow[]): PlayerReadinessRow[] {
  const priority = (cat: PlayerReadinessCategory): number => {
    switch (cat) {
      case 'injured':
        return 0;
      case 'suspended':
        return 1;
      case 'doubtful':
        return 2;
      case 'tactically_omitted':
        return 3;
      case 'returned_after_absence':
        return 4;
      case 'available_starter':
        return 5;
      case 'substitute':
        return 6;
      case 'no_info':
      default:
        return 7;
    }
  };
  return [...rows].sort((a, b) => {
    if (a.isKeyPlayer !== b.isKeyPlayer) return a.isKeyPlayer ? -1 : 1;
    const pa = priority(a.readinessCategory);
    const pb = priority(b.readinessCategory);
    if (pa !== pb) return pa - pb;
    if (a.startsInLast5 !== b.startsInLast5) return b.startsInLast5 - a.startsInLast5;
    return (b.totalMinutesLast5 ?? -1) - (a.totalMinutesLast5 ?? -1);
  });
}

function ScenarioSummaryCard({
  title,
  accentClass,
  borderClass,
  model,
  homeName,
  awayName,
}: {
  title: string;
  accentClass: string;
  borderClass: string;
  model: PoissonPrediction;
  homeName: string;
  awayName: string;
}) {
  const topScore = model.topCorrectScores[0];
  return (
    <div className={`bg-[#090D16] border ${borderClass} rounded-xl p-4 space-y-3`}>
      <div className="flex items-center justify-between gap-2">
        <p className={`text-xs sm:text-sm font-bold ${accentClass}`}>{title}</p>
        <span className="text-xs font-num text-slate-300" dir="ltr">
          λ {model.lambdaHome.toFixed(2)} - {model.lambdaAway.toFixed(2)}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-2">
          <p className="text-[11px] text-slate-400 truncate">فوز {homeName}</p>
          <p className="text-sm font-bold text-slate-100 font-num mt-0.5">
            {model.homeWinProb}%
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-2">
          <p className="text-[11px] text-slate-400">تعادل</p>
          <p className="text-sm font-bold text-slate-100 font-num mt-0.5">
            {model.drawProb}%
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-lg p-2">
          <p className="text-[11px] text-slate-400 truncate">فوز {awayName}</p>
          <p className="text-sm font-bold text-slate-100 font-num mt-0.5">
            {model.awayWinProb}%
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 pt-2 border-t border-slate-800/80 font-num">
        <span>Over 2.5: {model.over25Prob}%</span>
        <span>BTTS نعم: {model.bttsYesProb}%</span>
        {topScore && (
          <span>
            أقرب نتيجة: {topScore.homeGoals}-{topScore.awayGoals} ({topScore.probability}%)
          </span>
        )}
      </div>
    </div>
  );
}

function TeamReadinessPanel({
  team,
  sideLabel,
  sideAccent,
}: {
  team: TeamDetailedAnalysis;
  sideLabel: string;
  sideAccent: 'emerald' | 'sky';
}) {
  const [expanded, setExpanded] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<PlayerReadinessCategory | 'all'>('all');

  const report = team.lineupChangesReport;
  const rows = sortReadinessRows(team.playerReadinessTable ?? []);

  const filteredRows =
    categoryFilter === 'all'
      ? rows
      : rows.filter((r) => r.readinessCategory === categoryFilter);
  const visibleRows = expanded ? filteredRows : filteredRows.slice(0, 12);

  const headingAccent = sideAccent === 'emerald' ? 'text-emerald-400' : 'text-sky-400';

  return (
    <div className="bg-[#090D16]/75 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-5">
      {/* Team Header & Official Lineup Warning */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div>
          <p className={`text-xs font-semibold ${headingAccent}`}>{sideLabel}</p>
          <h4 className="text-base sm:text-lg font-bold text-slate-50 mt-0.5">
            جاهزية وتشكيلة {team.team.nameAr}
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span
            className={`px-3 py-1.5 rounded-lg border font-semibold ${
              report.expectedLineupIsOfficial
                ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-300'
                : 'bg-amber-950/30 border-amber-700/50 text-amber-200'
            }`}
          >
            {report.expectedLineupLabel}
          </span>
          <span className="text-slate-400 font-num">
            تشكيلات مقارنة: {report.actualRecentLineupsCount}
            {report.expectedFormation ? ` · ${report.expectedFormation}` : ''}
          </span>
          <span className="text-slate-400 font-num">
            تحديث: {formatDateTimeAr(report.expectedLineupUpdatedAt)}
          </span>
        </div>
      </div>

      {/* Summary Status Breakdown Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3">
          <p className="text-slate-400">أساسيون ثابتون (آخر 3)</p>
          <p className="text-base font-bold text-emerald-300 font-num mt-0.5">
            {report.consistentStarters.length}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3">
          <p className="text-slate-400">عائدون بعد غياب</p>
          <p className="text-base font-bold text-cyan-300 font-num mt-0.5">
            {report.returnedAfterAbsencePlayers.length}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3">
          <p className="text-slate-400">غياب فني (غير مصاب)</p>
          <p className="text-base font-bold text-sky-300 font-num mt-0.5">
            {report.tacticallyOmittedCount}
          </p>
        </div>
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-3">
          <p className="text-slate-400">إصابات مؤكدة / انخفاض دقائق</p>
          <p className="text-base font-bold text-amber-300 font-num mt-0.5">
            {report.injuredCount} / {report.minutesDropPlayers.length}
          </p>
        </div>
      </div>

      {/* Lineup Changes Comparison Grid (vs last 3 actual lineups) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        {/* Consistent Starters */}
        <div className="bg-[#111827]/90 border border-slate-800 rounded-xl p-3.5 space-y-2">
          <p className="font-bold text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>الأساسيون الثابتون في آخر 3 تشكيلات</span>
          </p>
          {report.consistentStarters.length === 0 ? (
            <p className="text-slate-400">
              بيانات التشكيلات الأخيرة غير كافية لتحديد الأساسيين الثابتين.
            </p>
          ) : (
            <div className="space-y-1.5">
              {report.consistentStarters.slice(0, 6).map((p) => (
                <div
                  key={p.playerName}
                  className="flex items-center justify-between gap-2 py-1 border-b border-slate-800/60 last:border-b-0"
                >
                  <span className="font-medium text-slate-200 truncate">
                    {p.playerName}
                    {p.position ? ` (${p.position})` : ''}
                  </span>
                  <span className="text-[11px] text-slate-400 font-num shrink-0">
                    {p.startsInLast3}/3 أساسي · {p.totalMinutesLast5 !== null ? `${p.totalMinutesLast5} د` : 'دقائق غير متاحة'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Missed Last Match (Strictly Separated) */}
        <div className="bg-[#111827]/90 border border-slate-800 rounded-xl p-3.5 space-y-2">
          <p className="font-bold text-sky-300 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>الغائبون عن آخر مباراة (فصل الإصابة عن الاستبعاد الفني)</span>
          </p>
          {report.missedLastMatchPlayers.length === 0 ? (
            <p className="text-slate-400">
              لا توجد غيابات مسجلة عن آخر مباراة مقارنة بآخر 3 تشكيلات.
            </p>
          ) : (
            <div className="space-y-1.5">
              {report.missedLastMatchPlayers.slice(0, 6).map((p) => (
                <div
                  key={p.playerName}
                  className="py-1 border-b border-slate-800/60 last:border-b-0 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200 truncate">
                      {p.playerName}
                      {p.position ? ` (${p.position})` : ''}
                    </span>
                    <span
                      className={`text-[11px] font-semibold shrink-0 ${
                        p.classification === 'injured'
                          ? 'text-red-400'
                          : p.classification === 'suspended'
                            ? 'text-orange-400'
                            : p.classification === 'tactically_omitted'
                              ? 'text-sky-300'
                              : 'text-slate-400'
                      }`}
                    >
                      {p.classificationLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{p.note}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Returned After Absence */}
        <div className="bg-[#111827]/90 border border-slate-800 rounded-xl p-3.5 space-y-2">
          <p className="font-bold text-cyan-300 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>اللاعبون العائدون للمشاركة بعد غياب</span>
          </p>
          {report.returnedAfterAbsencePlayers.length === 0 ? (
            <p className="text-slate-400">
              لم يُرصد لاعبون عائدون بعد غياب في آخر مباراة مكتملة.
            </p>
          ) : (
            <div className="space-y-1.5">
              {report.returnedAfterAbsencePlayers.slice(0, 5).map((p) => (
                <div
                  key={p.playerName}
                  className="py-1 border-b border-slate-800/60 last:border-b-0 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200 truncate">{p.playerName}</span>
                    <span className="text-[11px] text-cyan-300 font-num shrink-0">
                      {p.lastMatchRole} · {formatDateAr(p.lastMatchDate)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{p.note}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Noticeable Minutes Drop */}
        <div className="bg-[#111827]/90 border border-slate-800 rounded-xl p-3.5 space-y-2">
          <p className="font-bold text-amber-300 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>انخفاض ملحوظ في دقائق اللعب</span>
          </p>
          {report.minutesDropPlayers.length === 0 ? (
            <p className="text-slate-400">
              لا يوجد انخفاض ملحوظ مسجل في دقائق اللعب خلال آخر مباراتين.
            </p>
          ) : (
            <div className="space-y-1.5">
              {report.minutesDropPlayers.slice(0, 5).map((p) => (
                <div
                  key={p.playerName}
                  className="py-1 border-b border-slate-800/60 last:border-b-0 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200 truncate">{p.playerName}</span>
                    <span className="text-[11px] text-amber-300 font-num shrink-0">
                      {p.recentAvgMinutes} د مقارنة بـ {p.priorAvgMinutes} د
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{p.note}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Category Filter for Readiness Table */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-bold text-slate-100">
          جدول جاهزية اللاعبين المستقل — {team.team.nameAr} ({filteredRows.length} لاعب)
        </h5>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {(
            [
              ['all', 'الكل'],
              ['injured', 'إصابة مؤكدة'],
              ['suspended', 'إيقاف'],
              ['doubtful', 'شكوك'],
              ['tactically_omitted', 'غياب فني'],
              ['returned_after_absence', 'عاد للمشاركة'],
              ['available_starter', 'أساسي متاح'],
              ['substitute', 'احتياطي'],
              ['no_info', 'غير متوفر'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setCategoryFilter(key);
                setExpanded(false);
              }}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                categoryFilter === key
                  ? 'bg-emerald-400 text-slate-950 border-emerald-300 font-bold'
                  : 'bg-[#111827] text-slate-300 border-slate-800 hover:border-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 9-Column Independent Player Readiness Table */}
      {filteredRows.length === 0 ? (
        <p className="text-xs text-slate-400 py-5 text-center bg-[#111827]/70 border border-slate-800 rounded-xl">
          لا توجد بيانات لاعبين مطابقة لهذا التصنيف لدى فريق {team.team.nameAr}.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto border border-slate-800 rounded-xl bg-[#111827]/70">
            <table className="w-full min-w-[920px] text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400 bg-[#090D16]/70">
                  <th className="py-2.5 px-3">اسم اللاعب</th>
                  <th className="py-2.5 px-2.5">المركز</th>
                  <th className="py-2.5 px-2.5">آخر مشاركة</th>
                  <th className="py-2.5 px-2.5">دقائق آخر 5 مباريات</th>
                  <th className="py-2.5 px-2.5">المشاركات أساسياً</th>
                  <th className="py-2.5 px-2.5">حالة الجاهزية</th>
                  <th className="py-2.5 px-2.5">المصدر</th>
                  <th className="py-2.5 px-2.5">تاريخ المعلومة</th>
                  <th className="py-2.5 px-3">درجة التأكد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {visibleRows.map((row) => {
                  const safeUrl = isSafeHttpUrl(row.sourceLink);
                  return (
                    <tr key={row.playerName} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-100">{row.playerName}</div>
                        {row.isKeyPlayer && (
                          <span className="text-[10px] font-semibold text-emerald-400">
                            لاعب مؤثر
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-300">
                        {row.position ?? 'غير متاح'}
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-300 font-num">
                        {row.lastAppearanceDate ? (
                          <div>
                            <span>{formatDateAr(row.lastAppearanceDate)}</span>
                            {row.lastAppearanceRole && (
                              <span className="block text-[11px] text-slate-400">
                                {row.lastAppearanceRole}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">غير متاح</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 font-num">
                        {row.totalMinutesLast5 !== null ? (
                          <div>
                            <span className="font-bold text-slate-100">
                              {row.totalMinutesLast5} د
                            </span>
                            {row.avgMinutesPerMatch !== null && (
                              <span className="block text-[11px] text-slate-400">
                                متوسط {row.avgMinutesPerMatch} د ({row.minutesMatchesCount} مب)
                              </span>
                            )}
                            {row.recentMinutesDeltaNote && (
                              <span className="block text-[10px] text-amber-300">
                                {row.recentMinutesDeltaNote}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">غير متاح</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-200 font-num">
                        <div>
                          <span>
                            {row.startsInLast5}/{row.matchesAnalyzed}
                          </span>
                          {(row.subAppearancesInLast5 > 0 || row.unusedBenchInLast5 > 0) && (
                            <span className="block text-[10px] text-slate-400">
                              بديل: {row.subAppearancesInLast5} · دكة: {row.unusedBenchInLast5}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getCategoryStyle(
                            row.readinessCategory
                          )}`}
                        >
                          {row.readinessStatusLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-300">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate max-w-[140px]" title={row.source}>
                            {row.source}
                          </span>
                          {safeUrl && (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="فتح رابط المصدر"
                              className="text-sky-400 hover:text-sky-300 shrink-0"
                            >
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-300 font-num">
                        {row.sourceDate
                          ? formatDateAr(row.sourceDate)
                          : formatDateTimeAr(row.sourceUpdatedAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`font-bold ${getConfidenceColor(row.confidenceLevel)}`}>
                          {row.confidenceLevel}
                        </span>
                        <span
                          className="block text-[10px] text-slate-400 max-w-[180px] truncate"
                          title={row.confidenceNote}
                        >
                          {row.confidenceNote}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filteredRows.length > 12 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="min-h-[40px] px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
            >
              {expanded
                ? 'تقليص القائمة (أول 12 لاعباً)'
                : `عرض جميع اللاعبين (${filteredRows.length})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function PlayerReadinessSection({
  home,
  away,
  uncertainKeyPlayerScenarios,
}: PlayerReadinessSectionProps) {
  return (
    <section
      id="readiness-section"
      aria-label="جاهزية اللاعبين والتشكيلات"
      className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div className="space-y-1">
          <h3 className="text-lg sm:text-xl font-bold text-slate-50 flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>جاهزية اللاعبين والتشكيلات</span>
          </h3>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
            فحص مشاركة اللاعبين ودقائق اللعب في آخر 5 مباريات مكتملة ومقارنة آخر 3 تشكيلات فعلية قبل حساب توقع بواسون النهائي.
          </p>
        </div>
        <span className="text-[11px] font-semibold text-slate-300 bg-[#090D16] border border-slate-800 rounded-lg px-3 py-1.5 self-start">
          يتم العرض قبل توقع بواسون النهائي
        </span>
      </div>

      {/* Independent Panel for Home & Away Teams */}
      <TeamReadinessPanel
        team={home}
        sideLabel="الفريق المضيف"
        sideAccent="emerald"
      />

      <TeamReadinessPanel
        team={away}
        sideLabel="الفريق الضيف"
        sideAccent="sky"
      />

      {/* Two-Scenario Poisson Modeling for Uncertain Key Players */}
      <div className="bg-[#090D16]/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h4 className="text-sm sm:text-base font-bold text-slate-100 flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>تأثير اللاعبين المؤثرين ذوي الحالة غير المؤكدة (سيناريوهان منفصلان)</span>
          </h4>
          <span className="text-[11px] text-slate-400 font-num">
            {uncertainKeyPlayerScenarios.length} لاعب مؤثر بحالة غير مؤكدة
          </span>
        </div>

        {uncertainKeyPlayerScenarios.length === 0 ? (
          <div className="bg-[#111827]/70 border border-slate-800 rounded-xl p-3.5 text-xs text-slate-300 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              لا يوجد حالياً لاعب مؤثر في حالة شكوك تتطلب عرض سيناريوهين منفصلين؛ تم اعتماد التوزيع الرياضي وفق الحالات المؤكدة فقط.
            </span>
          </div>
        ) : (
          <div className="space-y-4">
            {uncertainKeyPlayerScenarios.map((sc) => (
              <div
                key={`${sc.teamSide}-${sc.playerName}`}
                className="bg-[#111827] border border-amber-500/30 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-50">
                      {sc.playerName} — {sc.teamNameAr}{' '}
                      {sc.position ? `(${sc.position})` : ''}
                    </p>
                    <p className="text-xs text-amber-300 mt-0.5">{sc.uncertaintyReason}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">{sc.impactNote}</p>
                  </div>
                  <div className="text-[11px] text-slate-400 font-num shrink-0">
                    <p>المصدر: {sc.source}</p>
                    <p>تحديث: {formatDateTimeAr(sc.updatedAt)}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <ScenarioSummaryCard
                    title={`سيناريو 1: ${sc.playerName} يشارك`}
                    accentClass="text-emerald-400"
                    borderClass="border-emerald-500/40"
                    model={sc.withPlayerPoisson}
                    homeName={home.team.nameAr}
                    awayName={away.team.nameAr}
                  />
                  <ScenarioSummaryCard
                    title={`سيناريو 2: ${sc.playerName} لا يشارك`}
                    accentClass="text-amber-300"
                    borderClass="border-amber-500/40"
                    model={sc.withoutPlayerPoisson}
                    homeName={home.team.nameAr}
                    awayName={away.team.nameAr}
                  />
                </div>

                <div className="bg-amber-950/20 border border-amber-500/30 rounded-lg px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{sc.mergeDecisionNote}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
