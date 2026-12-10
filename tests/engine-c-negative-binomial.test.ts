import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNegativeBinomialTopScores, negativeBinomialMarginal, ENGINE_C_DISPERSION_R } from '../src/research/engineC/negativeBinomial.ts';

test('Engine C dispersion is fixed at r=6', () => {
  assert.equal(ENGINE_C_DISPERSION_R, 6);
});

test('Negative Binomial marginal is normalized and preserves lambda as its mean', () => {
  for (const lambda of [0, 0.25, 1.35, 2.8, 4.2]) {
    const probabilities = negativeBinomialMarginal(lambda);
    const sum = probabilities.reduce((total, value) => total + value, 0);
    const mean = probabilities.reduce((total, value, goals) => total + value * goals, 0);
    assert.ok(Math.abs(sum - 1) < 1e-10);
    assert.ok(Math.abs(mean - lambda) < 1e-8);
    assert.ok(probabilities.every(value => Number.isFinite(value) && value >= 0));
  }
});

test('Engine C returns five deterministic scorelines from the supplied lambdas', () => {
  const first = buildNegativeBinomialTopScores(1.42, 0.93);
  const second = buildNegativeBinomialTopScores(1.42, 0.93);
  assert.equal(first.length, 5);
  assert.deepEqual(first, second);
  assert.ok(first.every(item => item.probability > 0));
});
