import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS,
  isEligibleCompletedPriorFixture,
  excludeTargetFixtureFromHistoricalContext,
} from '../src/shared/backtestAsOf.ts';

const targetKickoff = Date.parse('2026-12-06T20:00:00.000Z');

test('accepts a completed prior fixture only when it clears the conservative six-hour buffer', () => {
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS - 1, targetKickoff, true), true);
});

test('excludes fixtures inside the six-hour pre-kickoff buffer and at its boundary', () => {
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS, targetKickoff, true), false);
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - 2 * 60 * 60 * 1000, targetKickoff, true), false);
});

test('excludes incomplete, invalid-date, and explicitly delayed or abandoned fixtures', () => {
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - 8 * 60 * 60 * 1000, targetKickoff, false), false);
  assert.equal(isEligibleCompletedPriorFixture(Number.NaN, targetKickoff, true), false);
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - 8 * 60 * 60 * 1000, targetKickoff, true, 'Postponed'), false);
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - 8 * 60 * 60 * 1000, targetKickoff, true, 'Suspended'), false);
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - 8 * 60 * 60 * 1000, targetKickoff, true, 'Abandoned'), false);
});

test('never treats a fixture that starts at or after the target kickoff as prior data', () => {
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff, targetKickoff, true), false);
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff + 1, targetKickoff, true), false);
});

test('never uses an in-progress target fixture as historical input, regardless of its live score', () => {
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff - 2 * 60 * 60 * 1000, targetKickoff, false), false);
  assert.equal(isEligibleCompletedPriorFixture(targetKickoff, targetKickoff, false), false);
});

test('excludes the target fixture from historical league context even when completed', () => {
  const prior = { id: 'prior-1', homeScore: 2, awayScore: 0, completed: true };
  const targetWithOneFinalScore = { id: 'target-1', homeScore: 1, awayScore: 0, completed: true };
  const targetWithDifferentFinalScore = { id: 'target-1', homeScore: 8, awayScore: 7, completed: true };

  const contextA = excludeTargetFixtureFromHistoricalContext([prior, targetWithOneFinalScore], 'target-1');
  const contextB = excludeTargetFixtureFromHistoricalContext([prior, targetWithDifferentFinalScore], 'target-1');

  assert.deepEqual(contextA, [prior]);
  assert.deepEqual(contextB, [prior]);
  assert.deepEqual(contextA, contextB);
});

test('keeps other completed prior fixtures while excluding only the requested target id', () => {
  const events = [
    { id: 11, completed: true },
    { id: 12, completed: true },
    { id: 13, completed: false },
  ];
  assert.deepEqual(
    excludeTargetFixtureFromHistoricalContext(events, '12').map((event) => event.id),
    [11, 13]
  );
});
