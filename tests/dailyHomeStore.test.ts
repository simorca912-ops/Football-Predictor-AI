import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DAILY_HOME_SNAPSHOT_VERSION,
  isCurrentDailyHomeSnapshot,
} from '../server/dailyHomeStore.ts';

const today = '2026-12-04';

function validReport() {
  return {
    date: today,
    selectedMatches: [{ preparedPrediction: { aiAnalysis: { provider: 'cloudflare' } } }],
  };
}

test('rejects legacy daily reports that predate the current AI fallback pipeline', () => {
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

test('rejects current-version snapshots with missing prepared predictions', () => {
  assert.equal(
    isCurrentDailyHomeSnapshot(
      {
        snapshotVersion: DAILY_HOME_SNAPSHOT_VERSION,
        report: { date: today, selectedMatches: [{ preparedPrediction: null }] },
      },
      today
    ),
    false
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
