import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveCompletedMarketOutcomes,
  deriveMarketOutcome,
  type CompletedMarketMatch,
} from '../src/shared/independentMarketOutcomes.ts';
import {
  EVENT_STAT_MARKET_CATALOG,
  LEGACY_MARKET_CATALOG,
  RESEARCH_MARKET_CATALOG,
} from '../src/shared/independentMarketCatalog.ts';

const completeMatch: CompletedMarketMatch = {
  eventId: 'fixture-1',
  kickoffUtc: '2026-12-20T12:00:00.000Z',
  competitionId: 'league-a',
  homeTeamId: 'home-1',
  awayTeamId: 'away-1',
  status: 'final',
  homeGoals: 3,
  awayGoals: 1,
  halfTimeHomeGoals: 1,
  halfTimeAwayGoals: 0,
  cornersHome: 6,
  cornersAway: 4,
  yellowCardsHome: 2,
  yellowCardsAway: 2,
  eventStatsComplete: true,
  oddsUsed: false,
};

test('all legacy score and period markets have deterministic outcomes with complete inputs', () => {
  const outcomes = LEGACY_MARKET_CATALOG.map((market) => deriveMarketOutcome(market.key, completeMatch));
  assert.equal(outcomes.length, 41);
  assert.equal(outcomes.every((outcome) => typeof outcome === 'boolean'), true);
});

test('all 30 research-discovery candidates have deterministic outcomes with verified inputs', () => {
  const outcomes = RESEARCH_MARKET_CATALOG.filter((market) => market.family !== 'event_statistics')
    .map((market) => deriveMarketOutcome(market.key, completeMatch));
  assert.equal(outcomes.length, 30);
  assert.equal(outcomes.every((outcome) => typeof outcome === 'boolean'), true);
});

test('event-stat markets are derived only when the provider marks the complete stat set', () => {
  const available = EVENT_STAT_MARKET_CATALOG.map((market) => deriveMarketOutcome(market.key, completeMatch));
  assert.equal(available.length, 24);
  assert.equal(available.every((outcome) => typeof outcome === 'boolean'), true);

  const missingStats = { ...completeMatch, eventStatsComplete: false };
  assert.equal(EVENT_STAT_MARKET_CATALOG.every((market) => deriveMarketOutcome(market.key, missingStats) === null), true);
});

test('missing half-time data does not create false period outcomes', () => {
  const missingHalfTime = { ...completeMatch, halfTimeHomeGoals: null, halfTimeAwayGoals: null };
  assert.equal(deriveMarketOutcome('fh-o05', missingHalfTime), null);
  assert.equal(deriveMarketOutcome('home-both-halves-yes', missingHalfTime), null);
  assert.equal(typeof deriveMarketOutcome('home', missingHalfTime), 'boolean');
});

test('invalid or incomplete match records are excluded rather than converted to false', () => {
  assert.equal(deriveMarketOutcome('home', { ...completeMatch, status: 'in_progress' }), null);
  assert.equal(deriveMarketOutcome('home', { ...completeMatch, homeGoals: null }), null);
  assert.equal(deriveMarketOutcome('corners_over_9_5', { ...completeMatch, eventStatsComplete: true, cornersAway: null }), null);
  assert.equal(deriveMarketOutcome('home', { ...completeMatch, oddsUsed: true }), null);
});

test('batch outcome builder produces only available outcomes and rejects duplicate event IDs', () => {
  const output = deriveCompletedMarketOutcomes(
    [completeMatch, { ...completeMatch, homeGoals: 0 }],
    ['home', 'fh-o05', 'corners_over_9_5'],
  );
  assert.equal(output.length, 3);
  assert.equal(output.every((row) => row.eventId === 'fixture-1' && row.complete && row.oddsUsed === false), true);
});
