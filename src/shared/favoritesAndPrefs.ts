import type { DailyMatchItem } from './types.ts';

export interface FavoriteLeagueItem {
  slug: string;
  nameAr: string;
  nameEn: string;
  countryAr: string;
}

export interface UserPreferences {
  defaultDateMode: 'today' | 'tomorrow';
  showEnglishNames: boolean;
  showDeepAuditLink: boolean;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  defaultDateMode: 'today',
  showEnglishNames: true,
  showDeepAuditLink: false,
};

const FAV_MATCHES_KEY = 'fp_ai_favorite_matches_v1';
const FAV_LEAGUES_KEY = 'fp_ai_favorite_leagues_v1';
const PREFS_KEY = 'fp_ai_user_prefs_v1';

export function getIsoDateOffset(daysOffset: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Casablanca',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  const date = new Date(Date.UTC(year, month - 1, day + daysOffset));
  return date.toISOString().slice(0, 10);
}

export function formatKickoffTimeAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

export function formatMatchDateTimeAr(iso: string | null): string {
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

export function formatShortDateAr(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function loadFavoriteMatches(): DailyMatchItem[] {
  try {
    const raw = window.localStorage.getItem(FAV_MATCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DailyMatchItem[]) : [];
  } catch {
    return [];
  }
}

export function saveFavoriteMatches(items: DailyMatchItem[]): void {
  try {
    window.localStorage.setItem(FAV_MATCHES_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadFavoriteLeagues(): FavoriteLeagueItem[] {
  try {
    const raw = window.localStorage.getItem(FAV_LEAGUES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FavoriteLeagueItem[]) : [];
  } catch {
    return [];
  }
}

export function saveFavoriteLeagues(items: FavoriteLeagueItem[]): void {
  try {
    window.localStorage.setItem(FAV_LEAGUES_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadUserPreferences(): UserPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw);
    return {
      defaultDateMode: parsed?.defaultDateMode === 'tomorrow' ? 'tomorrow' : 'today',
      showEnglishNames:
        typeof parsed?.showEnglishNames === 'boolean'
          ? parsed.showEnglishNames
          : DEFAULT_PREFERENCES.showEnglishNames,
      showDeepAuditLink:
        typeof parsed?.showDeepAuditLink === 'boolean'
          ? parsed.showDeepAuditLink
          : DEFAULT_PREFERENCES.showDeepAuditLink,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
