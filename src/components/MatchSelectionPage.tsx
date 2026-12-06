import { ArrowLeftRight, ArrowRight, Calendar, Loader2, RefreshCw, Star } from 'lucide-react';
import { formatMatchDateTimeAr } from '../shared/favoritesAndPrefs.ts';
import type { DailyMatchItem } from '../shared/types.ts';
import { TeamLogo } from './TeamLogo.tsx';

export interface SelectedMatchContext {
  eventId: string;
  leagueSlug: string;
  leagueNameAr: string;
  leagueNameEn: string;
  countryAr: string;
  date: string | null;
  homeTeamId: string;
  homeTeamNameAr: string;
  homeTeamNameEn: string;
  homeLogo: string | null;
  awayTeamId: string;
  awayTeamNameAr: string;
  awayTeamNameEn: string;
  awayLogo: string | null;
  statusState?: 'pre' | 'in' | 'post';
  statusText?: string;
  rawDailyMatch?: DailyMatchItem;
}

interface MatchSelectionPageProps {
  match: SelectedMatchContext;
  loading: boolean;
  error: string | null;
  hasPrediction: boolean;
  isFinished: boolean;
  backtestLoading: boolean;
  onRunBacktest: () => void;
  refreshConfirmation: string | null;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onBack: () => void;
  onSwapTeams: () => void;
  onRunAnalysis: () => void;
  onRefreshAnalysis: () => void;
  showEnglishNames: boolean;
}

export function MatchSelectionPage({
  match,
  loading,
  error,
  hasPrediction,
  isFinished,
  backtestLoading,
  onRunBacktest,
  refreshConfirmation,
  isFavorite,
  onToggleFavorite,
  onBack,
  onSwapTeams,
  onRunAnalysis,
  onRefreshAnalysis,
  showEnglishNames,
}: MatchSelectionPageProps) {
  return (
    <section
      aria-label="المباراة المختارة"
      className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5"
    >
      {/* Top Bar: Back + Match Meta + Favorite */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
        >
          <ArrowRight className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          <span>العودة</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span className="font-semibold text-emerald-400">{match.leagueNameAr}</span>
          <span aria-hidden="true">·</span>
          <span>{match.countryAr}</span>
          {match.date && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 text-slate-300 font-num">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                {formatMatchDateTimeAr(match.date)}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {match.rawDailyMatch && (
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-label={isFavorite ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Star
                className={`w-4 h-4 ${isFavorite ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}`}
                aria-hidden="true"
              />
              <span>{isFavorite ? 'مفضلة' : 'حفظ'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ONLY the Two Selected Teams & Match Information */}
      <div className="grid grid-cols-1 sm:grid-cols-7 items-center gap-4 py-1">
        {/* Home Team */}
        <div className="sm:col-span-3 flex items-center gap-3.5 sm:justify-start">
          <TeamLogo logo={match.homeLogo} name={match.homeTeamNameAr} size="lg" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-emerald-400">المضيف</p>
            <h1 className="text-lg sm:text-2xl font-bold text-slate-50 truncate">
              {match.homeTeamNameAr}
            </h1>
            {showEnglishNames && match.homeTeamNameAr !== match.homeTeamNameEn && (
              <p className="text-xs text-slate-400 truncate">{match.homeTeamNameEn}</p>
            )}
          </div>
        </div>

        {/* Center VS & Swap */}
        <div className="sm:col-span-1 flex sm:flex-col items-center justify-center gap-2">
          <span
            className="text-sm sm:text-base font-bold tracking-widest text-slate-400 font-num"
            dir="ltr"
          >
            VS
          </span>
          <button
            type="button"
            onClick={onSwapTeams}
            disabled={loading}
            title="تبديل المضيف والضيف"
            aria-label="تبديل المضيف والضيف"
            className="min-w-[36px] min-h-[36px] rounded-lg bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-100 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Away Team */}
        <div className="sm:col-span-3 flex items-center gap-3.5 sm:flex-row-reverse sm:text-left">
          <TeamLogo logo={match.awayLogo} name={match.awayTeamNameAr} size="lg" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-400">الضيف</p>
            <h1 className="text-lg sm:text-2xl font-bold text-slate-50 truncate">
              {match.awayTeamNameAr}
            </h1>
            {showEnglishNames && match.awayTeamNameAr !== match.awayTeamNameEn && (
              <p className="text-xs text-slate-400 truncate">{match.awayTeamNameEn}</p>
            )}
          </div>
        </div>
      </div>

      {/* Action / Status Footer inside Match Selection */}
      {loading && (
        <div
          role="status"
          className="pt-4 border-t border-slate-800/80 flex items-center justify-center gap-2.5 text-sm font-semibold text-emerald-300"
        >
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          <span>جاري جمع بيانات المباراة وحساب احتمالات بواسون...</span>
        </div>
      )}

      {!loading && error && !isFinished && (
        <div
          role="alert"
          className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div>
            <p className="text-sm font-bold text-red-300">تعذر جلب تحليل المباراة</p>
            <p className="text-xs text-red-200/80 mt-0.5">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRunAnalysis}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      )}

      {!loading && isFinished && (
        <div className="pt-4 border-t border-slate-800/80 flex flex-col items-center gap-3">
          <p className="text-center text-sm font-semibold text-slate-300">
            انتهت المباراة. لن يتم إنشاء توقع جديد أو تغيير التوقع المحفوظ قبل انطلاقها.
          </p>
          <button
            type="button"
            onClick={onRunBacktest}
            disabled={backtestLoading}
            className="min-h-[46px] px-6 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 text-sm font-bold transition-colors whitespace-nowrap cursor-pointer"
          >
            {backtestLoading ? 'جاري إعداد التحليل التاريخي...' : 'Backtest · تحليل تاريخي'}
          </button>
        </div>
      )}

      {!loading && !isFinished && !error && hasPrediction && (
        <div className="pt-4 border-t border-slate-800/80 flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onRefreshAnalysis}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-700 text-emerald-300 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>إعادة التحليل بالبيانات والمحرك الحالي</span>
          </button>
          {refreshConfirmation && (
            <p role="status" className="text-center text-xs text-slate-300" aria-live="polite">
              {refreshConfirmation}
            </p>
          )}
        </div>
      )}

      {!loading && !isFinished && !error && !hasPrediction && (
        <div className="pt-4 border-t border-slate-800/80 flex justify-center">
          <button
            type="button"
            onClick={onRunAnalysis}
            className="min-h-[46px] px-6 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-bold transition-colors whitespace-nowrap cursor-pointer"
          >
            بدء تحليل الرهان
          </button>
        </div>
      )}
    </section>
  );
}
