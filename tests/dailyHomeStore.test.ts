import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DAILY_HOME_SNAPSHOT_VERSION,
  isCurrentDailyHomeSnapshot,
} from '../server/dailyHomeStore.ts';

const today = '2026-12-05';

function validReport() {
  return {
    date: today,
    selectedMatches: [{ eventId: 'fixture-1' }],
  };
}

test('rejects legacy daily reports without a snapshot version', () => {
  assert.equal(isCurrentDailyHomeSnapshot(validReport(), today), false);
});

test('accepts only snapshots tagged with the current pipeline version', () => {
  assert.equal(
    isCurrentDailyHomeSnapshot(
      { snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION, report: validReport() },
      today
    ),
    true
  );
});

test('accepts current shortlist snapshots without precomputed full predictions', () => {
  assert.equal(
    isCurrentDailyHomeSnapshot(
      {
        snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
        report: { date: today, selectedMatches: [{ eventId: 'fixture-2' }] },
      },
      today
    ),
    true
  );
});

test('rejects snapshots generated for a different Morocco date', () => {
  assert.equal(
    isCurrentDailyHomeSnapshot(
      {
        snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
        report: { date: '2026-12-03', selectedMatches: [] },
      },
      today
    ),
    false
  );
});
