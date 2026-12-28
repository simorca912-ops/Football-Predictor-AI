/**
 * Research-only orchestration for a frozen first-half prediction.
 * Snapshot is persisted first; the prediction is never written if that fails.
 * If prediction persistence fails afterward, the orphan snapshot is harmless
 * and an exact retry is idempotent.
 */
import {
  appendFirstHalfFeatureSnapshot,
  hashFirstHalfFeatureSnapshot,
  type FirstHalfFeatureSnapshotRow,
} from './first-half-feature-snapshot-store.ts';
import { appendFirstHalfPrediction, type LedgerWriteResult } from './first-half-ledger-store.ts';
import type { FirstHalfPredictionRecord } from '../src/shared/firstHalfArchive.ts';

export async function appendFirstHalfPredictionWithSnapshot(
  snapshotPath: string,
  predictionPath: string,
  rows: FirstHalfFeatureSnapshotRow[],
  prediction: FirstHalfPredictionRecord,
): Promise<LedgerWriteResult> {
  const digest = hashFirstHalfFeatureSnapshot(
    rows,
    prediction.predictionId,
    prediction.predictionCreatedAtUtc,
  );
  await appendFirstHalfFeatureSnapshot(
    snapshotPath,
    rows,
    prediction.predictionId,
    prediction.predictionCreatedAtUtc,
    digest,
  );
  return appendFirstHalfPrediction(predictionPath, {
    ...prediction,
    featureSnapshotSha256: digest,
  });
}
