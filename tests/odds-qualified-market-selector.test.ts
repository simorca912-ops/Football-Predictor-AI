import test from 'node:test';
import assert from 'node:assert/strict';
import { selectOddsQualifiedMarket, type PreMatchMarketEstimate, type LiveMarketOddsQuote } from '../src/shared/oddsQualifiedMarketSelector.ts';

const nowUtc = '2026-12-26T15:00:00.000Z';
const targetKickoffUtc = '2026-12-26T17:00:00.000Z';
const estimates: PreMatchMarketEstimate[] = [
  {
    marketKey: 'home_team_over_0_5',
    labelAr: 'الفريق المحلي يسجل',
    probability: 0.91,
    selectionAdjustedLowerBound95: 0.84,
    sampleSize: 850,
    eligible: true,
    oddsUsedInProbability: false,
  },
  {
    marketKey: 'away_team_over_0_5',
    labelAr: 'الفريق الزائر يسجل',
    probability: 0.89,
    selectionAdjustedLowerBound95: 0.82,
    sampleSize: 910,
    eligible: true,
    oddsUsedInProbability: false,
  },
  {
    marketKey: 'match_over_2_5',
    labelAr: 'أكثر من 2.5 هدف',
    probability: 0.95,
    selectionAdjustedLowerBound95: 0.80,
    sampleSize: 1200,
    eligible: true,
    oddsUsedInProbability: false,
  },
];
const quotes: LiveMarketOddsQuote[] = [
  { marketKey: 'home_team_over_0_5', decimalOdds: 1.55, bookmaker: 'Book A', capturedAtUtc: nowUtc, status: 'open' },
  { marketKey: 'away_team_over_0_5', decimalOdds: 1.68, bookmaker: 'Book B', capturedAtUtc: nowUtc, status: 'open' },
  { marketKey: 'match_over_2_5', decimalOdds: 1.62, bookmaker: 'Book A', capturedAtUtc: nowUtc, status: 'open' },
];

test('selects the strongest selection-adjusted estimate within the 1.50-1.70 odds band', () => {
  const result = selectOddsQualifiedMarket(estimates, quotes, { nowUtc, targetKickoffUtc });
  assert.equal(result.status, 'selected');
  if (result.status !== 'selected') return;
  assert.equal(result.selectedMarket, 'home_team_over_0_5');
  assert.equal(result.decimalOdds, 1.55);
  assert.equal(result.oddsUsedForProbability, false);
});

test('does not let odds price reorder markets when both quotes remain eligible', () => {
  const changedQuotes = quotes.map((quote) => quote.marketKey === 'home_team_over_0_5'
    ? { ...quote, decimalOdds: 1.69 }
    : quote.marketKey === 'away_team_over_0_5'
      ? { ...quote, decimalOdds: 1.51 }
      : quote);
  const result = selectOddsQualifiedMarket(estimates, changedQuotes, { nowUtc, targetKickoffUtc });
  assert.equal(result.status, 'selected');
  if (result.status !== 'selected') return;
  assert.equal(result.selectedMarket, 'home_team_over_0_5');
});

test('abstains when there is no fresh open quote in the requested odds band', () => {
  const result = selectOddsQualifiedMarket(estimates, [
    { marketKey: 'home_team_over_0_5', decimalOdds: 1.49, bookmaker: 'Book A', capturedAtUtc: nowUtc, status: 'open' },
    { marketKey: 'away_team_over_0_5', decimalOdds: 1.71, bookmaker: 'Book B', capturedAtUtc: nowUtc, status: 'open' },
  ], { nowUtc, targetKickoffUtc });
  assert.equal(result.status, 'abstain');
  if (result.status !== 'abstain') return;
  assert.equal(result.reason, 'no_fresh_open_odds_in_target_band');
});

test('rejects stale, future, suspended, or incomplete odds quotes', () => {
  const result = selectOddsQualifiedMarket(estimates, [
    { marketKey: 'home_team_over_0_5', decimalOdds: 1.55, bookmaker: 'Book A', capturedAtUtc: '2026-12-26T14:00:00.000Z', status: 'open' },
    { marketKey: 'away_team_over_0_5', decimalOdds: 1.60, bookmaker: 'Book B', capturedAtUtc: '2026-12-26T15:01:00.000Z', status: 'open' },
    { marketKey: 'match_over_2_5', decimalOdds: 1.60, bookmaker: 'Book C', capturedAtUtc: nowUtc, status: 'suspended' },
  ], { nowUtc, targetKickoffUtc });
  assert.equal(result.status, 'abstain');
});

test('requires a selection-adjusted confidence bound and sufficient evidence', () => {
  const weak = estimates.map((item) => ({ ...item, selectionAdjustedLowerBound95: 0.5, sampleSize: 20 }));
  const result = selectOddsQualifiedMarket(weak, quotes, { nowUtc, targetKickoffUtc });
  assert.equal(result.status, 'abstain');
  if (result.status !== 'abstain') return;
  assert.equal(result.reason, 'no_eligible_model_estimates');
});

test('applies a conservative value gate after the independent probability estimate', () => {
  const result = selectOddsQualifiedMarket(estimates, quotes, {
    nowUtc,
    targetKickoffUtc,
    minimumConservativeValueEdge: 0.5,
  });
  assert.equal(result.status, 'abstain');
  if (result.status !== 'abstain') return;
  assert.equal(result.reason, 'no_market_passed_conservative_value_gate');
});

test('rejects quotes captured at or after kickoff', () => {
  const result = selectOddsQualifiedMarket(estimates, [
    { marketKey: 'home_team_over_0_5', decimalOdds: 1.55, bookmaker: 'Book A', capturedAtUtc: targetKickoffUtc, status: 'open' },
  ], { nowUtc, targetKickoffUtc });
  assert.equal(result.status, 'abstain');
  if (result.status !== 'abstain') return;
  assert.equal(result.reason, 'no_fresh_open_odds_in_target_band');
});

test('abstains when the target kickoff is no longer in the future', () => {
  const result = selectOddsQualifiedMarket(estimates, quotes, {
    nowUtc: '2026-12-26T18:00:00.000Z',
    targetKickoffUtc,
  });
  assert.equal(result.status, 'abstain');
  if (result.status !== 'abstain') return;
  assert.equal(result.reason, 'kickoff_not_future');
});
