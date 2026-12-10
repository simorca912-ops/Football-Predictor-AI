import assert from 'node:assert/strict';
import test from 'node:test';
import { liveMarketProbabilities, parseClockMinute } from '../server/liveMatchRadar.ts';

test('parses ESPN clock values with a half label after the time', () => {
  assert.equal(parseClockMinute('45:00 - 2nd Half'), 45);
  assert.equal(parseClockMinute('12:34 - 1st Half'), 12);
});

test('parses ESPN clock values with a half label before the time', () => {
  assert.equal(parseClockMinute('2nd Half - 45:00'), 45);
  assert.equal(parseClockMinute('1st Half - 12:34'), 12);
});

test('parses minute and stoppage-time formats', () => {
  assert.equal(parseClockMinute("45+2'"), 47);
  assert.equal(parseClockMinute('90 min'), 90);
  assert.equal(parseClockMinute('45:00'), 45);
});

test('rejects missing or malformed clocks instead of guessing', () => {
  assert.equal(parseClockMinute(null), null);
  assert.equal(parseClockMinute(undefined), null);
  assert.equal(parseClockMinute('Half-time'), null);
  assert.equal(parseClockMinute('12:99 - 1st Half'), null);
});

test('live 1X2 probabilities preserve the full Poisson probability mass', () => {
  const markets = liveMarketProbabilities(0, 0, 6, 6, 0);
  const total = markets.homeWin! + markets.draw! + markets.awayWin!;

  assert.ok(Math.abs(total - 100) < 0.01, `expected 1X2 total near 100%, got ${total}%`);
});

test('live 1X2 probabilities remain normalized for asymmetric high scoring rates', () => {
  const markets = liveMarketProbabilities(1, 0, 5.8, 3.7, 8);
  const total = markets.homeWin! + markets.draw! + markets.awayWin!;

  assert.ok(Math.abs(total - 100) < 0.01, `expected 1X2 total near 100%, got ${total}%`);
});
