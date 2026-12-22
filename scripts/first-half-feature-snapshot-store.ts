/**
 * Research-only, replayable pre-kickoff feature snapshot ledger.
 * Does not connect to app/production. A caller must persist the returned digest
 * in the immutable prediction ledger and pass that exact prediction timestamp.
 */
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rmdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseCsvRecords, validatePredictionTiming } from '../src/shared/firstHalfArchive.ts';

export interface FirstHalfFeatureSnapshotRow {
  predictionId: string;
  featureKey: string;
  featureType: 'numeric' | 'text' | 'boolean';
  featureValueNumeric?: number | null;
  featureValueText?: string | null;
  featureValueBoolean?: boolean | null;
  sourceProvider: string;
  sourceRecordId: string;
  sourceObservedAtUtc: string;
  sourceAvailableAtUtc: string;
  featureWindowStartUtc?: string | null;
  featureWindowEndUtc?: string | null;
}

const columns = [
  'prediction_id','feature_key','feature_type','feature_value_numeric',
  'feature_value_text','feature_value_boolean','source_provider','source_record_id',
  'source_observed_at_utc','source_available_at_utc','feature_window_start_utc',
  'feature_window_end_utc',
] as const;

function validUtcAtOrBefore(value: string, predictionAt: string): boolean {
  return validatePredictionTiming(predictionAt, value, '9999-12-31T23:59:59Z');
}

function hasExactlyOneTypedValue(row: FirstHalfFeatureSnapshotRow): boolean {
  const numeric = row.featureValueNumeric !== undefined && row.featureValueNumeric !== null;
  const text = row.featureValueText !== undefined && row.featureValueText !== null;
  const boolean = row.featureValueBoolean !== undefined && row.featureValueBoolean !== null;
  if (Number(numeric) + Number(text) + Number(boolean) !== 1) return false;
  if (row.featureType === 'numeric') return numeric && typeof row.featureValueNumeric === 'number' && Number.isFinite(row.featureValueNumeric);
  if (row.featureType === 'text') return text && typeof row.featureValueText === 'string' && row.featureValueText.trim().length > 0;
  if (row.featureType === 'boolean') return boolean && typeof row.featureValueBoolean === 'boolean';
  return false;
}

export function canonicalizeFirstHalfFeatureSnapshot(
  rows: FirstHalfFeatureSnapshotRow[],
  predictionId: string,
  predictionCreatedAtUtc: string,
): string {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('Feature snapshot must contain at least one feature.');
  const seen = new Set<string>();
  const normalized = rows.map(row => {
    if (!row || row.predictionId !== predictionId ||
        typeof row.featureKey !== 'string' || !row.featureKey.trim() ||
        seen.has(row.featureKey) || !hasExactlyOneTypedValue(row) ||
        typeof row.sourceProvider !== 'string' || !row.sourceProvider.trim() ||
        typeof row.sourceRecordId !== 'string' || !row.sourceRecordId.trim() ||
        !validUtcAtOrBefore(row.sourceObservedAtUtc, predictionCreatedAtUtc) ||
        !validUtcAtOrBefore(row.sourceAvailableAtUtc, predictionCreatedAtUtc) ||
        Date.parse(row.sourceAvailableAtUtc) < Date.parse(row.sourceObservedAtUtc)) {
      throw new Error('Feature snapshot contains a duplicate, untyped, unprovenanced or post-prediction feature.');
    }
    seen.add(row.featureKey);
    if (row.featureWindowStartUtc && !validUtcAtOrBefore(row.featureWindowStartUtc, predictionCreatedAtUtc)) {
      throw new Error('Feature window starts after prediction time or has an invalid timestamp.');
    }
    if (row.featureWindowEndUtc && !validUtcAtOrBefore(row.featureWindowEndUtc, predictionCreatedAtUtc)) {
      throw new Error('Feature window ends after prediction time or has an invalid timestamp.');
    }
    if (row.featureWindowStartUtc && row.featureWindowEndUtc &&
        Date.parse(row.featureWindowStartUtc) > Date.parse(row.featureWindowEndUtc)) {
      throw new Error('Feature window start must not be after its end.');
    }
    return {
      predictionId: row.predictionId,
      featureKey: row.featureKey,
      featureType: row.featureType,
      featureValueNumeric: row.featureValueNumeric ?? null,
      featureValueText: row.featureValueText ?? null,
      featureValueBoolean: row.featureValueBoolean ?? null,
      sourceProvider: row.sourceProvider,
      sourceRecordId: row.sourceRecordId,
      sourceObservedAtUtc: row.sourceObservedAtUtc,
      sourceAvailableAtUtc: row.sourceAvailableAtUtc,
      featureWindowStartUtc: row.featureWindowStartUtc ?? null,
      featureWindowEndUtc: row.featureWindowEndUtc ?? null,
    };
  }).sort((a, b) => a.featureKey.localeCompare(b.featureKey));
  return JSON.stringify({ predictionId, predictionCreatedAtUtc, features: normalized });
}

