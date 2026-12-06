import type { DailyMatchItem } from '../src/shared/types.ts';
import type { Quota20MarketKey, Quota20OddsQuote } from '../src/shared/quota20.ts';

interface ApiFootballOddsValue {
  value?: string;
  odd?: string;
  handicap?: string | null;
  suspended?: boolean;
}

interface ApiFootballOddsBet {
  name?: string;
  values?: ApiFootballOddsValue[];
}

interface ApiFootballOddsBookmaker {
  name?: string;
  bets?: ApiFootballOddsBet[];
}

interface ApiFootballOddsFixture {
  fixture?: { id?: number; date?: string };
  league?: { name?: string };
  teams?: {
    home?: { name?: string };
    away?: { name?: string };
  };
  bookmakers?: ApiFootballOddsBookmaker[];
}

interface ApiFootballOddsResponse {
  errors?: Record<string, unknown> | unknown[];
  results?: number;
  paging?: { current?: number; total?: number };
  response?: ApiFootballOddsFixture[];
}

export interface Quota20OddsResult {
  available: boolean;
  fetchedAt: string | null;
  oddsByEvent: Map<string, Partial<Record<Quota20MarketKey, Quota20OddsQuote>>>;
  reason: string | null;
}

interface OddsCacheEntry {
  expiresAt: number;
  value: Quota20OddsResult;
}

const ODDS_CACHE_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_ODDS_PAGES_PER_DATE = 5;
const oddsCache = new Map<string, OddsCacheEntry>();
const oddsInFlight = new Map<string, Promise<Quota20OddsResult>>();

function normalizeName(value: string | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(fc|cf|sc|afc|club)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function fixtureMatches(
  fixture: ApiFootballOddsFixture,
  match: DailyMatchItem
): boolean {
  const home = normalizeName(fixture.teams?.home?.name);
  const away = normalizeName(fixture.teams?.away?.name);
  if (!home || !away) return false;
  if (
    home !== normalizeName(match.homeTeamNameEn) ||
    away !== normalizeName(match.awayTeamNameEn)
  ) return false;

  const apiDate = fixture.fixture?.date ? Date.parse(fixture.fixture.date) : NaN;
  const appDate = Date.parse(match.date);
  if (!Number.isFinite(apiDate) || !Number.isFinite(appDate)) return false;
  return Math.abs(apiDate - appDate) <= 36 * 60 * 60 * 1000;
}

function valueHasLine(value: ApiFootballOddsValue, line: string): boolean {
  const text = `${value.value ?? ''} ${value.handicap ?? ''}`.toLowerCase();
  return text.includes(line);
}

function isHomeOutcome(value: string, homeName: string): boolean {
  const normalized = normalizeName(value);
  return normalized === 'home' || normalized === '1' || normalized === normalizeName(homeName);
}

function isAwayOutcome(value: string, awayName: string): boolean {
  const normalized = normalizeName(value);
  return normalized === 'away' || normalized === '2' || normalized === normalizeName(awayName);
}

function isOver25(value: ApiFootballOddsValue): boolean {
  const label = (value.value ?? '').toLowerCase();
  return label.includes('over') && valueHasLine(value, '2.5');
}

function parseDecimalOdd(value: ApiFootballOddsValue): number | null {
  if (value.suspended) return null;
  const odd = Number(value.odd);
  return Number.isFinite(odd) && odd > 1.01 && odd < 1000 ? odd : null;
}

function collectQuotes(
  fixture: ApiFootballOddsFixture,
  match: DailyMatchItem
): Partial<Record<Quota20MarketKey, Quota20OddsQuote>> {
  const quotes: Partial<Record<Quota20MarketKey, Quota20OddsQuote>> = {};
  for (const bookmaker of fixture.bookmakers ?? []) {
    const bookmakerName = bookmaker.name?.trim() || 'Bookmaker غير معروف';
    for (const bet of bookmaker.bets ?? []) {
      const betName = (bet.name ?? '').toLowerCase();
      for (const value of bet.values ?? []) {
        const odd = parseDecimalOdd(value);
        if (odd === null) continue;
        const label = value.value ?? '';
        const normalizedLabel = normalizeName(label);

        let market: Quota20MarketKey | null = null;
        if (
          (betName.includes('match winner') || betName === '1x2') &&
          isHomeOutcome(label, match.homeTeamNameEn)
        ) market = 'home_win';
        else if (
          (betName.includes('match winner') || betName === '1x2') &&
          isAwayOutcome(label, match.awayTeamNameEn)
        ) market = 'away_win';
        else if (
          (betName.includes('both teams score') || betName.includes('both team to score')) &&
          normalizedLabel === 'yes'
        ) market = 'btts_yes';
        else if (
          (betName.includes('goals over under') || betName.includes('over under')) &&
          !betName.includes('half') &&
          isOver25(value)
        ) market = 'over_25';
        else if (
          (betName.includes('match winner') || betName.includes('winner')) &&
          (betName.includes('over under') || betName.includes('total goals')) &&
          isOver25(value) &&
          (isHomeOutcome(label, match.homeTeamNameEn) || normalizedLabel.includes('home'))
        ) market = 'home_win_over25';
        else if (
          (betName.includes('match winner') || betName.includes('winner')) &&
          (betName.includes('over under') || betName.includes('total goals')) &&
          isOver25(value) &&
          (isAwayOutcome(label, match.awayTeamNameEn) || normalizedLabel.includes('away'))
        ) market = 'away_win_over25';

        if (!market) continue;
        const previous = quotes[market];
        if (!previous || odd > previous.decimalOdds) {
          quotes[market] = { decimalOdds: odd, bookmakerName };
        }
      }
    }
  }
  return quotes;
}

async function fetchOddsPage(date: string, page: number, apiKey: string): Promise<ApiFootballOddsResponse> {
  const url = new URL('https://v3.football.api-sports.io/odds');
  url.searchParams.set('date', date);
  url.searchParams.set('page', String(page));
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'x-apisports-key': apiKey },
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error(`API-Football Odds HTTP ${response.status}`);
  const payload = await response.json() as ApiFootballOddsResponse;
  if (payload.errors && Object.keys(payload.errors as object).length > 0) {
    throw new Error('API-Football لم يرجع بيانات Odds صالحة لهذا التاريخ');
  }
  return payload;
}

