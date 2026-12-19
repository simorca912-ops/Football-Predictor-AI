import { randomUUID } from 'node:crypto';
import type { BettingSlipSelection } from '../src/shared/types.ts';

const API_BASE = 'https://api.managebetcodes.app/v1';
const BOOKMAKER = 'linebet';

interface LinebetMarketOutcome {
  canonical_outcome?: string;
  odds?: string;
  available?: boolean;
  key?: string;
}
interface LinebetMarket {
  canonical_market?: string;
  line?: string;
  outcomes?: LinebetMarketOutcome[];
}
interface LinebetEvent {
  event_id?: string;
  home?: string;
  away?: string;
  confidence?: string;
  bookable?: boolean;
  markets?: LinebetMarket[];
}
interface LinebetSearchResponse {
  results?: Array<{ events?: LinebetEvent[] }>;
}
interface LinebetBookResponse {
  success?: boolean;
  code?: string;
  bookmaker?: { key?: string; name?: string };
  verified?: boolean;
  total_odds?: string;
  warning?: string;
  failures?: unknown[];
}

class LinebetBookingError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'LinebetBookingError';
    this.statusCode = statusCode;
  }
}

function canonicalPick(selection: BettingSlipSelection): { market: string; outcome: string; line?: string } {
  switch (selection.marketKey) {
    case 'home_win': return { market: '1X2', outcome: 'home' };
    case 'away_win': return { market: '1X2', outcome: 'away' };
    case 'over_25': return { market: 'Over/Under', outcome: 'over', line: '2.5' };
    case 'btts_yes': return { market: 'Both Teams To Score', outcome: 'yes' };
    case 'btts_no': return { market: 'Both Teams To Score', outcome: 'no' };
    default:
      throw new LinebetBookingError(
        `الاختيار «${selection.marketLabelAr}» غير مدعوم حالياً في ربط Linebet. لم يتم إنشاء قسيمة جزئية.`,
        422
      );
  }
}

async function apiRequest<T>(path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const apiKey = process.env.MANAGE_BET_CODES_API_KEY?.trim();
  if (!apiKey) {
    throw new LinebetBookingError(
      'ربط Linebet غير مفعّل بعد: أضف MANAGE_BET_CODES_API_KEY إلى متغيرات الخادم السرية.',
      503
    );
  }
  const response = await fetch(`${API_BASE}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'X-API-Key': apiKey,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const details = typeof payload.error === 'string' ? payload.error
      : typeof payload.message === 'string' ? payload.message
      : `Manage Bet Codes API returned HTTP ${response.status}`;
    throw new LinebetBookingError(details, response.status >= 400 && response.status < 500 ? 422 : 502);
  }
  return payload as T;
}

function dateOnly(value: string): string {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new LinebetBookingError('تاريخ المباراة غير صالح.', 422);
  return parsed.toISOString().slice(0, 10);
}

export async function bookLinebetSlip(selections: BettingSlipSelection[]): Promise<{
  bookmaker: string;
  code: string;
  verified: boolean;
  totalOdds: string | null;
  selectionCount: number;
}> {
  if (selections.length !== 6) {
    throw new LinebetBookingError('يجب أن تحتوي الورقة على 6 اختيارات بالضبط.', 422);
  }
  const query = selections.map((selection) => {
    const pick = canonicalPick(selection);
    return {
      selection,
      pick,
      date: dateOnly(selection.date),
    };
  });

  const search = await apiRequest<LinebetSearchResponse>('/events/search', {
    bookmaker: BOOKMAKER,
    sport: 'football',
    queries: query.map(({ selection, date }) => ({
      q: `${selection.homeTeamNameEn} vs ${selection.awayTeamNameEn}`,
      from: date,
      to: date,
      limit: 5,
    })),
    include_markets: true,
    market_filter: ['1X2', 'Over/Under', 'Both Teams To Score'],
    include_unbookable: false,
    detail: 'agent',
  });

  const results = search.results ?? [];
  const picks: Array<{ event_id: string; key: string; odds?: string }> = [];
  const unresolved: string[] = [];

  for (let index = 0; index < query.length; index += 1) {
    const { selection, pick } = query[index];
    const events = results[index]?.events ?? [];
    const event = events.find((candidate) =>
      candidate.confidence === 'exact' &&
      candidate.bookable === true &&
      Boolean(candidate.event_id)
    );
    if (!event) {
      unresolved.push(`${selection.homeTeamNameEn} - ${selection.awayTeamNameEn}: لم يتم العثور على مباراة مطابقة وقابلة للحجز`);
      continue;
    }
    const market = (event.markets ?? []).find((candidate) =>
      candidate.canonical_market?.toLowerCase() === pick.market.toLowerCase() &&
      (pick.line === undefined || candidate.line === pick.line)
    );
    const outcome = market?.outcomes?.find((candidate) =>
      candidate.canonical_outcome?.toLowerCase() === pick.outcome &&
      candidate.available === true &&
      typeof candidate.key === 'string' &&
      candidate.key.length > 0
    );
    if (!outcome?.key) {
      unresolved.push(`${selection.homeTeamNameEn} - ${selection.awayTeamNameEn}: السوق أو الاختيار غير متاح في Linebet`);
      continue;
    }
    picks.push({
      event_id: event.event_id!,
      key: outcome.key,
      ...(outcome.odds ? { odds: outcome.odds } : {}),
    });
  }

  if (unresolved.length > 0 || picks.length !== 6) {
    throw new LinebetBookingError(
      `لم يتم إنشاء الكود لأن بعض الاختيارات لم تتطابق بدقة:\n${unresolved.join('\n')}`,
      422
    );
  }

  const booked = await apiRequest<LinebetBookResponse>(
    '/book',
    {
      bookmaker: BOOKMAKER,
      picks,
      strict: true,
      accept_odds_change: false,
    },
    `linebet-${randomUUID()}`
  );

  if (booked.bookmaker?.key && booked.bookmaker.key !== BOOKMAKER) {
    throw new LinebetBookingError('أكد مزود الخدمة أن القسيمة صدرت لعلامة مراهنات مختلفة عن Linebet.', 502);
  }
  if (!booked.success || !booked.code || booked.verified !== true) {
    throw new LinebetBookingError(
      booked.warning || 'لم ينجح التحقق من القسيمة بعد إنشائها. لم نعرض الكود على أنه صالح.',
      502
    );
  }

  return {
    bookmaker: BOOKMAKER,
    code: booked.code,
    verified: true,
    totalOdds: booked.total_odds ?? null,
    selectionCount: picks.length,
  };
}
