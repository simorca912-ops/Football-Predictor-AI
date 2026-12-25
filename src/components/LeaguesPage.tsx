import { useMemo, useState } from 'react';
import { ArrowRight, ChevronLeft, RefreshCw, Search, Star } from 'lucide-react';
import { buildCompetitionMeta, CATEGORY_LABELS_AR, SUPPORTED_LEAGUES } from '../shared/arabicNames.ts';
import {
  formatKickoffTimeAr,
  getIsoDateOffset,
  type FavoriteLeagueItem,
} from '../shared/favoritesAndPrefs.ts';
import type {
  CompetitionCategory,
  DailyMatchesResponse,
  DailyMatchItem,
  LeagueInfo,
} from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface LeaguesPageProps {
  dailyMatches: DailyMatchesResponse | null;
  dailyLoading: boolean;
  dailyError: string | null;
  onRetryDaily: () => void;
  activeLeagueSlug: string | null;
  onSelectLeagueSlug: (slug: string | null) => void;
  onSelectMatch: (match: DailyMatchItem) => void;
  favoriteLeagueSlugs: Set<string>;
  onToggleFavoriteLeague: (league: FavoriteLeagueItem) => void;
  favoriteMatchIds: Set<string>;
  onToggleFavoriteMatch: (match: DailyMatchItem) => void;
  showEnglishNames: boolean;
}

const CATEGORY_ORDER: Exclude<CompetitionCategory, 'all'>[] = [
  'domestic_league',
  'domestic_cup',
  'continental',
  'national_team',
  'friendly',
];

