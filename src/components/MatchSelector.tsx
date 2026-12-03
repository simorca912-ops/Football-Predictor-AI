import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Trophy,
} from 'lucide-react';
import { CATEGORY_LABELS_AR } from '../shared/arabicNames.ts';
import type {
  CompetitionCategory,
  DailyMatchesResponse,
  DailyMatchItem,
  LeagueInfo,
  TeamSummary,
  UpcomingFixture,
} from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface MatchSelectorProps {
  leagues: LeagueInfo[];
  selectedLeague: string;
  onSelectLeague: (slug: string) => void;
  teams: TeamSummary[];
  upcomingFixtures: UpcomingFixture[];
  teamsLoading: boolean;
  teamsError: string | null;
  onRetryTeams: () => void;
  homeTeamId: string;
  awayTeamId: string;
  onSelectHomeTeam: (id: string) => void;
  onSelectAwayTeam: (id: string) => void;
  onSwapTeams: () => void;
  onRunPrediction: () => void;
  predictLoading: boolean;
  dailyDate: string;
  onChangeDailyDate: (date: string) => void;
  dailyMatches: DailyMatchesResponse | null;
  dailyLoading: boolean;
  dailyError: string | null;
  onRetryDailyMatches: () => void;
  onSelectDailyMatch: (match: DailyMatchItem) => void;
}

const CATEGORY_ORDER: CompetitionCategory[] = [
  'all',
  'domestic_league',
  'domestic_cup',
  'continental',
  'national_team',
  'friendly',
];

