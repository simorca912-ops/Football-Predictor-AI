import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNonNegativeInteger, parseTwoHalfScores, reconcileHalfScores, validateIsoDate } from '../src/shared/firstHalfArchive.ts';

test('rejects blank and malformed score values instead of coercing them to zero', () => {
  assert.equal(parseNonNegativeInteger(''), null);
  assert.equal(parseNonNegativeInteger(' '), null);
  assert.equal(parseNonNegativeInteger('1.5'), null);
  assert.equal(parseNonNegativeInteger('-1'), null);
  assert.equal(parseNonNegativeInteger('0'), 0);
});

test('accepts valid ISO calendar dates and rejects impossible dates', () => {
  assert.equal(validateIsoDate('2025-02-28'), '2025-02-28');
  assert.throws(() => validateIsoDate('2025-02-30'));
  assert.throws(() => validateIsoDate('2025-2-03'));
});

test('parses only two non-negative integer half scores', () => {
  assert.deepEqual(parseTwoHalfScores([{ value: '1' }, { value: 0 }]), [1, 0]);
  assert.equal(parseTwoHalfScores([{ value: '1.5' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: '-1' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: 'x' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: '' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: 1 }]), null);
  assert.equal(parseTwoHalfScores([{ value: 1 }, { value: 0 }, { value: 2 }]), null);
});

test('requires both teams halves to reconcile exactly with full-time score', () => {
  assert.equal(reconcileHalfScores([1, 2], [0, 1], 3, 1), true);
  assert.equal(reconcileHalfScores([1, 1], [0, 1], 3, 1), false);
  assert.equal(reconcileHalfScores(null, [0, 1], 3, 1), false);
  assert.equal(reconcileHalfScores([1, 2], [0, 1], -1, 1), false);
});
