import { ChevronLeft, Star, Trash2, Trophy } from 'lucide-react';
import { buildCompetitionMeta } from '../shared/arabicNames.ts';
import {
  formatKickoffTimeAr,
  formatShortDateAr,
  type FavoriteLeagueItem,
} from '../shared/favoritesAndPrefs.ts';
import type { DailyMatchItem } from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

interface FavoritesPageProps {
  favoriteMatches: DailyMatchItem[];
  favoriteLeagues: FavoriteLeagueItem[];
  onSelectMatch: (match: DailyMatchItem) => void;
  onRemoveMatch: (eventId: string) => void;
  onSelectLeague: (slug: string) => void;
  onRemoveLeague: (slug: string) => void;
  onGoHome: () => void;
  onGoLeagues: () => void;
  showEnglishNames: boolean;
}

export function FavoritesPage({
  favoriteMatches,
  favoriteLeagues,
  onSelectMatch,
  onRemoveMatch,
  onSelectLeague,
  onRemoveLeague,
  onGoHome,
  onGoLeagues,
  showEnglishNames,
}: FavoritesPageProps) {
  const sortedMatches = [...favoriteMatches].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  const isEmpty = sortedMatches.length === 0 && favoriteLeagues.length === 0;

  return (
    <div className="space-y-6">
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-1">
        <h1 className="text-xl sm:text-2xl font-bold text-slate-50">المفضلة</h1>
        <p className="text-xs sm:text-sm text-slate-400">
          المباريات والدوريات المحفوظة للوصول السريع إلى التحليل والتوقعات.
        </p>
      </section>

      {isEmpty ? (
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center space-y-4">
          <Star className="w-10 h-10 text-slate-500 mx-auto" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-100">لا توجد عناصر محفوظة بعد</h2>
            <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
              اضغط على أيقونة النجمة في أي مباراة أو دوري لإضافتها هنا والرجوع إليها بسرعة.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onGoHome}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
            >
              تصفح المباريات
            </button>
            <button
              type="button"
              onClick={onGoLeagues}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
            >
              تصفح الدوريات
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Favorite Matches */}
          {sortedMatches.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-bold text-slate-200">المباريات المحفوظة</h2>
                <span className="text-xs text-slate-400 font-num">{sortedMatches.length}</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {sortedMatches.map((m) => {
                  const meta = buildCompetitionMeta(m.competitionSlug, m.competitionNameEn);
                  return (
                    <article
                      key={m.eventId}
                      className="bg-[#111827] border border-slate-800 hover:border-emerald-500/50 rounded-2xl transition-colors flex flex-col justify-between"
                    >
                      <div className="px-4 pt-3 pb-2 border-b border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-emerald-400 truncate">
                          {m.competitionNameAr} · {meta.countryAr}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-num text-slate-300">
                            {formatShortDateAr(m.date)} · {formatKickoffTimeAr(m.date)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemoveMatch(m.eventId)}
                            aria-label="إزالة المباراة من المفضلة"
                            className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-red-300 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectMatch(m)}
                        className="w-full p-4 text-right space-y-2.5 cursor-pointer hover:bg-slate-900/40 rounded-b-2xl transition-colors"
                      >
                        <div className="flex items-center gap-2.5">
                          <TeamLogo logo={m.homeLogo} name={m.homeTeamNameAr} size="sm" />
                          <span className="text-sm font-bold text-slate-100 truncate">
                            {m.homeTeamNameAr}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <TeamLogo logo={m.awayLogo} name={m.awayTeamNameAr} size="sm" />
                          <span className="text-sm font-bold text-slate-100 truncate">
                            {m.awayTeamNameAr}
                          </span>
                        </div>
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Favorite Leagues */}
          {favoriteLeagues.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-sm font-bold text-slate-200">الدوريات المفضلة</h2>
                <span className="text-xs text-slate-400 font-num">{favoriteLeagues.length}</span>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-2xl divide-y divide-slate-800/80">
                {favoriteLeagues.map((league) => (
                  <div
                    key={league.slug}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-900/50 transition-colors first:rounded-t-2xl last:rounded-b-2xl"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectLeague(league.slug)}
                      className="flex-1 min-w-0 text-right flex items-center justify-between gap-3 py-1 cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Trophy className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-100 truncate">
                            {league.nameAr}
                          </p>
                          <p className="text-xs text-slate-400 truncate">
                            {league.countryAr}
                            {showEnglishNames && league.nameAr !== league.nameEn
                              ? ` · ${league.nameEn}`
                              : ''}
                          </p>
                        </div>
                      </div>
                      <ChevronLeft className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveLeague(league.slug)}
                      aria-label="إزالة الدوري من المفضلة"
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-red-300 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