export function hashFirstHalfFeatureSnapshot(
  rows: FirstHalfFeatureSnapshotRow[],
  predictionId: string,
  predictionCreatedAtUtc: string,
): string {
  return createHash('sha256')
    .update(canonicalizeFirstHalfFeatureSnapshot(rows, predictionId, predictionCreatedAtUtc), 'utf8')
    .digest('hex');
}

function csv(value: unknown): string {
  return '"' + String(value ?? '').replaceAll('"', '""') + '"';
}

function toCsvRow(row: FirstHalfFeatureSnapshotRow): string {
  return [
    row.predictionId,row.featureKey,row.featureType,row.featureValueNumeric ?? '',
    row.featureValueText ?? '',row.featureValueBoolean ?? '',row.sourceProvider,
    row.sourceRecordId,row.sourceObservedAtUtc,row.sourceAvailableAtUtc,
    row.featureWindowStartUtc ?? '',row.featureWindowEndUtc ?? '',
  ].map(csv).join(',');
}

export async function appendFirstHalfFeatureSnapshot(
  snapshotPath: string,
  rows: FirstHalfFeatureSnapshotRow[],
  predictionId: string,
  predictionCreatedAtUtc: string,
  expectedSha256: string,
): Promise<'appended' | 'already_present'> {
  const digest = hashFirstHalfFeatureSnapshot(rows, predictionId, predictionCreatedAtUtc);
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256) || digest !== expectedSha256.toLowerCase()) {
    throw new Error('Feature snapshot SHA-256 does not match the frozen prediction record.');
  }
  const directory = dirname(resolve(snapshotPath));
  await mkdir(directory, { recursive: true });
  const lockPath = resolve(directory, '.first-half-feature-snapshot.lock');
  try { await mkdir(lockPath); } catch {
    throw new Error('Feature snapshot ledger is locked or has a stale lock; inspect before retrying.');
  }
  try {
    let existing: string;
    try { existing = await readFile(snapshotPath, 'utf8'); }
    catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') throw error;
      existing = '';
    }
    const parsed = existing ? parseCsvRecords(existing) : [];
    if (existing && (!parsed || parsed.length === 0 || parsed[0].join(',') !== columns.join(','))) {
      throw new Error('Feature snapshot ledger has a malformed or unexpected header.');
    }
    const storedRows = parsed?.slice(1) ?? [];
    if (storedRows.some(row => row.length !== columns.length)) {
      throw new Error('Feature snapshot ledger contains a malformed row.');
    }
    const storedForPrediction = storedRows.filter(row => row[0] === predictionId);
    const incomingLines = rows.map(toCsvRow);
    if (storedForPrediction.length) {
      const storedKeys = storedForPrediction.map(row => row[1]).sort();
      const incomingKeys = rows.map(row => row.featureKey).sort();
      const sameContent = storedKeys.length === incomingKeys.length &&
        storedKeys.every((key, index) => key === incomingKeys[index]) &&
        storedForPrediction.every(stored => {
          const incoming = rows.find(row => row.featureKey === stored[1]);
          return !!incoming && toCsvRow(incoming) === stored.map(csv).join(',');
        });
      if (sameContent) return 'already_present';
      throw new Error('A different feature snapshot already exists for this prediction ID.');
    }
    const handle = await open(snapshotPath, 'a');
    try {
      if (!existing) await handle.writeFile(columns.join(',') + '\n', 'utf8');
      for (const line of incomingLines) await handle.writeFile(line + '\n', 'utf8');
      await handle.sync();
    } finally { await handle.close(); }
    return 'appended';
  } finally {
    await rmdir(lockPath);
  }
}
