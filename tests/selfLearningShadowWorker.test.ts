import assert from 'node:assert/strict';
import test from 'node:test';
import {
  selfLearningShadowCaptureWindow,
  isSelfLearningShadowCaptureDue,
  parseSelfLearningShadowFixtures,
} from '../server/selfLearningShadowWorkerCore.ts';

const kickoff = Date.parse('2026-12-20T18:00:00.000Z');

test('shadow capture window opens five minutes before the six-hour cutoff', () => {
  const window = selfLearningShadowCaptureWindow(kickoff);
  assert.equal(window.closesAt, kickoff - 6 * 60 * 60 * 1000);
  assert.equal(window.opensAt, window.closesAt - 5 * 60 * 1000);
  assert.equal(isSelfLearningShadowCaptureDue(window.opensAt, kickoff), true);
  assert.equal(isSelfLearningShadowCaptureDue(window.closesAt, kickoff), true);
  assert.equal(isSelfLearningShadowCaptureDue(window.opensAt - 1, kickoff), false);
  assert.equal(isSelfLearningShadowCaptureDue(window.closesAt + 1, kickoff), false);
});

test('scoreboard parser keeps only valid upcoming fixtures and sorts by kickoff', () => {
  const now = Date.parse('2026-12-20T00:00:00.000Z');
  const fixtures = parseSelfLearningShadowFixtures([
    {
      id: 'later', date: '2026-12-21T15:00:00.000Z',
      competitions: [{ competitors: [
        { id: '10', homeAway: 'home', team: { displayName: 'Home B' } },
        { id: '20', homeAway: 'away', team: { displayName: 'Away B' } },
      ] }],
    },
    {
      id: 'earlier', date: '2026-12-20T12:00:00.000Z',
      competitions: [{ competitors: [
        { id: '11', homeAway: 'home', team: { id: '11', displayName: 'Home A' } },
        { id: '21', homeAway: 'away', team: { id: '21', displayName: 'Away A' } },
      ] }],
    },
    {
      id: 'postponed', date: '2026-12-20T13:00:00.000Z',
      competitions: [{ status: { type: { detail: 'Postponed' } }, competitors: [
        { id: '12', homeAway: 'home', team: { displayName: 'Home C' } },
        { id: '22', homeAway: 'away', team: { displayName: 'Away C' } },
      ] }],
    },
    {
      id: 'finished', date: '2026-12-19T13:00:00.000Z',
      competitions: [{ competitors: [
        { id: '13', homeAway: 'home', team: { displayName: 'Home D' } },
        { id: '23', homeAway: 'away', team: { displayName: 'Away D' } },
      ] }],
    },
  ], now);
  assert.deepEqual(fixtures.map((fixture) => fixture.id), ['earlier', 'later']);
  assert.equal(fixtures[0].homeTeamId, '11');
});