export function MatchSelector({
  leagues,
  selectedLeague,
  onSelectLeague,
  teams,
  upcomingFixtures,
  teamsLoading,
  teamsError,
  onRetryTeams,
  homeTeamId,
  awayTeamId,
  onSelectHomeTeam,
  onSelectAwayTeam,
  onSwapTeams,
  onRunPrediction,
  predictLoading,
  dailyDate,
  onChangeDailyDate,
  dailyMatches,
  dailyLoading,
  dailyError,
  onRetryDailyMatches,
  onSelectDailyMatch,
}: MatchSelectorProps) {
  const [homeQuery, setHomeQuery] = useState('');
  const [awayQuery, setAwayQuery] = useState('');

  // Global Daily Matches filter state
  const [activeCategory, setActiveCategory] = useState<CompetitionCategory>('all');
  const [selectedDailyCompSlug, setSelectedDailyCompSlug] = useState<string>('all');
  const [dailySearch, setDailySearch] = useState<string>('');
  const [showUnverified, setShowUnverified] = useState<boolean>(false);

  const categoryCounts = useMemo(() => {
    const counts: Record<CompetitionCategory, number> = {
      all: 0,
      domestic_league: 0,
      domestic_cup: 0,
      continental: 0,
      national_team: 0,
      friendly: 0,
    };
    const list = dailyMatches?.matches ?? [];
    counts.all = list.length;
    for (const m of list) {
      counts[m.category] = (counts[m.category] ?? 0) + 1;
    }
    return counts;
  }, [dailyMatches]);

  const competitionsInCategory = useMemo(() => {
    const comps = dailyMatches?.competitions ?? [];
    if (activeCategory === 'all') return comps;
    return comps.filter((c) => c.category === activeCategory);
  }, [dailyMatches, activeCategory]);

  const filteredDailyMatches = useMemo(() => {
    const list = dailyMatches?.matches ?? [];
    const q = dailySearch.trim().toLowerCase();
    return list.filter((m) => {
      if (activeCategory !== 'all' && m.category !== activeCategory) return false;
      if (selectedDailyCompSlug !== 'all' && m.competitionSlug !== selectedDailyCompSlug) {
        return false;
      }
      if (q) {
        const hay = `${m.homeTeamNameAr} ${m.homeTeamNameEn} ${m.awayTeamNameAr} ${m.awayTeamNameEn} ${m.competitionNameAr} ${m.competitionNameEn} ${m.competitionSlug}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dailyMatches, activeCategory, selectedDailyCompSlug, dailySearch]);

  const filteredHomeTeams = useMemo(() => {
    const q = homeQuery.trim().toLowerCase();
    if (!q) return teams;
    return teams.filter(
      (t) =>
        t.nameAr.toLowerCase().includes(q) ||
        t.nameEn.toLowerCase().includes(q) ||
        t.shortName.toLowerCase().includes(q)
    );
  }, [teams, homeQuery]);

  const filteredAwayTeams = useMemo(() => {
    const q = awayQuery.trim().toLowerCase();
    if (!q) return teams;
    return teams.filter(
      (t) =>
        t.nameAr.toLowerCase().includes(q) ||
        t.nameEn.toLowerCase().includes(q) ||
        t.shortName.toLowerCase().includes(q)
    );
  }, [teams, awayQuery]);

  const selectedHome = teams.find((t) => t.id === homeTeamId) ?? null;
  const selectedAway = teams.find((t) => t.id === awayTeamId) ?? null;
  const canSubmit =
    Boolean(homeTeamId) &&
    Boolean(awayTeamId) &&
    homeTeamId !== awayTeamId &&
    !predictLoading &&
    !teamsLoading;

  const formatShortDate = (iso: string) => {
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  };

  const formatTimeOnly = (iso: string) => {
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));
    } catch {
      return iso.slice(11, 16);
    }
  };

  return (
    <section
      id="match-selector"
      className="bg-[#111827] border border-slate-800/90 rounded-2xl p-4 sm:p-6 lg:p-8 space-y-6"
    >
      {/* Top Header & League Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-slate-800/80">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-emerald-400">
            محرك التحليل الإحصائي المباشر
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-50 leading-tight text-balance">
            اختيار المباراة وجمع البيانات التلقائي
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl leading-relaxed">
            استكشف جميع المباريات المبرمجة عالمياً حسب التاريخ (الدوريات، الكؤوس المحلية، البطولات القارية، المنتخبات، والوديات) أو اختر البطولة والفريقين يدوياً لحساب جاهزية اللاعبين وتوزيع بواسون.
          </p>
        </div>

        {/* League Selector */}
        <div className="w-full lg:w-80 shrink-0">
          <label
            htmlFor="league-select"
            className="block text-xs font-medium text-slate-300 mb-2"
          >
            البطولة / المسابقة ({leagues.length} مسابقة متاحة)
          </label>
          <div className="relative">
            <Trophy
              className="w-4 h-4 text-emerald-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <select
              id="league-select"
              value={selectedLeague}
              onChange={(e) => {
                setHomeQuery('');
                setAwayQuery('');
                onSelectLeague(e.target.value);
              }}
              className="w-full min-h-[46px] bg-[#090D16] border border-slate-700/90 focus:border-emerald-400 focus:outline-none rounded-xl pr-10 pl-4 text-sm font-medium text-slate-100 cursor-pointer"
            >
              {leagues.map((l) => (
                <option key={l.slug} value={l.slug}>
                  {l.nameAr} — {l.countryAr}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Global Daily Matches & Auto-Discovered Competitions Browser */}
      <div className="bg-[#090D16]/75 border border-slate-800/90 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-100">
              <Globe className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>مباريات اليوم والمنافسات العالمية (اكتشاف تلقائي)</span>
            </div>
            <p className="text-xs text-slate-400">
              جلب تلقائي لجميع المسابقات النشطة في التاريخ المختار دون حصرها في دوريات محددة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="daily-date-input" className="sr-only">
              تاريخ المباريات
            </label>
            <input
              id="daily-date-input"
              type="date"
              value={dailyDate}
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedDailyCompSlug('all');
                  onChangeDailyDate(e.target.value);
                }
              }}
              className="min-h-[44px] bg-[#111827] border border-slate-700 focus:border-emerald-400 focus:outline-none rounded-xl px-3 text-sm text-slate-100 font-num cursor-pointer"
            />
            <button
              type="button"
              onClick={onRetryDailyMatches}
              disabled={dailyLoading}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${dailyLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>تحديث المباريات</span>
            </button>
          </div>
        </div>

        {/* Category Filter Buttons */}
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="تصنيف المسابقات">
          {CATEGORY_ORDER.map((cat) => {
            const isActive = activeCategory === cat;
            const count = categoryCounts[cat] ?? 0;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setActiveCategory(cat);
                  setSelectedDailyCompSlug('all');
                }}
                className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                    : 'bg-[#111827] text-slate-300 border-slate-800 hover:border-slate-700 hover:text-slate-100'
                }`}
              >
                <span>{CATEGORY_LABELS_AR[cat]}</span>
                <span
                  className={`font-num px-1.5 py-0.5 rounded-md text-[11px] ${
                    isActive ? 'bg-slate-950/15 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search & Competition Sub-filter */}
        {!dailyLoading && !dailyError && dailyMatches && dailyMatches.matches.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={dailySearch}
                onChange={(e) => setDailySearch(e.target.value)}
                placeholder="ابحث باسم الفريق أو الكأس أو الدوري (مثل Copa del Rey أو برشلونة)..."
                aria-label="بحث في مباريات اليوم"
                className="w-full min-h-[44px] bg-[#111827] border border-slate-700/80 focus:border-emerald-400 focus:outline-none rounded-xl pr-10 pl-3 text-sm text-slate-100 placeholder:text-slate-500"
              />
            </div>

            <div>
              <label htmlFor="daily-comp-filter" className="sr-only">
                تصفية حسب البطولة المكتشفة
              </label>
              <select
                id="daily-comp-filter"
                value={selectedDailyCompSlug}
                onChange={(e) => setSelectedDailyCompSlug(e.target.value)}
                className="w-full min-h-[44px] bg-[#111827] border border-slate-700/80 focus:border-emerald-400 focus:outline-none rounded-xl px-3 text-sm text-slate-100 cursor-pointer"
              >
                <option value="all">
                  كل المسابقات في التصنيف ({competitionsInCategory.length} مسابقة)
                </option>
                {competitionsInCategory.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.nameAr} ({c.matchesCount} مباراة) — {c.categoryLabelAr}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Transparency Summary Strip */}
        {dailyMatches && !dailyLoading && (
          <div className="bg-[#111827]/90 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <p className="text-[11px] text-slate-400">المباريات المسترجعة فعلياً</p>
                <p className="font-bold text-slate-100 font-num mt-0.5">
                  {dailyMatches.totalMatchesFetched} مباراة
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">المسابقات المكتشفة</p>
                <p className="font-bold text-emerald-300 font-num mt-0.5">
                  {dailyMatches.discoveredCompetitionsCount} مسابقة
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">كتالوج البطولات المفحوص</p>
                <p className="font-bold text-slate-200 font-num mt-0.5">
                  {dailyMatches.totalCatalogLeaguesCount > 0
                    ? `${dailyMatches.totalCatalogLeaguesCount} بطولة (${dailyMatches.catalogPagesFetched} صفحات)`
                    : 'غير متاح'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">المصدر وآخر تحديث</p>
                <p className="font-semibold text-slate-200 font-num mt-0.5 truncate" title={dailyMatches.sourceName}>
                  {dailyMatches.sourceName} · {formatShortDate(dailyMatches.lastUpdatedAt)}
                </p>
              </div>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed pt-1 border-t border-slate-800/80">
              {dailyMatches.sourceNote}
            </p>

            {dailyMatches.unverifiedItems.length > 0 && (
              <div className="pt-1 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setShowUnverified((v) => !v)}
                  className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    تنبيه: {dailyMatches.unverifiedItems.length} مباراة لم تكتمل بيانات فرقها في المصدر ({showUnverified ? 'إخفاء' : 'عرض التفاصيل'})
                  </span>
                </button>
                {showUnverified && (
                  <ul className="mt-2 space-y-1 text-[11px] text-amber-200/80 pr-4 list-disc">
                    {dailyMatches.unverifiedItems.slice(0, 12).map((item) => (
                      <li key={item.eventId}>
                        <span className="font-semibold">{item.matchName}</span>: {item.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {/* Daily Matches Error */}
        {dailyError && (
          <div className="p-4 rounded-xl bg-red-950/30 border border-red-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-red-300">تعذر جلب مباريات اليوم</p>
              <p className="text-xs text-red-200/80 mt-0.5">{dailyError}</p>
            </div>
            <button
              type="button"
              onClick={onRetryDailyMatches}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              إعادة المحاولة
            </button>
          </div>
        )}

        {/* Daily Matches Loading */}
        {dailyLoading && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div
                key={idx}
                className="h-28 rounded-xl bg-[#111827] border border-slate-800/80 p-3 animate-pulse space-y-2.5"
              >
                <div className="h-3.5 w-36 bg-slate-800 rounded" />
                <div className="h-5 w-full bg-slate-800/70 rounded" />
                <div className="h-8 w-28 bg-slate-800/60 rounded-lg" />
              </div>
            ))}
          </div>
        )}

        {/* Daily Matches Grid */}
        {!dailyLoading && !dailyError && dailyMatches && (
          filteredDailyMatches.length === 0 ? (
            <div className="py-8 px-4 text-center bg-[#111827]/60 border border-slate-800/70 rounded-xl space-y-1">
              <p className="text-sm font-semibold text-slate-300">
                لا توجد مباريات مطابقة في هذا التصنيف بتاريخ <span className="font-num">{dailyDate}</span>
              </p>
              <p className="text-xs text-slate-400">
                جرّب اختيار «جميع المباريات» أو تغيير التاريخ أو البحث باسم مختلف.
              </p>
            </div>
          ) : (
            <div className="max-h-[440px] overflow-y-auto pl-1 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {filteredDailyMatches.map((m) => {
                const isSelectedMatch =
                  selectedLeague === m.competitionSlug &&
                  homeTeamId === m.homeTeamId &&
                  awayTeamId === m.awayTeamId;
                const showScore =
                  (m.statusState === 'in' || m.statusState === 'post') &&
                  m.homeScore !== null &&
                  m.awayScore !== null;

                return (
                  <div
                    key={m.eventId}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                      isSelectedMatch
                        ? 'bg-emerald-500/10 border-emerald-500/60'
                        : 'bg-[#111827]/85 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 text-[11px]">
                      <div className="min-w-0">
                        <p className="font-bold text-emerald-300 truncate" title={m.competitionNameEn}>
                          {m.competitionNameAr}
                        </p>
                        <p className="text-slate-400 truncate">{m.categoryLabelAr}</p>
                      </div>
                      <span
                        className={`font-num shrink-0 px-2 py-0.5 rounded-md border text-[11px] ${
                          m.statusState === 'in'
                            ? 'bg-red-500/15 border-red-500/40 text-red-300 font-semibold'
                            : m.statusState === 'post'
                              ? 'bg-slate-800 border-slate-700 text-slate-300'
                              : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                        }`}
                      >
                        {m.statusState === 'pre'
                          ? formatTimeOnly(m.date)
                          : m.statusText || formatTimeOnly(m.date)}
                      </span>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <TeamLogo logo={m.homeLogo} name={m.homeTeamNameAr} size="sm" />
                          <span className="text-sm font-semibold text-slate-100 truncate">
                            {m.homeTeamNameAr}
                          </span>
                        </div>
                        {showScore && (
                          <span className="text-sm font-bold text-slate-100 font-num shrink-0">
                            {m.homeScore}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <TeamLogo logo={m.awayLogo} name={m.awayTeamNameAr} size="sm" />
                          <span className="text-sm font-semibold text-slate-100 truncate">
                            {m.awayTeamNameAr}
                          </span>
                        </div>
                        {showScore && (
                          <span className="text-sm font-bold text-slate-100 font-num shrink-0">
                            {m.awayScore}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 font-num truncate">
                        {formatShortDate(m.date)}
                      </span>
                      <button
                        type="button"
                        disabled={predictLoading}
                        onClick={() => onSelectDailyMatch(m)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {predictLoading && isSelectedMatch ? 'جاري التحليل...' : 'تحليل المباراة'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>

      {/* Upcoming Fixtures Quick-Pick inside Selected Competition */}
      {!teamsLoading && upcomingFixtures.length > 0 && (
        <div className="pt-1 pb-2">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>مباريات قادمة في البطولة المختارة (اختيار سريع)</span>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {upcomingFixtures.slice(0, 4).map((fix) => {
              const isSelected =
                homeTeamId === fix.homeTeamId && awayTeamId === fix.awayTeamId;
              return (
                <button
                  key={fix.id}
                  type="button"
                  onClick={() => {
                    onSelectHomeTeam(fix.homeTeamId);
                    onSelectAwayTeam(fix.awayTeamId);
                  }}
                  className={`min-h-[56px] text-right p-3 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between gap-1.5 ${
                    isSelected
                      ? 'bg-emerald-500/10 border-emerald-500/60 text-slate-50'
                      : 'bg-[#090D16]/70 border-slate-800 hover:border-slate-700 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span className="truncate">{fix.homeTeamName}</span>
                    <span className="text-slate-500 shrink-0">ضد</span>
                    <span className="truncate text-left">{fix.awayTeamName}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-num">
                    {formatShortDate(fix.date)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Error State for Teams */}
      {teamsError && (
        <div className="mt-6 p-4 rounded-xl bg-red-950/30 border border-red-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-red-300">تعذر تحميل قائمة الفرق</p>
            <p className="text-xs text-red-200/80 mt-0.5">{teamsError}</p>
          </div>
          <button
            type="button"
            onClick={onRetryTeams}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {teamsLoading && (
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-5">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-xl bg-[#090D16]/60 border border-slate-800/80 space-y-3 animate-pulse"
            >
              <div className="h-5 w-36 bg-slate-800 rounded" />
              <div className="h-11 w-full bg-slate-800/80 rounded-xl" />
              <div className="space-y-2 pt-2">
                <div className="h-12 w-full bg-slate-800/50 rounded-lg" />
                <div className="h-12 w-full bg-slate-800/50 rounded-lg" />
                <div className="h-12 w-full bg-slate-800/50 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Home & Away Team Pickers */}
      {!teamsLoading && !teamsError && (
        <div className="mt-6 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Home Team Selector */}
            <div className="bg-[#090D16]/80 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-emerald-400">
                  الفريق المضيف (على أرضه)
                </span>
                {selectedHome && (
                  <span className="text-xs text-slate-300 font-medium truncate max-w-[180px]">
                    {selectedHome.nameAr}
                  </span>
                )}
              </div>

              <div className="relative">
                <Search
                  className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={homeQuery}
                  onChange={(e) => setHomeQuery(e.target.value)}
                  placeholder="ابحث عن الفريق المضيف بالعربية أو الإنجليزية..."
                  aria-label="بحث عن الفريق المضيف"
                  className="w-full min-h-[44px] bg-[#111827] border border-slate-700/80 focus:border-emerald-400 focus:outline-none rounded-xl pr-10 pl-3 text-sm text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div
                className="max-h-60 overflow-y-auto space-y-1.5 pl-1"
                role="listbox"
                aria-label="قائمة الفرق المضيفة"
              >
                {filteredHomeTeams.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    لا توجد فرق مطابقة للبحث
                  </p>
                ) : (
                  filteredHomeTeams.map((team) => {
                    const isSelected = team.id === homeTeamId;
                    const isOther = team.id === awayTeamId;
                    return (
                      <button
                        key={team.id}
                        type="button"
                        disabled={isOther}
                        onClick={() => onSelectHomeTeam(team.id)}
                        role="option"
                        aria-selected={isSelected}
                        className={`w-full min-h-[48px] px-3 py-2 rounded-xl border text-right flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-emerald-500/15 border-emerald-500/70 text-slate-50'
                            : 'bg-[#111827]/70 border-slate-800/80 hover:border-slate-700 text-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <TeamLogo
                            logo={team.logo}
                            name={team.nameAr}
                            size="sm"
                            accentColor={team.color}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">
                              {team.nameAr}
                            </p>
                            {team.nameAr !== team.nameEn && (
                              <p className="text-[11px] text-slate-400 truncate">
                                {team.nameEn}
                              </p>
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {isSelected ? 'مختار' : isOther ? 'مختار كضيف' : ''}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Away Team Selector */}
            <div className="bg-[#090D16]/80 border border-slate-800 rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-sky-400">
                  الفريق الضيف (خارج أرضه)
                </span>
                {selectedAway && (
                  <span className="text-xs text-slate-300 font-medium truncate max-w-[180px]">
                    {selectedAway.nameAr}
                  </span>
                )}
              </div>

              <div className="relative">
                <Search
                  className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={awayQuery}
                  onChange={(e) => setAwayQuery(e.target.value)}
                  placeholder="ابحث عن الفريق الضيف بالعربية أو الإنجليزية..."
                  aria-label="بحث عن الفريق الضيف"
                  className="w-full min-h-[44px] bg-[#111827] border border-slate-700/80 focus:border-sky-400 focus:outline-none rounded-xl pr-10 pl-3 text-sm text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div
                className="max-h-60 overflow-y-auto space-y-1.5 pl-1"
                role="listbox"
                aria-label="قائمة الفرق الضيفة"
              >
                {filteredAwayTeams.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    لا توجد فرق مطابقة للبحث
                  </p>
                ) : (
                  filteredAwayTeams.map((team) => {
                    const isSelected = team.id === awayTeamId;
                    const isOther = team.id === homeTeamId;
                    return (
                      <button
                        key={team.id}
                        type="button"
                        disabled={isOther}
                        onClick={() => onSelectAwayTeam(team.id)}
                        role="option"
                        aria-selected={isSelected}
                        className={`w-full min-h-[48px] px-3 py-2 rounded-xl border text-right flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-sky-500/15 border-sky-500/70 text-slate-50'
                            : 'bg-[#111827]/70 border-slate-800/80 hover:border-slate-700 text-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <TeamLogo
                            logo={team.logo}
                            name={team.nameAr}
                            size="sm"
                            accentColor={team.color}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">
                              {team.nameAr}
                            </p>
                            {team.nameAr !== team.nameEn && (
                              <p className="text-[11px] text-slate-400 truncate">
                                {team.nameEn}
                              </p>
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {isSelected ? 'مختار' : isOther ? 'مختار كمضيف' : ''}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Match Summary & Action Bar */}
          <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex items-center justify-between sm:justify-start gap-3 bg-[#090D16] border border-slate-800 rounded-xl px-4 py-2.5 min-h-[52px]">
              <div className="flex items-center gap-2 min-w-0">
                <TeamLogo
                  logo={selectedHome?.logo ?? null}
                  name={selectedHome?.nameAr ?? 'المضيف'}
                  size="sm"
                />
                <span className="text-sm font-semibold text-slate-100 truncate">
                  {selectedHome ? selectedHome.nameAr : 'اختر المضيف'}
                </span>
              </div>

              <button
                type="button"
                onClick={onSwapTeams}
                disabled={!homeTeamId && !awayTeamId}
                title="تبديل المضيف والضيف"
                aria-label="تبديل الفريق المضيف والفريق الضيف"
                className="min-w-[40px] min-h-[40px] rounded-lg border border-slate-700 hover:border-slate-600 bg-slate-800/70 flex items-center justify-center text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer disabled:opacity-40"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2 min-w-0">
                <TeamLogo
                  logo={selectedAway?.logo ?? null}
                  name={selectedAway?.nameAr ?? 'الضيف'}
                  size="sm"
                />
                <span className="text-sm font-semibold text-slate-100 truncate">
                  {selectedAway ? selectedAway.nameAr : 'اختر الضيف'}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={!canSubmit}
              onClick={onRunPrediction}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-bold text-sm flex items-center justify-center gap-2.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
            >
              {predictLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>جاري جمع البيانات وحساب بواسون...</span>
                </>
              ) : (
                <span>تشغيل التحليل والتوقع</span>
              )}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
