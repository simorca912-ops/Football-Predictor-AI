import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MARKET_ENGINE_SELECTIONS,
  MARKET_ENGINE_KEYS,
  MARKET_ENGINE_REGISTRY,
  resolveProductionEngine,
} from '../src/shared/marketEngineRouting.ts';

test('all five market routes default to original Poisson', () => {
  for (const market of MARKET_ENGINE_KEYS) {
    assert.equal(DEFAULT_MARKET_ENGINE_SELECTIONS[market], 'original-poisson');
    assert.equal(resolveProductionEngine(market, DEFAULT_MARKET_ENGINE_SELECTIONS), 'original-poisson');
  }
});

test('research candidates are registered but cannot enter production routing', () => {
  const candidates = ['engine-c-nb-r6', 'scoreline-b', 'scoreline-c', 'fitted-nb', 'com-poisson'] as const;
  for (const id of candidates) {
    assert.equal(MARKET_ENGINE_REGISTRY[id].status, 'research-frozen');
    assert.equal(MARKET_ENGINE_REGISTRY[id].productionRoutable, false);
  }
});

test('a saved research preference safely resolves to original Poisson', () => {
  assert.equal(
    resolveProductionEngine('goals25', { goals25: 'engine-c-nb-r6' }),
    'original-poisson',
  );
  assert.equal(
    resolveProductionEngine('exactScoreTop5', { exactScoreTop5: 'com-poisson' }),
    'original-poisson',
  );
});

test('only the original reference is currently production-routable', () => {
  const routable = Object.values(MARKET_ENGINE_REGISTRY)
    .filter((engine) => engine.productionRoutable)
    .map((engine) => engine.id);
  assert.deepEqual(routable, ['original-poisson']);
});
