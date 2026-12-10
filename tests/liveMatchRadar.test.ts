import assert from 'node:assert/strict';
import test from 'node:test';
import { parseClockMinute } from '../server/liveMatchRadar.ts';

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
