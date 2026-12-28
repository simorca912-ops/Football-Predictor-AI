import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendFirstHalfPredictionWithSnapshot } from '../scripts/first-half-prediction-with-snapshot.ts';
import type { FirstHalfFeatureSnapshotRow } from '../scripts/first-half-feature-snapshot-store.ts';
import type { FirstHalfPredictionRecord } from '../src/shared/firstHalfArchive.ts';

test('prediction is not written when snapshot validation fails', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'first-half-orchestration-'));
  try {
    const snapshotPath = join(directory, 'features.csv');
    const predictionPath = join(directory, 'predictions.csv');
    const feature: FirstHalfFeatureSnapshotRow = {
      predictionId: 'p-1',
      featureKey: 'home_rate',
      featureType: 'numeric',
      featureValueNumeric: 0.7,
      sourceProvider: 'provider',
      sourceRecordId: 'record-1',
      sourceObservedAtUtc: '2025-01-01T11:00:00Z',
      sourceAvailableAtUtc: '2025-01-01T10:00:00Z',
    };
    const prediction = {
      predictionId: 'p-1',
      provider: 'provider',
      providerEventId: 'event-1',
      leagueId: 'league',
      season: '2024-25',
      kickoffUtc: '2025-01-01T12:00:00Z',
      homeTeamId: 'home',
      awayTeamId: 'away',
      engineId: 'engine',
      engineVersion: 'v1',
      featureSetVersion: 'v1',
      predictionCreatedAtUtc: '2025-01-01T10:30:00Z',
      featureDataCutoffUtc: '2025-01-01T10:00:00Z',
      featureSnapshotSha256: '0'.repeat(64),
      lambdaHome1H: 0.5,
      lambdaAway1H: 0.5,
      probabilityGoalOrMore: 0.6,
      probabilityZeroZero: 0.4,
      predictedClass: 'goal_or_more',
      abstained: false,
    } as FirstHalfPredictionRecord;
    await assert.rejects(() =>
      appendFirstHalfPredictionWithSnapshot(snapshotPath, predictionPath, [feature], prediction),
    );
    await assert.rejects(() => access(snapshotPath));
    await assert.rejects(() => access(predictionPath));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('prediction persistence follows successful snapshot persistence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'first-half-orchestration-'));
  try {
    const snapshotPath = join(directory, 'features.csv');
    const predictionPath = join(directory, 'predictions.csv');
    const feature: FirstHalfFeatureSnapshotRow = {
      predictionId: 'p-2',
      featureKey: 'home_rate',
      featureType: 'numeric',
      featureValueNumeric: 0.7,
      sourceProvider: 'provider',
      sourceRecordId: 'record-2',
      sourceObservedAtUtc: '2025-01-01T09:50:00Z',
      sourceAvailableAtUtc: '2025-01-01T10:00:00Z',
    };
    const prediction: FirstHalfPredictionRecord = {
      predictionId: 'p-2',
      provider: 'provider',
      providerEventId: 'event-2',
      leagueId: 'league',
      season: '2024-25',
      kickoffUtc: '2025-01-01T12:00:00Z',
      homeTeamId: 'home',
      awayTeamId: 'away',
      engineId: '',
      engineVersion: 'v1',
      featureSetVersion: 'v1',
      predictionCreatedAtUtc: '2025-01-01T10:30:00Z',
      featureDataCutoffUtc: '2025-01-01T10:00:00Z',
      featureSnapshotSha256: '0'.repeat(64),
      lambdaHome1H: 0.5,
      lambdaAway1H: 0.5,
      probabilityGoalOrMore: 0.6,
      probabilityZeroZero: 0.4,
      predictedClass: 'goal_or_more',
      abstained: false,
    };
    await assert.rejects(() =>
      appendFirstHalfPredictionWithSnapshot(snapshotPath, predictionPath, [feature], prediction),
    );
    assert.match(await readFile(snapshotPath, 'utf8'), /home_rate/);
    await assert.rejects(() => access(predictionPath));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
