import { useMemo, useState } from 'react';
import { Calendar, RefreshCw, Search, Star } from 'lucide-react';
import { buildCompetitionMeta, CATEGORY_LABELS_AR } from '../shared/arabicNames.ts';
import { formatKickoffTimeAr, getIsoDateOffset } from '../shared/favoritesAndPrefs.ts';
import type {
  CompetitionCategory,
  DailyMatchesResponse,
  DailyMatchItem,
} from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface HomeMatchesPageProps {
  selectedDate: string;
  onChangeDate: (date: string) => void;
  dailyMatches: DailyMatchesResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectMatch: (match: DailyMatchItem) => void;
  favoriteMatchIds: Set<string>;
  onToggleFavoriteMatch: (match: DailyMatchItem) => void;
  showEnglishNames: boolean;
}

const CATEGORY_TABS: CompetitionCategory[] = [
  'all',
  'domestic_league',
  'domestic_cup',
  'continental',
  'national_team',
  'friendly',
];

export function HomeMatchesPage({
  selectedDate,
  onChangeDate,
  dailyMatches,
  loading,
  error,
  onRetry,
  onSelectMatch,
  favoriteMatchIds,
  onToggleFavoriteMatch,
  showEnglishNames,
}: HomeMatchesPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CompetitionCategory>('all');
  const [selectedLeagueSlug, setSelectedLeagueSlug] = useState<string>('all');

  const todayIso = useMemo(() => getIsoDateOffset(0), []);
  const tomorrowIso = useMemo(() => getIsoDateOffset(1), []);

  const countryBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of dailyMatches?.competitions ?? []) {
      map.set(c.slug, c.countryAr);
    }
    return map;
  }, [dailyMatches]);

  const availableLeagues = useMemo(() => {
    const comps = dailyMatches?.competitions ?? [];
    const filtered =
      selectedCategory === 'all'
        ? comps
        : comps.filter((c) => c.category === selectedCategory);
    return [...filtered].sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar'));
  }, [dailyMatches, selectedCategory]);

  const effectiveLeagueSlug = useMemo(() => {
    if (selectedLeagueSlug === 'all') return 'all';
    return availableLeagues.some((c) => c.slug === selectedLeagueSlug)
      ? selectedLeagueSlug
      : 'all';
  }, [selectedLeagueSlug, availableLeagues]);

  const chronologicalMatches = useMemo(() => {
    const list = dailyMatches?.matches ?? [];
    const q = searchQuery.trim().toLowerCase();

    const filtered = list.filter((m) => {
      if (selectedCategory !== 'all' && m.category !== selectedCategory) return false;
      if (effectiveLeagueSlug !== 'all' && m.competitionSlug !== effectiveLeagueSlug) return false;

      if (q) {
        const country =
          countryBySlug.get(m.competitionSlug) ??
          buildCompetitionMeta(m.competitionSlug, m.competitionNameEn).countryAr;
        const haystack = `${m.homeTeamNameAr} ${m.homeTeamNameEn} ${m.awayTeamNameAr} ${m.awayTeamNameEn} ${m.competitionNameAr} ${m.competitionNameEn} ${country}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return [...filtered].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
  }, [dailyMatches, selectedCategory, effectiveLeagueSlug, searchQuery, countryBySlug]);

  return (
    <div className="space-y-5">
      {/* Page Title & Date Filters */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-50 text-balance">
              مباريات اليوم حسب توقيت الانطلاق
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              {dailyMatches && !loading
                ? `${chronologicalMatches.length} مباراة معروضة · ${dailyMatches.discoveredCompetitionsCount} بطولة متاحة بتاريخ ${selectedDate}`
                : 'اختر التاريخ أو ابحث عن المباراة لفتح صفحة التحليل'}
            </p>
          </div>

          {/* Date Filters: Today, Tomorrow, Select Date */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="تصفية التاريخ"
              className="inline-flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl"
            >
              <button
                type="button"
                onClick={() => {
                  setSelectedLeagueSlug('all');
                  onChangeDate(todayIso);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  selectedDate === todayIso
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedLeagueSlug('all');
                  onChangeDate(tomorrowIso);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  selectedDate === tomorrowIso
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                غداً
              </button>
            </div>

            <label className="relative flex items-center">
              <span className="sr-only">اختر تاريخاً</span>
              <Calendar
                className="w-4 h-4 text-slate-400 absolute right-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="date"
                aria-label="اختر تاريخاً"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) {
                    setSelectedLeagueSlug('all');
                    onChangeDate(e.target.value);
                  }
                }}
                className="min-h-[44px] bg-[#090D16] border border-slate-700/90 focus:border-emerald-400 focus:outline-none rounded-xl pr-9 pl-3 text-xs sm:text-sm text-slate-100 font-num cursor-pointer"
              />
            </label>

            <button
              type="button"
              onClick={onRetry}
              disabled={loading}
              aria-label="تحديث قائمة المباريات"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-slate-200 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Search & League Filter */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
          <div className="md:col-span-7 relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث باسم الفريق، البطولة، أو البلد..."
              aria-label="بحث في المباريات"
              className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/80 focus:border-emerald-400 focus:outline-none rounded-xl pr-10 pl-3 text-sm text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <div className="md:col-span-5">
            <label htmlFor="home-league-filter" className="sr-only">
              تصفية حسب الدوري أو البطولة
            </label>
            <select
              id="home-league-filter"
              value={effectiveLeagueSlug}
              onChange={(e) => setSelectedLeagueSlug(e.target.value)}
              className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/80 focus:border-emerald-400 focus:outline-none rounded-xl px-3 text-sm text-slate-100 cursor-pointer"
            >
              <option value="all">
                كل الدوريات والبطولات ({availableLeagues.length})
              </option>
              {availableLeagues.map((comp) => (
                <option key={comp.slug} value={comp.slug}>
                  {comp.nameAr} — {comp.countryAr} ({comp.matchesCount})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Category Segmented Tabs */}
        <div
          role="group"
          aria-label="تصنيف المسابقات"
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          {CATEGORY_TABS.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat);
                  setSelectedLeagueSlug('all');
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-emerald-400 text-slate-950'
                    : 'bg-[#090D16] text-slate-300 border border-slate-800 hover:border-slate-700 hover:text-white'
                }`}
              >
                {CATEGORY_LABELS_AR[cat]}
              </button>
            );
          })}
        </div>
      </section>

      {/* Error State */}
      {error && (
        <section
          role="alert"
          className="bg-red-950/30 border border-red-800/70 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div>
            <p className="text-sm font-bold text-red-300">تعذر جلب المباريات</p>
            <p className="text-xs text-red-200/80 mt-0.5">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </section>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="h-36 rounded-2xl bg-[#111827] border border-slate-800 p-4 animate-pulse space-y-3"
            >
              <div className="h-3.5 w-44 bg-slate-800 rounded" />
              <div className="h-5 w-full bg-slate-800/80 rounded" />
              <div className="h-5 w-4/5 bg-slate-800/70 rounded" />
            </div>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && chronologicalMatches.length === 0 && (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center space-y-3">
          <p className="text-base font-bold text-slate-200">
            لا توجد مباريات مطابقة للبحث بتاريخ {selectedDate}
          </p>
          <p className="text-xs sm:text-sm text-slate-400">
            جرّب تغيير التاريخ إلى الغد أو إزالة التصفية لعرض جميع المباريات المتاحة.
          </p>
          {(selectedCategory !== 'all' || selectedLeagueSlug !== 'all' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all');
                setSelectedLeagueSlug('all');
                setSearchQuery('');
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
            >
              عرض جميع المباريات
            </button>
          )}
        </section>
      )}

      {/* Chronological Matches List */}
      {!loading && !error && chronologicalMatches.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {chronologicalMatches.map((match) => {
            const country =
              countryBySlug.get(match.competitionSlug) ??
              buildCompetitionMeta(match.competitionSlug, match.competitionNameEn).countryAr;
            const isFav = favoriteMatchIds.has(match.eventId);
            const showScore =
              (match.statusState === 'in' || match.statusState === 'post') &&
              match.homeScore !== null &&
              match.awayScore !== null;

            return (
              <article
                key={match.eventId}
                className="bg-[#111827] border border-slate-800 hover:border-emerald-500/50 rounded-2xl transition-colors flex flex-col justify-between"
              >
                {/* Top Metadata Row (Zero-Pill unboxed text) */}
                <div className="px-4 pt-3.5 pb-2.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5 text-xs">
                    <span className="font-semibold text-emerald-400 truncate">
                      {match.competitionNameAr}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-400 shrink-0">{country}</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-num font-semibold ${
                        match.statusState === 'in'
                          ? 'text-red-400'
                          : match.statusState === 'post'
                            ? 'text-slate-400'
                            : 'text-slate-200'
                      }`}
                    >
                      {match.statusState === 'pre'
                        ? formatKickoffTimeAr(match.date)
                        : match.statusText || formatKickoffTimeAr(match.date)}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavoriteMatch(match);
                      }}
                      aria-label={isFav ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
                      className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-amber-300 transition-colors cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </div>

                {/* Clickable Teams Body */}
                <button
                  type="button"
                  onClick={() => onSelectMatch(match)}
                  className="w-full p-4 text-right space-y-2.5 cursor-pointer flex-1 flex flex-col justify-center hover:bg-slate-900/40 rounded-b-2xl transition-colors"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <TeamLogo logo={match.homeLogo} name={match.homeTeamNameAr} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-100 truncate">
                          {match.homeTeamNameAr}
                        </p>
                        {showEnglishNames && match.homeTeamNameAr !== match.homeTeamNameEn && (
                          <p className="text-[11px] text-slate-500 truncate">
                            {match.homeTeamNameEn}
                          </p>
                        )}
                      </div>
                    </div>
                    {showScore && (
                      <span className="text-sm font-bold font-num text-slate-100 shrink-0">
                        {match.homeScore}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <TeamLogo logo={match.awayLogo} name={match.awayTeamNameAr} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-100 truncate">
                          {match.awayTeamNameAr}
                        </p>
                        {showEnglishNames && match.awayTeamNameAr !== match.awayTeamNameEn && (
                          <p className="text-[11px] text-slate-500 truncate">
                            {match.awayTeamNameEn}
                          </p>
                        )}
                      </div>
                    </div>
                    {showScore && (
                      <span className="text-sm font-bold font-num text-slate-100 shrink-0">
                        {match.awayScore}
                      </span>
                    )}
                  </div>
                </button>
              </article>
            );
          })}
        </div>
      )}

      {/* Raw fixtures without enough verified metadata stay visible, but never enter Poisson. */}
      {!loading && !error && (dailyMatches?.unverifiedItems?.length ?? 0) > 0 && (
        <section
          aria-labelledby="unverified-fixtures-heading"
          className="bg-amber-950/20 border border-amber-800/50 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="unverified-fixtures-heading" className="text-sm font-bold text-amber-200">
              مباريات ببيانات غير مكتملة
            </h2>
            <span className="text-xs text-amber-100/80 font-num">
              {dailyMatches?.unverifiedItems.length} مباراة
            </span>
          </div>
          <p className="text-xs text-amber-100/70">
            تم العثور على هذه المباريات في المصدر، لكن تعذر التحقق من بيانات البطولة أو الفريقين.
            لذلك نعرضها للمعلومة فقط ولا نرسلها إلى محرك Poisson أو التحليل التلقائي.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {dailyMatches?.unverifiedItems.map((item) => (
              <article
                key={item.eventId}
                className="rounded-xl bg-[#090D16]/80 border border-amber-900/40 p-3 space-y-1.5"
              >
                <p className="text-sm font-semibold text-slate-100">
                  {item.match
                    ? `${item.match.homeTeamNameAr} × ${item.match.awayTeamNameAr}`
                    : item.matchName}
                </p>
                <p className="text-[11px] text-amber-100/70">{item.match?.competitionNameEn ?? 'مسابقة غير محددة'}</p>
                <p className="text-[11px] text-slate-400">{item.reason}</p>
              </article>
            ))}
          </div>
        </section>
      )}

    </div>
  );
}
