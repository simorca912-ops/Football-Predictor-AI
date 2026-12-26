/**
 * Odds-qualified selector for the independent multi-market engine.
 *
 * Probability estimates and their simultaneous confidence bounds must be
 * produced before this module is called. Bookmaker odds are used only to:
 *   1) require a fresh, open quote in the requested decimal-odds band; and
 *   2) check conservative expected value against the quote.
 * They are never accepted by, or fed into, probability estimation.
 *
 * This module does not import the production Poisson engine.
 */

export interface PreMatchMarketEstimate {
  marketKey: string;
  labelAr: string;
  probability: number;
  /** Family-wise / selection-adjusted lower confidence bound across the scanned catalogue. */
  selectionAdjustedLowerBound95: number;
  sampleSize: number;
  eligible: boolean;
  /** Must be false: odds are not model features or probability inputs. */
  oddsUsedInProbability: false;
  reason?: string | null;
}

export interface LiveMarketOddsQuote {
  marketKey: string;
  decimalOdds: number;
  bookmaker: string;
  capturedAtUtc: string;
  status: 'open' | 'suspended' | 'closed';
}

export interface OddsQualifiedSelectorOptions {
  nowUtc: string;
  targetKickoffUtc: string;
  minimumOdds?: number;
  maximumOdds?: number;
  minimumSampleSize?: number;
  minimumConservativeValueEdge?: number;
  maximumQuoteAgeMs?: number;
}

export interface OddsQualifiedMarketPick {
  status: 'selected';
  selectedMarket: string;
  labelAr: string;
  probability: number;
  selectionAdjustedLowerBound95: number;
  decimalOdds: number;
  bookmaker: string;
  quoteCapturedAtUtc: string;
  conservativeValueEdge: number;
  eligibleMarketCount: number;
  scannedMarketCount: number;
  oddsUsedForProbability: false;
}

export interface OddsQualifiedMarketAbstention {
  status: 'abstain';
  selectedMarket: null;
  reason:
    | 'invalid_now'
    | 'invalid_target_kickoff'
    | 'kickoff_not_future'
    | 'invalid_odds_band'
    | 'no_eligible_model_estimates'
    | 'no_fresh_open_odds_in_target_band'
    | 'no_market_passed_conservative_value_gate';
  eligibleMarketCount: number;
  scannedMarketCount: number;
  oddsUsedForProbability: false;
}

export type OddsQualifiedMarketSelection =
  | OddsQualifiedMarketPick
  | OddsQualifiedMarketAbstention;

