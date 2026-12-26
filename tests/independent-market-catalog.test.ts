import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENT_STAT_MARKET_CATALOG,
  INDEPENDENT_MARKET_CATALOG,
  LEGACY_MARKET_CATALOG,
  RESEARCH_MARKET_CATALOG,
  getMarketsByFamily,
  isMarketInputAvailable,
} from '../src/shared/independentMarketCatalog.ts';

test('catalogue contains all 41 legacy markets, 30 research candidates, and 24 separately gated event-stat markets', () => {
  assert.equal(LEGACY_MARKET_CATALOG.length, 41);
  assert.equal(RESEARCH_MARKET_CATALOG.length, 54);
  assert.equal(EVENT_STAT_MARKET_CATALOG.length, 24);
  assert.equal(INDEPENDENT_MARKET_CATALOG.length, 95);
});

test('market keys are unique and every complement points to a registered market', () => {
  const keys = new Set(INDEPENDENT_MARKET_CATALOG.map((market) => market.key));
  assert.equal(keys.size, INDEPENDENT_MARKET_CATALOG.length);
  for (const market of INDEPENDENT_MARKET_CATALOG) {
    if (market.complementOf) assert.ok(keys.has(market.complementOf), market.key);
  }
});

test('period and event-stat markets fail closed without their required verified inputs', () => {
  const unavailable = { fullTimeScore: true, verifiedPeriodScore: false, completeEventStatistics: false };
  assert.equal(getMarketsByFamily('full_time_score').every((market) => isMarketInputAvailable(market, unavailable)), true);
  assert.equal(getMarketsByFamily('period_score').some((market) => isMarketInputAvailable(market, unavailable)), false);
  assert.equal(getMarketsByFamily('event_statistics').some((market) => isMarketInputAvailable(market, unavailable)), false);
});

test('event-stat markets become eligible only when complete event statistics are available', () => {
  const available = { fullTimeScore: true, verifiedPeriodScore: true, completeEventStatistics: true };
  assert.equal(EVENT_STAT_MARKET_CATALOG.every((market) => isMarketInputAvailable(market, available)), true);
});
