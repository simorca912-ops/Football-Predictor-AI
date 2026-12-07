import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS,
  isEligibleCompletedPriorFixture,
  excludeTargetFixtureFromHistoricalContext,
  selectHistoricalContextFixtures,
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


test('production historical-context selector excludes the target regardless of its live or final score', () => {
  const prior = {
    id: 'prior-1',
    date: '2026-12-06T10:00:00.000Z',
    competitions: [{ status: { type: { completed: true, detail: 'FT' } }, competitors: [{ score: { value: '2' } }] }],
  };
  const makeTarget = (home: string, away: string, completed: boolean) => ({
    id: 'target-1',
    date: '2026-12-06T20:00:00.000Z',
    competitions: [{ status: { type: { completed, detail: completed ? 'FT' : '2nd Half' } }, competitors: [{ score: { value: home } }, { score: { value: away } }] }],
  });
  const lowScoreTarget = makeTarget('0', '0', true);
  const highScoreTarget = makeTarget('8', '7', true);
  const liveTarget = makeTarget('3', '1', false);

  const lowContext = selectHistoricalContextFixtures([prior, lowScoreTarget], 'target-1', targetKickoff);
  const highContext = selectHistoricalContextFixtures([prior, highScoreTarget], 'target-1', targetKickoff);
  const liveContext = selectHistoricalContextFixtures([prior, liveTarget], 'target-1', targetKickoff);

  assert.deepEqual(lowContext, [prior]);
  assert.deepEqual(highContext, lowContext);
  assert.deepEqual(liveContext, lowContext);
});

test('production historical-context selector admits only completed, safely prior fixtures', () => {
  const event = (id: string, date: string, completed: boolean, detail = 'FT') => ({
    id,
    date,
    competitions: [{ status: { type: { completed, detail } } }],
  });
  const eligible = event('eligible', '2026-12-06T10:00:00.000Z', true);
  const recent = event('recent', '2026-12-06T19:00:00.000Z', true);
  const future = event('future', '2026-12-06T21:00:00.000Z', true);
  const live = event('live', '2026-12-06T09:00:00.000Z', false, 'In Progress');
  const postponed = event('postponed', '2026-12-06T08:00:00.000Z', true, 'Postponed');

  assert.deepEqual(
    selectHistoricalContextFixtures([eligible, recent, future, live, postponed], 'target-1', targetKickoff),
    [eligible]
  );
});
