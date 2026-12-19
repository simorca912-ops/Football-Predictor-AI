import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNonNegativeInteger, parseTwoHalfScores, reconcileHalfScores, validateIsoDate, validatePredictionTiming, validateFixtureIdentity, sameFixtureIdentity } from '../src/shared/firstHalfArchive.ts';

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


test('rejects predictions at or after kickoff and feature cutoffs after prediction time', () => {
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00Z', '2025-01-01T09:59:00Z', '2025-01-01T10:00:01Z'), true);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00Z', '2025-01-01T10:00:00Z', '2025-01-01T10:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:01Z', '2025-01-01T10:00:00Z', '2025-01-01T10:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00Z', '2025-01-01T10:00:01Z', '2025-01-01T10:01:00Z'), false);
  assert.equal(validatePredictionTiming('2025-02-30T10:00:00Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00+01:00', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
});

test('requires complete and consistent fixture identity', () => {
  const fixture = {
    provider: 'provider-x',
    providerEventId: 'evt-123',
    leagueId: 'league-1',
    season: '2025',
    kickoffUtc: '2025-01-01T11:00:00Z',
    homeTeamId: 'team-a',
    awayTeamId: 'team-b',
  };
  assert.equal(validateFixtureIdentity(fixture), true);
  assert.equal(sameFixtureIdentity(fixture, { ...fixture }), true);
  assert.equal(sameFixtureIdentity(fixture, { ...fixture, awayTeamId: 'team-c' }), false);
  assert.equal(sameFixtureIdentity(fixture, { ...fixture, kickoffUtc: '2025-01-01T11:01:00Z' }), false);
  assert.equal(validateFixtureIdentity({ ...fixture, homeTeamId: 'team-b', awayTeamId: 'team-b' }), false);
  assert.equal(validateFixtureIdentity({ ...fixture, leagueId: '' }), false);
});

test('rejects out-of-range UTC clock components', () => {
  assert.equal(validatePredictionTiming('2025-01-01T24:00:00Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:60:00Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:60Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
});
