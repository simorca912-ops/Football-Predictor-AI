import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateAnalysisData, migrateDailyMatchCollection } from '../server/analysisDataMigrations.ts';

test('applies sequential migrations exactly once and preserves payload fields', () => {
  const result = migrateAnalysisData(
    { version: 0, value: { poisson: 61, note: 'saved' } },
    2,
    [
      { fromVersion: 0, toVersion: 1, migrate: (value) => ({ ...value, first: true }) },
      { fromVersion: 1, toVersion: 2, migrate: (value) => ({ ...value, second: true }) },
    ]
  );
  assert.deepEqual(result, {
    version: 2,
    value: { poisson: 61, note: 'saved', first: true, second: true },
  });
});

test('does not rerun migrations for data already at the target version', () => {
  const result = migrateAnalysisData(
    { version: 2, value: { unchanged: true } },
    2,
    []
  );
  assert.deepEqual(result, { version: 2, value: { unchanged: true } });
});

test('fails safely when a sequential migration is missing', () => {
  assert.throws(
    () => migrateAnalysisData({ version: 0, value: 1 }, 2, [
      { fromVersion: 1, toVersion: 2, migrate: (value) => value + 1 },
    ]),
    /Missing sequential analysis data migration/
  );
});

test('rejects downgrades and invalid versions', () => {
  assert.throws(() => migrateAnalysisData({ version: 2, value: 1 }, 1, []));
  assert.throws(() => migrateAnalysisData({ version: -1, value: 1 }, 1, []));
});

test('migrates each selected match while preserving report and match metadata', () => {
  const report = {
    date: '2026-12-06',
    selectedMatches: [
      { eventId: 'one', poisson: 55 },
      { eventId: 'two', poisson: 63, analysisDataVersion: 1 },
    ],
  };
  const result = migrateDailyMatchCollection(report, 1, [
    { fromVersion: 0, toVersion: 1, migrate: (value) => ({ ...value, migrated: true }) },
  ]);
  assert.equal(result.date, report.date);
  assert.deepEqual(result.selectedMatches, [
    { eventId: 'one', poisson: 55, migrated: true, analysisDataVersion: 1 },
    { eventId: 'two', poisson: 63, analysisDataVersion: 1 },
  ]);
});
