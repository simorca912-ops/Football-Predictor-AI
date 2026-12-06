import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateTeamHalfMarketProbabilities,
  splitLambdaByHalf,
} from '../src/shared/halfMarketCalculations.ts';

test('home and away teams receive independent first-half goal splits', () => {
  const home = splitLambdaByHalf(1.8, 0.9, 0.7);
  const away = splitLambdaByHalf(1.2, 0.2, 0.4);

  assert.ok(home);
  assert.ok(away);
  assert.equal(Number((home.first + home.second).toFixed(10)), 1.8);
  assert.equal(Number((away.first + away.second).toFixed(10)), 1.2);
  assert.notEqual(home.first / 1.8, away.first / 1.2);
  assert.equal(Number(home.first.toFixed(4)), 0.8);
  assert.equal(Number(away.first.toFixed(4)), 0.3);
});

test('first-half share is clamped to the supported 25%-75% range', () => {
  const low = splitLambdaByHalf(2, 0, 0);
  const high = splitLambdaByHalf(2, 4, 4);

  assert.ok(low);
  assert.ok(high);
  assert.equal(low.first, 0.5);
  assert.equal(high.first, 1.5);
});

test('invalid or missing split inputs are rejected instead of guessed', () => {
  assert.equal(splitLambdaByHalf(1.5, Number.NaN, 0.4), null);
  assert.equal(splitLambdaByHalf(1.5, -0.1, 0.4), null);
  assert.equal(splitLambdaByHalf(Number.POSITIVE_INFINITY, 0.4, 0.4), null);
});

test('each yes/no team market pair sums to exactly 100.0%', () => {
  const values = calculateTeamHalfMarketProbabilities(0.9, 0.4, 0.6, 0.8);

  assert.equal(values.length, 12);
  for (let i = 0; i < values.length; i += 2) {
    assert.equal(Number((values[i] + values[i + 1]).toFixed(1)), 100);
  }
});

test('scoring in both halves uses the product of the two team-specific scoring chances', () => {
  const values = calculateTeamHalfMarketProbabilities(0.8, 0.5, 0.6, 0.7);
  const expectedHome = Number((((1 - Math.exp(-0.8)) * (1 - Math.exp(-0.6))) * 100).toFixed(1));
  const expectedAway = Number((((1 - Math.exp(-0.5)) * (1 - Math.exp(-0.7))) * 100).toFixed(1));

  assert.equal(values[0], expectedHome);
  assert.equal(values[2], expectedAway);
});

test('second-half scoring yes/no probabilities use the correct team lambda', () => {
  const values = calculateTeamHalfMarketProbabilities(0.8, 0.5, 0.6, 0.7);

  assert.equal(values[8], Number(((1 - Math.exp(-0.6)) * 100).toFixed(1)));
  assert.equal(values[10], Number(((1 - Math.exp(-0.7)) * 100).toFixed(1)));
});

test('symmetric team inputs produce symmetric both-halves markets', () => {
  const values = calculateTeamHalfMarketProbabilities(0.7, 0.7, 0.4, 0.4);

  assert.equal(values[0], values[2]);
  assert.equal(values[1], values[3]);
  assert.equal(values[4], values[6]);
  assert.equal(values[5], values[7]);
});