export async function getApiFootballQuota20Odds(
  date: string,
  matches: DailyMatchItem[],
  refresh = false
): Promise<Quota20OddsResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { available: false, fetchedAt: null, oddsByEvent: new Map(), reason: 'تاريخ غير صالح لطلب الكوطات' };
  }

  const cached = oddsCache.get(date);
  if (!refresh && cached && cached.expiresAt > Date.now()) return cached.value;
  const inFlight = oddsInFlight.get(date);
  if (!refresh && inFlight) return inFlight;

  const job = (async (): Promise<Quota20OddsResult> => {
    const apiKey = process.env.API_FOOTBALL_KEY?.trim();
    if (!apiKey) {
      return {
        available: false,
        fetchedAt: null,
        oddsByEvent: new Map(),
        reason: 'مفتاح API-Football غير مهيأ في إعدادات الخادم',
      };
    }

    try {
      const firstPage = await fetchOddsPage(date, 1, apiKey);
      const totalPages = Math.max(1, Math.min(
        MAX_ODDS_PAGES_PER_DATE,
        Number(firstPage.paging?.total) || 1
      ));
      const pages = [firstPage];
      for (let page = 2; page <= totalPages; page++) {
        pages.push(await fetchOddsPage(date, page, apiKey));
      }

      const fixtures = pages.flatMap((page) => page.response ?? []);
      const oddsByEvent = new Map<string, Partial<Record<Quota20MarketKey, Quota20OddsQuote>>>();
      for (const match of matches) {
        const possible = fixtures.filter((fixture) => fixtureMatches(fixture, match));
        if (possible.length !== 1) continue;
        const quotes = collectQuotes(possible[0], match);
        if (Object.keys(quotes).length > 0) oddsByEvent.set(match.eventId, quotes);
      }

      const result: Quota20OddsResult = {
        available: true,
        fetchedAt: new Date().toISOString(),
        oddsByEvent,
        reason: fixtures.length === 0
          ? 'API-Football لم يوفر كوطات قبل المباراة لهذا التاريخ'
          : null,
      };
      oddsCache.set(date, { expiresAt: Date.now() + ODDS_CACHE_TTL_MS, value: result });
      return result;
    } catch (error) {
      return {
        available: false,
        fetchedAt: null,
        oddsByEvent: new Map(),
        reason: error instanceof Error ? error.message : 'تعذر جلب كوطات API-Football',
      };
    }
  })();

  oddsInFlight.set(date, job);
  try {
    return await job;
  } finally {
    oddsInFlight.delete(date);
  }
}