export function LeaguesPage({
  dailyMatches,
  dailyLoading,
  dailyError,
  onRetryDaily,
  activeLeagueSlug,
  onSelectLeagueSlug,
  onSelectMatch,
  favoriteLeagueSlugs,
  onToggleFavoriteLeague,
  favoriteMatchIds,
  onToggleFavoriteMatch,
  showEnglishNames,
}: LeaguesPageProps) {
  const [leagueSearch, setLeagueSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CompetitionCategory>('all');
  const [manualHomeId, setManualHomeId] = useState('');
  const [manualAwayId, setManualAwayId] = useState('');


  // Merge today's discovered competitions with SUPPORTED_LEAGUES
  const allLeagues = useMemo(() => {
    const map = new Map<
      string,
      LeagueInfo & { matchesCount: number; category: Exclude<CompetitionCategory, 'all'> }
    >();

    for (const comp of dailyMatches?.competitions ?? []) {
      map.set(comp.slug, {
        slug: comp.slug,
        nameAr: comp.nameAr,
        nameEn: comp.nameEn,
        countryAr: comp.countryAr,
        category: comp.category,
        categoryLabelAr: comp.categoryLabelAr,
        matchesCount: comp.matchesCount,
      });
    }

    for (const l of SUPPORTED_LEAGUES) {
      if (!map.has(l.slug)) {
        const meta = buildCompetitionMeta(l.slug, l.nameEn);
        map.set(l.slug, {
          ...meta,
          category: meta.category ?? 'domestic_league',
          matchesCount: 0,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (b.matchesCount !== a.matchesCount) return b.matchesCount - a.matchesCount;
      return a.nameAr.localeCompare(b.nameAr, 'ar');
    });
  }, [dailyMatches]);

  const filteredLeagues = useMemo(() => {
    const q = leagueSearch.trim().toLowerCase();
    return allLeagues.filter((l) => {
      if (selectedCategory !== 'all' && l.category !== selectedCategory) return false;
      if (q) {
        const hay = `${l.nameAr} ${l.nameEn} ${l.countryAr} ${l.slug}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allLeagues, selectedCategory, leagueSearch]);

  const groupedLeagues = useMemo(() => {
    const groups = new Map<
      Exclude<CompetitionCategory, 'all'>,
      typeof filteredLeagues
    >();
    for (const cat of CATEGORY_ORDER) {
      const items = filteredLeagues.filter((l) => l.category === cat);
      if (items.length > 0) groups.set(cat, items);
    }
    return groups;
  }, [filteredLeagues]);

  const activeLeague = useMemo(() => {
    if (!activeLeagueSlug) return null;
    return (
      allLeagues.find((l) => l.slug === activeLeagueSlug) ??
      buildCompetitionMeta(activeLeagueSlug)
    );
  }, [activeLeagueSlug, allLeagues]);

  const leagueDailyMatches = useMemo(() => {
    if (!activeLeagueSlug || !dailyMatches?.matches) return [];
    const today = getIsoDateOffset(0);
    return [...dailyMatches.matches]
      .filter((m) => m.competitionSlug === activeLeagueSlug && m.date.slice(0, 10) === today)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  }, [activeLeagueSlug, dailyMatches]);

  const manualHomeOptions = useMemo(() => {
    const seen = new Set<string>();
    return leagueDailyMatches.filter((match) => {
      if (seen.has(match.homeTeamId)) return false;
      seen.add(match.homeTeamId);
      return true;
    });
  }, [leagueDailyMatches]);

  const manualAwayOptions = useMemo(() => {
    const seen = new Set<string>();
    return leagueDailyMatches.filter((match) => {
      if (seen.has(match.awayTeamId)) return false;
      seen.add(match.awayTeamId);
      return true;
    });
  }, [leagueDailyMatches]);

  const manualSelectedMatch = leagueDailyMatches.find(
    (match) => match.homeTeamId === manualHomeId && match.awayTeamId === manualAwayId
  ) ?? null;

  // LEAGUE DETAIL VIEW (Matches for clicked league)
  if (activeLeagueSlug && activeLeague) {
    const isFavLeague = favoriteLeagueSlugs.has(activeLeague.slug);

    return (
      <div className="space-y-5">
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onSelectLeagueSlug(null)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ArrowRight className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <span>كل الدوريات</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onToggleFavoriteLeague({
                  slug: activeLeague.slug,
                  nameAr: activeLeague.nameAr,
                  nameEn: activeLeague.nameEn,
                  countryAr: activeLeague.countryAr,
                })
              }
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Star
                className={`w-4 h-4 ${isFavLeague ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}`}
                aria-hidden="true"
              />
              <span>{isFavLeague ? 'في المفضلة' : 'إضافة للمفضلة'}</span>
            </button>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2 border-t border-slate-800/80">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="text-emerald-400 font-semibold">{activeLeague.countryAr}</span>
                <span aria-hidden="true">·</span>
                <span>{activeLeague.categoryLabelAr ?? 'مسابقة'}</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-50">
                {activeLeague.nameAr}
              </h1>
              {showEnglishNames && activeLeague.nameAr !== activeLeague.nameEn && (
                <p className="text-xs text-slate-400">{activeLeague.nameEn}</p>
              )}
            </div>

          </div>
        </section>


        {/* Matches for Selected Date */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-slate-200">
              مباريات اليوم (مرتبة حسب وقت الانطلاق)
            </h2>
            <span className="text-xs text-slate-400 font-num">
              {leagueDailyMatches.length} مباراة
            </span>
          </div>

          {dailyLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[0, 1].map((i) => (
                <div
                  key={i}
                  className="h-28 rounded-2xl bg-[#111827] border border-slate-800 animate-pulse"
                />
              ))}
            </div>
          ) : dailyError && leagueDailyMatches.length === 0 ? (
            <div role="alert" className="bg-red-950/30 border border-red-800/70 rounded-2xl p-6 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-100">
                {dailyError.includes('ما لقيناش مباريات فمصدر البيانات')
                  ? 'ما لقيناش مباريات فمصدر البيانات'
                  : 'تعذر جلب المباريات'}
              </p>
              {!dailyError.includes('ما لقيناش مباريات فمصدر البيانات') && (
                <button
                  type="button"
                  onClick={onRetryDaily}
                  className="min-h-[40px] px-4 rounded-xl bg-red-900/50 hover:bg-red-900 border border-red-700 text-sm font-semibold text-red-100"
                >
                  إعادة المحاولة
                </button>
              )}
            </div>
          ) : leagueDailyMatches.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {leagueDailyMatches.map((m) => {
                const isFav = favoriteMatchIds.has(m.eventId);
                const showScore =
                  (m.statusState === 'in' || m.statusState === 'post') &&
                  m.homeScore !== null &&
                  m.awayScore !== null;
                return (
                  <article
                    key={m.eventId}
                    className="bg-[#111827] border border-slate-800 hover:border-emerald-500/50 rounded-2xl transition-colors"
                  >
                    <div className="px-4 pt-3 pb-2 border-b border-slate-800/80 flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-num font-semibold">
                        {m.statusState === 'pre'
                          ? formatKickoffTimeAr(m.date)
                          : m.statusText || formatKickoffTimeAr(m.date)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavoriteMatch(m);
                        }}
                        aria-label={isFav ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
                        className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-amber-300 cursor-pointer"
                      >
                        <Star
                          className={`w-4 h-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onSelectMatch(m);
                      }}
                      className="w-full p-4 text-right space-y-2.5 cursor-pointer hover:bg-slate-900/40 rounded-b-2xl transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TeamLogo logo={m.homeLogo} name={m.homeTeamNameAr} size="sm" />
                          <span className="text-sm font-bold text-slate-100 truncate">
                            {m.homeTeamNameAr}
                          </span>
                        </div>
                        {showScore && (
                          <span className="text-sm font-bold font-num text-slate-100">
                            {m.homeScore}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TeamLogo logo={m.awayLogo} name={m.awayTeamNameAr} size="sm" />
                          <span className="text-sm font-bold text-slate-100 truncate">
                            {m.awayTeamNameAr}
                          </span>
                        </div>
                        {showScore && (
                          <span className="text-sm font-bold font-num text-slate-100">
                            {m.awayScore}
                          </span>
                        )}
                      </div>
                    </button>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-200">
                لا توجد مباريات اليوم
              </p>
            </div>
          )}
        </section>

        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-slate-100">اختيار يدوي لفريقين من مباريات اليوم</h2>
            <p className="text-xs text-slate-400 mt-1">الاختيار محصور في المواجهات المسجلة اليوم فقط، ولا يشمل المباريات القادمة.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1.5 text-xs text-slate-300">
              <span>الفريق المضيف</span>
              <select value={manualHomeId} onChange={(event) => setManualHomeId(event.target.value)} className="w-full min-h-[44px] bg-[#090D16] border border-slate-700 rounded-xl px-3 text-sm text-slate-100">
                <option value="">اختر الفريق المضيف</option>
                {manualHomeOptions.map((match) => <option key={match.eventId} value={match.homeTeamId}>{match.homeTeamNameAr}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-xs text-slate-300">
              <span>الفريق الضيف</span>
              <select value={manualAwayId} onChange={(event) => setManualAwayId(event.target.value)} className="w-full min-h-[44px] bg-[#090D16] border border-slate-700 rounded-xl px-3 text-sm text-slate-100">
                <option value="">اختر الفريق الضيف</option>
                {manualAwayOptions.map((match) => <option key={match.eventId} value={match.awayTeamId}>{match.awayTeamNameAr}</option>)}
              </select>
            </label>
          </div>
          <button type="button" disabled={!manualSelectedMatch} onClick={() => manualSelectedMatch && onSelectMatch(manualSelectedMatch)} className="min-h-[44px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-sm font-bold disabled:cursor-not-allowed">
            فتح تحليل المواجهة المختارة
          </button>
          {manualHomeId && manualAwayId && !manualSelectedMatch && <p className="text-xs text-amber-300">الفريقان المختاران ليسا مواجهة مسجلة اليوم. اختر زوجاً متطابقاً من مباريات اليوم.</p>}
        </section>
      </div>
    );
  }

  // ORGANIZED LEAGUES DIRECTORY VIEW
  return (
    <div className="space-y-5">
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-50">
              الدوريات والبطولات المتاحة
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              {allLeagues.length} مسابقة منظمة · اضغط على أي بطولة لعرض مباريات اليوم
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRetryDaily}
              disabled={dailyLoading}
              aria-label="تحديث البطولات"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-4 h-4 ${dailyLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={leagueSearch}
              onChange={(e) => setLeagueSearch(e.target.value)}
              placeholder="ابحث عن دوري أو كأس أو بلد..."
              aria-label="بحث في الدوريات"
              className="w-full min-h-[44px] bg-[#090D16] border border-slate-700/80 focus:border-emerald-400 focus:outline-none rounded-xl pr-10 pl-3 text-sm text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <div className="md:col-span-6 flex items-center gap-1.5 overflow-x-auto pb-1">
            {(['all', ...CATEGORY_ORDER] as CompetitionCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-emerald-400 text-slate-950'
                    : 'bg-[#090D16] text-slate-300 border border-slate-800 hover:border-slate-700'
                }`}
              >
                {CATEGORY_LABELS_AR[cat]}
              </button>
            ))}
          </div>
        </div>
      </section>

      {filteredLeagues.length === 0 ? (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-300">
            لا توجد دوريات مطابقة للبحث.
          </p>
        </section>
      ) : (
        <div className="space-y-6">
          {Array.from(groupedLeagues.entries()).map(([cat, list]) => (
            <section key={cat} className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-bold text-emerald-400">
                  {CATEGORY_LABELS_AR[cat]}
                </h2>
                <span className="text-xs text-slate-400 font-num">{list.length} مسابقة</span>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-2xl divide-y divide-slate-800/80">
                {list.map((league) => {
                  const isFav = favoriteLeagueSlugs.has(league.slug);
                  return (
                    <div
                      key={league.slug}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-900/50 transition-colors first:rounded-t-2xl last:rounded-b-2xl"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectLeagueSlug(league.slug)}
                        className="flex-1 min-w-0 text-right flex items-center justify-between gap-3 py-1 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-100 truncate">
                            {league.nameAr}
                          </p>
                          <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                            <span>{league.countryAr}</span>
                            {showEnglishNames && league.nameAr !== league.nameEn && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate">{league.nameEn}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-xs font-num font-semibold text-slate-300">
                            {league.matchesCount > 0 ? `${league.matchesCount} مباراة` : 'تصفح'}
                          </span>
                          <ChevronLeft className="w-4 h-4 text-slate-500" aria-hidden="true" />
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onToggleFavoriteLeague({
                            slug: league.slug,
                            nameAr: league.nameAr,
                            nameEn: league.nameEn,
                            countryAr: league.countryAr,
                          })
                        }
                        aria-label={isFav ? 'إزالة الدوري من المفضلة' : 'إضافة الدوري للمفضلة'}
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-amber-300 transition-colors shrink-0 cursor-pointer"
                      >
                        <Star
                          className={`w-4 h-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
