import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendFirstHalfFeatureSnapshot,
  canonicalizeFirstHalfFeatureSnapshot,
  hashFirstHalfFeatureSnapshot,
  type FirstHalfFeatureSnapshotRow,
} from '../scripts/first-half-feature-snapshot-store.ts';

const predictionId = 'pred-snapshot-1';
const predictionAt = '2025-01-01T10:00:00Z';

function feature(overrides: Partial<FirstHalfFeatureSnapshotRow> = {}): FirstHalfFeatureSnapshotRow {
  return {
    predictionId,
    featureKey: 'home_ht_goals_last5',
    featureType: 'numeric',
    featureValueNumeric: 0.8,
    sourceProvider: 'provider-x',
    sourceRecordId: 'team-a-history-5',
    sourceObservedAtUtc: '2024-12-31T20:00:00Z',
    sourceAvailableAtUtc: '2024-12-31T20:05:00Z',
    featureWindowStartUtc: '2024-12-20T00:00:00Z',
    featureWindowEndUtc: '2024-12-31T20:00:00Z',
    ...overrides,
  };
}

async function withTempDirectory(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'first-half-features-'));
  try { await run(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}

test('snapshot hash is stable regardless of input row order', () => {
  const a = feature();
  const b = feature({ featureKey: 'away_ht_goals_last5', featureValueNumeric: 0.6, sourceRecordId: 'team-b-history-5' });
  assert.equal(
    hashFirstHalfFeatureSnapshot([a, b], predictionId, predictionAt),
    hashFirstHalfFeatureSnapshot([b, a], predictionId, predictionAt),
  );
  assert.notEqual(
    hashFirstHalfFeatureSnapshot([a, b], predictionId, predictionAt),
    hashFirstHalfFeatureSnapshot([a, b], predictionId, '2025-01-01T10:01:00Z'),
  );
});

test('snapshot rejects future data, invalid provenance, duplicate keys and conflicting typed values', () => {
  assert.throws(() => canonicalizeFirstHalfFeatureSnapshot(
    [feature({ sourceAvailableAtUtc: '2025-01-01T10:00:01Z' })], predictionId, predictionAt,
  ));
  assert.throws(() => canonicalizeFirstHalfFeatureSnapshot(
    [feature({ sourceProvider: '' })], predictionId, predictionAt,
  ));
  assert.throws(() => canonicalizeFirstHalfFeatureSnapshot(
    [feature({ sourceObservedAtUtc: '2024-12-31T20:10:00Z', sourceAvailableAtUtc: '2024-12-31T20:05:00Z' })],
    predictionId, predictionAt,
  ));
  assert.throws(() => canonicalizeFirstHalfFeatureSnapshot(
    [feature(), feature()], predictionId, predictionAt,
  ));
  assert.throws(() => canonicalizeFirstHalfFeatureSnapshot(
    [feature({ featureValueText: '0.8' })], predictionId, predictionAt,
  ));
});

test('snapshot rejects future or reversed feature windows', () => {
  assert.throws(() => canonicalizeFirstHalfFeatureSnapshot(
    [feature({ featureWindowEndUtc: '2025-01-01T10:01:00Z' })], predictionId, predictionAt,
  ));
  assert.throws(() => canonicalizeFirstHalfFeatureSnapshot(
    [feature({ featureWindowStartUtc: '2024-12-31T21:00:00Z', featureWindowEndUtc: '2024-12-31T20:00:00Z' })],
    predictionId, predictionAt,
  ));
});

test('snapshot writer checks prediction digest and supports exact idempotent retries', async () => {
  await withTempDirectory(async directory => {
    const path = join(directory, 'feature-snapshots.csv');
    const rows = [feature(), feature({
      featureKey: 'lineup_confirmed',
      featureType: 'boolean',
      featureValueNumeric: null,
      featureValueBoolean: true,
      sourceRecordId: 'lineup-report-9',
    })];
    const digest = hashFirstHalfFeatureSnapshot(rows, predictionId, predictionAt);
    assert.equal(await appendFirstHalfFeatureSnapshot(path, rows, predictionId, predictionAt, digest), 'appended');
    assert.equal(await appendFirstHalfFeatureSnapshot(path, rows, predictionId, predictionAt, digest), 'already_present');
    assert.match(await readFile(path, 'utf8'), /feature_value_boolean/);
    await assert.rejects(() => appendFirstHalfFeatureSnapshot(path, rows, predictionId, predictionAt, 'f'.repeat(64)));
  });
});

test('snapshot writer rejects conflicting second snapshot and stale lock', async () => {
  await withTempDirectory(async directory => {
    const path = join(directory, 'feature-snapshots.csv');
    const rows = [feature()];
    const digest = hashFirstHalfFeatureSnapshot(rows, predictionId, predictionAt);
    await appendFirstHalfFeatureSnapshot(path, rows, predictionId, predictionAt, digest);
    const changed = [feature({ featureValueNumeric: 0.9 })];
    await assert.rejects(() => appendFirstHalfFeatureSnapshot(
      path, changed, predictionId, predictionAt,
      hashFirstHalfFeatureSnapshot(changed, predictionId, predictionAt),
    ));
    const lock = join(directory, '.first-half-feature-snapshot.lock');
    await mkdir(lock);
    await assert.rejects(() => appendFirstHalfFeatureSnapshot(path, rows, predictionId, predictionAt, digest));
  });
});
