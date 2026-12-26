import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DAILY_HOME_SNAPSHOT_VERSION,
  isCurrentDailyHomeSnapshot,
} from '../server/dailyHomeStore.ts';

const today = '2026-12-05';
const tomorrow = '2026-12-06';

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
      { snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION, requestedDate: today, report: validReport() },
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
        requestedDate: today,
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
        requestedDate: today,
        report: { date: '2026-12-03', selectedMatches: [] },
      },
      today
    ),
    false
  );
});


test('accepts a nearest future fixture report anchored to the current request date', () => {
  assert.equal(
    isCurrentDailyHomeSnapshot(
      {
        snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
        requestedDate: today,
        report: { date: tomorrow, selectedMatches: [{ eventId: 'future-fixture' }] },
      },
      today
    ),
    true
  );
});

test('rejects nearest fixture reports beyond the 14-day search window', () => {
  assert.equal(
    isCurrentDailyHomeSnapshot(
      {
        snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
        requestedDate: today,
        report: { date: '2026-12-20', selectedMatches: [] },
      },
      today
    ),
    false
  );
});

test('rejects snapshots anchored to a different requested date', () => {
  assert.equal(
    isCurrentDailyHomeSnapshot(
      {
        snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
        requestedDate: tomorrow,
        report: { date: tomorrow, selectedMatches: [] },
      },
      today
    ),
    false
  );
});