function timestamp(value: string): number | null {
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function abstain(
  reason: OddsQualifiedMarketAbstention['reason'],
  eligibleMarketCount: number,
  scannedMarketCount: number,
): OddsQualifiedMarketAbstention {
  return {
    status: 'abstain',
    selectedMarket: null,
    reason,
    eligibleMarketCount,
    scannedMarketCount,
    oddsUsedForProbability: false,
  };
}

/**
 * Select exactly one market, or abstain.
 *
 * Ranking is based only on the model's selection-adjusted lower confidence
 * bound, then model probability and evidence volume. Odds only determine
 * whether a quote is in-band and whether the conservative value gate passes.
 */
export function selectOddsQualifiedMarket(
  estimates: readonly PreMatchMarketEstimate[],
  quotes: readonly LiveMarketOddsQuote[],
  options: OddsQualifiedSelectorOptions,
): OddsQualifiedMarketSelection {
  const now = timestamp(options.nowUtc);
  if (now === null) return abstain('invalid_now', 0, estimates.length);
  const targetKickoff = timestamp(options.targetKickoffUtc);
  if (targetKickoff === null) return abstain('invalid_target_kickoff', 0, estimates.length);
  if (targetKickoff <= now) return abstain('kickoff_not_future', 0, estimates.length);

  const minimumOdds = options.minimumOdds ?? 1.5;
  const maximumOdds = options.maximumOdds ?? 1.7;
  const minimumSampleSize = options.minimumSampleSize ?? 100;
  const minimumEdge = options.minimumConservativeValueEdge ?? 0.01;
  const maximumQuoteAgeMs = options.maximumQuoteAgeMs ?? 15 * 60 * 1000;

  if (!Number.isFinite(minimumOdds) || !Number.isFinite(maximumOdds) ||
      minimumOdds <= 1 || maximumOdds < minimumOdds ||
      !Number.isInteger(minimumSampleSize) || minimumSampleSize < 1 ||
      !Number.isFinite(minimumEdge) || minimumEdge < 0 ||
      !Number.isFinite(maximumQuoteAgeMs) || maximumQuoteAgeMs < 0) {
    return abstain('invalid_odds_band', 0, estimates.length);
  }

  const eligible = estimates.filter((item) =>
    item.eligible &&
    item.oddsUsedInProbability === false &&
    typeof item.marketKey === 'string' && item.marketKey.length > 0 &&
    typeof item.labelAr === 'string' && item.labelAr.length > 0 &&
    Number.isFinite(item.probability) && item.probability > 0 && item.probability <= 1 &&
    Number.isFinite(item.selectionAdjustedLowerBound95) &&
    item.selectionAdjustedLowerBound95 > 0 &&
    item.selectionAdjustedLowerBound95 <= item.probability &&
    Number.isInteger(item.sampleSize) && item.sampleSize >= minimumSampleSize,
  );

  if (eligible.length === 0) {
    return abstain('no_eligible_model_estimates', 0, estimates.length);
  }

  const estimateByKey = new Map(eligible.map((item) => [item.marketKey, item]));
  const bestQuoteByKey = new Map<string, LiveMarketOddsQuote>();

  for (const quote of quotes) {
    if (!estimateByKey.has(quote.marketKey) || quote.status !== 'open' ||
        !Number.isFinite(quote.decimalOdds) ||
        quote.decimalOdds < minimumOdds || quote.decimalOdds > maximumOdds ||
        typeof quote.bookmaker !== 'string' || !quote.bookmaker.trim()) continue;

    const captured = timestamp(quote.capturedAtUtc);
    if (captured === null || captured > now || captured >= targetKickoff || now - captured > maximumQuoteAgeMs) continue;

    const existing = bestQuoteByKey.get(quote.marketKey);
    // For the same market, retain the freshest in-band quote. This does not
    // change the market ranking or any model probability.
    if (!existing || captured > (timestamp(existing.capturedAtUtc) ?? -Infinity)) {
      bestQuoteByKey.set(quote.marketKey, quote);
    }
  }

  if (bestQuoteByKey.size === 0) {
    return abstain('no_fresh_open_odds_in_target_band', eligible.length, estimates.length);
  }

  const candidates = [...bestQuoteByKey.entries()].flatMap(([marketKey, quote]) => {
    const estimate = estimateByKey.get(marketKey);
    if (!estimate) return [];
    const conservativeValueEdge = estimate.selectionAdjustedLowerBound95 * quote.decimalOdds - 1;
    if (conservativeValueEdge < minimumEdge) return [];
    return [{ estimate, quote, conservativeValueEdge }];
  });

  if (candidates.length === 0) {
    return abstain('no_market_passed_conservative_value_gate', eligible.length, estimates.length);
  }

  candidates.sort((a, b) =>
    b.estimate.selectionAdjustedLowerBound95 - a.estimate.selectionAdjustedLowerBound95 ||
    b.estimate.probability - a.estimate.probability ||
    b.estimate.sampleSize - a.estimate.sampleSize ||
    a.estimate.marketKey.localeCompare(b.estimate.marketKey));

  const selected = candidates[0];
  return {
    status: 'selected',
    selectedMarket: selected.estimate.marketKey,
    labelAr: selected.estimate.labelAr,
    probability: selected.estimate.probability,
    selectionAdjustedLowerBound95: selected.estimate.selectionAdjustedLowerBound95,
    decimalOdds: selected.quote.decimalOdds,
    bookmaker: selected.quote.bookmaker,
    quoteCapturedAtUtc: selected.quote.capturedAtUtc,
    conservativeValueEdge: selected.conservativeValueEdge,
    eligibleMarketCount: eligible.length,
    scannedMarketCount: estimates.length,
    oddsUsedForProbability: false,
  };
}
