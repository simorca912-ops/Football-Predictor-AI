import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isInsideProspectiveCaptureWindow,
  prospectiveCaptureWindow,
} from '../server/simouHybridProspectiveCollector.ts';

test('prospective capture window is scheduled 45 seconds before the six-hour cutoff', () => {
  const kickoff = Date.parse('2026-12-10T18:00:00.000Z');
  const window = prospectiveCaptureWindow(kickoff);
  assert.equal(new Date(window.cutoffAtMs).toISOString(), '2026-12-10T12:00:00.000Z');
  assert.equal(new Date(window.triggerAtMs).toISOString(), '2026-12-10T11:59:15.000Z');
  assert.equal(isInsideProspectiveCaptureWindow(window.triggerAtMs - 1, kickoff), false);
  assert.equal(isInsideProspectiveCaptureWindow(window.triggerAtMs, kickoff), true);
  assert.equal(isInsideProspectiveCaptureWindow(window.cutoffAtMs, kickoff), true);
  assert.equal(isInsideProspectiveCaptureWindow(window.cutoffAtMs + 1, kickoff), false);
});
