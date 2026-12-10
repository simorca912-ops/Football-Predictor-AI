export type MatchLifecycleState = 'pre' | 'in' | 'post' | 'unknown';

export interface MatchStatusSnapshot {
  eventId: string;
  state: MatchLifecycleState;
  statusText: string;
  homeScore: number | null;
  awayScore: number | null;
  checkedAt: string;
  minute: number | null;
}

type EspnStatusSummary = {
  header?: {
    id?: string;
    competitions?: Array<{
      status?: { type?: { state?: string; completed?: boolean; shortDetail?: string; detail?: string } };
      competitors?: Array<{ id?: string; homeAway?: string; score?: string | number }>;
    }>;
  };
};

export function parseExplicitMatchMinute(...labels: unknown[]): number | null {
  for (const label of labels) {
    if (typeof label !== 'string') continue;
    const match = label.trim().match(/^(\d{1,2})\s*['′]$|^(\d{1,2})(?:st|nd|rd|th)\s+minute$/i);
    if (!match) continue;
    const minute = Number(match[1] ?? match[2]);
    if (Number.isInteger(minute) && minute >= 0 && minute <= 130) return minute;
  }
  return null;
}

function parseScore(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (String(value).trim() === '') return null;
  const score = Number(value);
  return Number.isInteger(score) && score >= 0 ? score : null;
}

/** Fail closed: only an exact fixture/team match with an explicit ESPN state is trusted. */
export function parseEspnMatchStatus(
  summary: EspnStatusSummary,
  eventId: string,
  homeTeamId: string,
  awayTeamId: string,
  checkedAt = new Date().toISOString()
): MatchStatusSnapshot {
  const competition = summary.header?.competitions?.[0];
  const competitors = competition?.competitors ?? [];
  const home = competitors.find((item) => String(item.id ?? '') === homeTeamId && item.homeAway === 'home');
  const away = competitors.find((item) => String(item.id ?? '') === awayTeamId && item.homeAway === 'away');
  const status = competition?.status?.type;
  const rawState = status?.state;
  const state: MatchLifecycleState = status?.completed === true || rawState === 'post'
    ? 'post'
    : rawState === 'in'
      ? 'in'
      : rawState === 'pre'
        ? 'pre'
        : 'unknown';

  if (!summary.header?.id || String(summary.header.id) !== eventId || !home || !away) {
    return { eventId, state: 'unknown', statusText: 'تعذر مطابقة المباراة والفرق في مصدر ESPN', homeScore: null, awayScore: null, checkedAt, minute: null };
  }

  const homeScore = parseScore(home.score);
  const awayScore = parseScore(away.score);
  const statusText = status?.shortDetail || status?.detail ||
    (state === 'post' ? 'انتهت' : state === 'in' ? 'جارية' : state === 'pre' ? 'لم تبدأ' : 'حالة غير معروفة');
  // Only accept an explicit elapsed-minute label. Do not infer a minute from
  // vague live labels or countdown clocks whose semantics are not guaranteed.
  const minute = parseExplicitMatchMinute(status?.shortDetail, status?.detail);

  return { eventId, state, statusText, homeScore, awayScore, checkedAt, minute };
}
