import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isInsideProspectiveCaptureWindow,
  isProspectiveCaptureValidAtSave,
  parseProspectiveScoreboardFixtures,
  prospectiveCaptureWindow,
} from '../server/simouHybridProspectiveCollector.ts';

test('prospective capture window is opens five minutes before the six-hour cutoff', () => {
  const kickoff = Date.parse('2026-12-10T18:00:00.000Z');
  const window = prospectiveCaptureWindow(kickoff);
  assert.equal(new Date(window.cutoffAtMs).toISOString(), '2026-12-10T12:00:00.000Z');
  assert.equal(new Date(window.triggerAtMs).toISOString(), '2026-12-10T11:55:00.000Z');
  assert.equal(isInsideProspectiveCaptureWindow(window.triggerAtMs - 1, kickoff), false);
  assert.equal(isInsideProspectiveCaptureWindow(window.triggerAtMs, kickoff), true);
  assert.equal(isInsideProspectiveCaptureWindow(window.cutoffAtMs, kickoff), true);
  assert.equal(isInsideProspectiveCaptureWindow(window.cutoffAtMs + 1, kickoff), false);
});

test('prospective capture is rejected if hybrid inference finishes after the six-hour cutoff', () => {
  const kickoff = Date.parse('2026-12-10T18:00:00.000Z');
  const { cutoffAtMs } = prospectiveCaptureWindow(kickoff);
  assert.equal(isProspectiveCaptureValidAtSave(cutoffAtMs - 1, kickoff, cutoffAtMs - 60_000), true);
  assert.equal(isProspectiveCaptureValidAtSave(cutoffAtMs, kickoff, cutoffAtMs), true);
  assert.equal(isProspectiveCaptureValidAtSave(cutoffAtMs + 1, kickoff, cutoffAtMs - 60_000), false);
  assert.equal(isProspectiveCaptureValidAtSave(cutoffAtMs - 1, kickoff, cutoffAtMs + 1), false);
  assert.equal(isProspectiveCaptureValidAtSave(cutoffAtMs - 1, kickoff, cutoffAtMs - 5 * 60_000 - 1), false);
});

test('prospective scoreboard parser keeps more than the homepage 12-match limit', () => {
  const now = Date.parse('2026-12-08T00:00:00.000Z');
  const events = Array.from({ length: 20 }, (_, index) => ({
    id: String(1000 + index),
    date: new Date(now + (index + 1) * 60 * 60 * 1000).toISOString(),
    competitions: [{
      status: { type: { completed: false, detail: 'Scheduled' } },
      competitors: [
        { id: String(200 + index * 2), homeAway: 'home' as const, team: { displayName: 'Home ' + index, logos: [{href:'https://img.example/home.png'}] } },
        { id: String(201 + index * 2), homeAway: 'away' as const, team: { displayName: 'Away ' + index } },
      ],
    }],
  }));
  const parsed = parseProspectiveScoreboardFixtures(events, now);
  assert.equal(parsed.length, 20);
  assert.equal(parsed[0].id, '1000');
  assert.equal(parsed[19].id, '1019');
});

test('prospective scoreboard parser rejects completed, postponed, and malformed events', () => {
  const now = Date.parse('2026-12-08T00:00:00.000Z');
  const base = {
    id: 'event-1',
    date: '2026-12-09T12:00:00.000Z',
    competitions: [{
      status: { type: { completed: false, detail: 'Scheduled' } },
      competitors: [
        {id:'1',homeAway:'home' as const,team:{displayName:'Home'}},
        {id:'2',homeAway:'away' as const,team:{displayName:'Away'}},
      ],
    }],
  };
  const parsed = parseProspectiveScoreboardFixtures([
    base,
    {...base,id:'done',competitions:[{...base.competitions[0],status:{type:{completed:true,detail:'Full Time'}}}]},
    {...base,id:'postponed',competitions:[{...base.competitions[0],status:{type:{completed:false,detail:'Postponed'}}}]},
    {...base,id:'missing-team',competitions:[{...base.competitions[0],competitors:[{id:'1',homeAway:'home' as const,team:{displayName:'Home'}}]}]},
  ], now);
  assert.deepEqual(parsed.map(fixture => fixture.id), ['event-1']);
});
