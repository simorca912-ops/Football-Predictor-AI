/**
 * Contract for the independent, research-only Best Market prospective ledger.
 * This module deliberately has no imports from the production Poisson engine.
 */

export type MarketForecastStatus = 'selected' | 'abstain';

export interface MarketForecastDecision {
  status: MarketForecastStatus;
  selected_market: string | null;
  selected_probability: number | null;
  reason?: string | null;
}

export interface MarketForecastRecord {
  schema_version: 'prospective-market-forecast-v1';
  event_id: string;
  kickoff_utc: string;
  forecasted_at_utc: string;
  utc_date: string;
  competition: string;
  home_team_id: string;
  away_team_id: string;
  status: MarketForecastStatus;
  selected_market: string | null;
  selected_probability: number | null;
  candidate_count: number;
  eligible_candidate_count?: number;
  reason?: string | null;
  odds_used: false;
  selected_probability_source?: string;
  selected_wilson_lower95?: number;
  selected_competition_baseline?: number;
  selected_conservative_edge?: number;
  arm_a?: MarketForecastDecision;
  arm_b?: MarketForecastDecision;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/(Z|[+-]\\d{2}:\\d{2})$/.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

/**
 * Accept only immutable, pre-kickoff, odds-free records from the documented
 * prospective ledger schema. A caller must additionally compare event ID and
 * kickoff against the live fixture before rendering a recommendation.
 */
export function parseMarketForecastRecord(value: unknown): MarketForecastRecord | null {
  if (!isRecord(value)) return null;
  if (value.schema_version !== 'prospective-market-forecast-v1') return null;
  if (value.odds_used !== false) return null;
  if (value.status !== 'selected' && value.status !== 'abstain') return null;

  const requiredStrings = [
    'event_id', 'competition', 'home_team_id', 'away_team_id', 'utc_date',
  ] as const;
  if (requiredStrings.some((key) => typeof value[key] !== 'string' || !(value[key] as string).trim())) return null;
  if (!isUtcTimestamp(value.kickoff_utc) || !isUtcTimestamp(value.forecasted_at_utc)) return null;
  if (!Number.isInteger(value.candidate_count) || (value.candidate_count as number) < 1) return null;
  if (value.eligible_candidate_count !== undefined &&
      (!Number.isInteger(value.eligible_candidate_count) || (value.eligible_candidate_count as number) < 0)) return null;

  const kickoff = Date.parse(value.kickoff_utc);
  const issued = Date.parse(value.forecasted_at_utc);
  if (issued >= kickoff || issued > kickoff - 6 * 60 * 60 * 1000) return null;
  if (new Date(kickoff).toISOString().slice(0, 10) !== value.utc_date) return null;

  if (value.status === 'selected') {
    if (typeof value.selected_market !== 'string' || !value.selected_market.trim()) return null;
    if (typeof value.selected_probability !== 'number' ||
        !Number.isFinite(value.selected_probability) ||
        value.selected_probability < 0 || value.selected_probability > 1) return null;
  } else if (value.selected_market !== null || value.selected_probability !== null) {
    return null;
  }

  const parseDecision = (candidate: unknown): MarketForecastDecision | null => {
    if (!isRecord(candidate) || (candidate.status !== 'selected' && candidate.status !== 'abstain')) return null;
    if (candidate.status === 'selected') {
      if (typeof candidate.selected_market !== 'string' || !candidate.selected_market.trim()) return null;
      if (typeof candidate.selected_probability !== 'number' || !Number.isFinite(candidate.selected_probability) ||
          candidate.selected_probability < 0 || candidate.selected_probability > 1) return null;
    } else if (candidate.selected_market !== null || candidate.selected_probability !== null) {
      return null;
    }
    return candidate as unknown as MarketForecastDecision;
  };
  const armA = value.arm_a === undefined ? undefined : parseDecision(value.arm_a);
  const armB = value.arm_b === undefined ? undefined : parseDecision(value.arm_b);
  if (value.arm_a !== undefined && !armA) return null;
  if (value.arm_b !== undefined && !armB) return null;
  if (armB?.status === 'selected' &&
      (!armA || armA.status !== 'selected' || armB.selected_market !== armA.selected_market)) return null;
  if (armA?.status === 'selected' &&
      (value.status !== 'selected' || value.selected_market !== armA.selected_market ||
       value.selected_probability !== armA.selected_probability)) return null;
  if (armA?.status === 'abstain' && value.status !== 'abstain') return null;

  return value as unknown as MarketForecastRecord;
}

/** A saved forecast is usable only for the exact original kickoff and team identities. */
export function matchesMarketForecastFixture(
  record: MarketForecastRecord,
  fixture: { date: string; homeTeamId: string; awayTeamId: string },
): boolean {
  return Date.parse(record.kickoff_utc) === Date.parse(fixture.date) &&
    record.home_team_id === fixture.homeTeamId &&
    record.away_team_id === fixture.awayTeamId;
}

/** Keeps the first immutable record for each event ID; conflicting duplicates are rejected. */
export function indexMarketForecastRecords(values: unknown): Map<string, MarketForecastRecord> {
  const indexed = new Map<string, MarketForecastRecord>();
  const conflicted = new Set<string>();
  if (!Array.isArray(values)) return indexed;
  for (const value of values) {
    const record = parseMarketForecastRecord(value);
    if (!record) continue;
    if (conflicted.has(record.event_id)) continue;
    const previous = indexed.get(record.event_id);
    if (!previous) {
      indexed.set(record.event_id, record);
      continue;
    }
    if (JSON.stringify(previous) !== JSON.stringify(record)) {
      indexed.delete(record.event_id);
      conflicted.add(record.event_id);
    }
  }
  return indexed;
}


/** Parse the immutable schedule-revision JSONL and return event IDs that must
 * remain excluded. Invalid non-empty rows fail closed instead of silently
 * allowing a previously rescheduled fixture back into the candidate list.
 */
export function parseMarketScheduleRevisionLedger(body: string): string[] {
  const ids = new Set<string>();
  for (const [index, line] of body.split(/\\r?\\n/).entries()) {
    if (!line.trim()) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error(`Invalid schedule revision JSONL row ${index + 1}`);
    }
    if (!isRecord(value) ||
        value.schema_version !== 'prospective-schedule-revision-v1' ||
        typeof value.revision_id !== 'string' || !value.revision_id.trim() ||
        typeof value.event_id !== 'string' || !value.event_id.trim() ||
        value.forecast_bytes_changed !== false ||
        value.odds_used !== false) {
      throw new Error(`Invalid schedule revision record at line ${index + 1}`);
    }
    ids.add(value.event_id);
  }
  return [...ids].sort();
}
