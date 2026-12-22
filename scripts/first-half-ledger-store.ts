/**
 * Research-only append-only ledger writer.
 * Both ledgers share one atomic directory lock. A stale lock is deliberately
 * not auto-cleared: after a crash, inspect the ledger and remove it manually.
 */
import { mkdir, open, readFile, rmdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseCsvRecords, validateFirstHalfEvaluationRecord, validateFirstHalfPredictionRecord } from '../src/shared/firstHalfArchive.ts';
import type { FirstHalfEvaluationRecord, FirstHalfPredictionRecord } from '../src/shared/firstHalfArchive.ts';

const predictionColumns = [
  'prediction_id','provider','provider_event_id','league_slug','season','kickoff_utc',
  'home_team_id','away_team_id','engine_id','engine_version','feature_set_version',
  'prediction_created_at_utc','feature_data_cutoff_utc','feature_snapshot_sha256',
  'lambda_home_1h','lambda_away_1h','probability_ht_goal_1plus','probability_ht_0_0',
  'predicted_class','abstained','abstention_reason',
] as const;

const evaluationColumns = [
  'prediction_id','provider','provider_event_id','league_slug','season','kickoff_utc',
  'home_team_id','away_team_id','ht_home_goals','ht_away_goals','ht_total_goals',
  'ht_goal_label_1plus','label_source','label_validation_status','evaluated_at_utc',
] as const;

export type LedgerWriteResult = 'appended' | 'already_present';

function encodeCsv(values: unknown[]): string {
  return values.map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',');
}

function rowObject(columns: readonly string[], row: string[]): Record<string, string> {
  return Object.fromEntries(columns.map((column, index) => [column, row[index]]));
}

async function readLedger(path: string, columns: readonly string[]) {
  try {
    const raw = await readFile(path, 'utf8');
    const rows = parseCsvRecords(raw);
    if (!rows || !rows.length || rows[0].join(',') !== columns.join(',')) {
      throw new Error('Malformed ledger or unexpected header: ' + path);
    }
    for (const row of rows.slice(1)) {
      if (row.length !== columns.length) throw new Error('Malformed ledger row width: ' + path);
    }
    return { exists: true, rows: rows.slice(1).map(row => rowObject(columns, row)) };
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return { exists: false, rows: [] as Record<string, string>[] };
    throw error;
  }
}

async function withLedgerLock<T>(directory: string, operation: () => Promise<T>): Promise<T> {
  await mkdir(directory, { recursive: true });
  const lockPath = resolve(directory, '.first-half-ledger.lock');
  try {
    await mkdir(lockPath);
  } catch {
    throw new Error('First-half ledger is locked or a previous writer left a stale lock. Inspect before retrying.');
  }
  try {
    return await operation();
  } finally {
    await rmdir(lockPath);
  }
}

async function appendLine(path: string, header: string, line: string, existed: boolean): Promise<void> {
  const handle = await open(path, 'a');
  try {
    if (!existed) await handle.writeFile(header + '\n', 'utf8');
    await handle.writeFile(line + '\n', 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function numericField(value: string): number {
  if (!/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return Number.NaN;
  return Number(value);
}

function integerField(value: string): number {
  if (!/^\d+$/.test(value)) return Number.NaN;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

function booleanField(value: string): boolean {
  return value === 'true' ? true : value === 'false' ? false : (null as unknown as boolean);
}

function predictionFromRow(row: Record<string, string>): FirstHalfPredictionRecord {
  return {
    predictionId: row.prediction_id,
    provider: row.provider,
    providerEventId: row.provider_event_id,
    leagueId: row.league_slug,
    season: row.season,
    kickoffUtc: row.kickoff_utc,
    homeTeamId: row.home_team_id,
    awayTeamId: row.away_team_id,
    engineId: row.engine_id,
    engineVersion: row.engine_version,
    featureSetVersion: row.feature_set_version,
    predictionCreatedAtUtc: row.prediction_created_at_utc,
    featureDataCutoffUtc: row.feature_data_cutoff_utc,
    featureSnapshotSha256: row.feature_snapshot_sha256,
    lambdaHome1H: numericField(row.lambda_home_1h),
    lambdaAway1H: numericField(row.lambda_away_1h),
    probabilityGoalOrMore: numericField(row.probability_ht_goal_1plus),
    probabilityZeroZero: numericField(row.probability_ht_0_0),
    predictedClass: row.predicted_class as FirstHalfPredictionRecord['predictedClass'],
    abstained: booleanField(row.abstained),
    abstentionReason: row.abstention_reason || undefined,
  };
}

function validatedPredictions(rows: Record<string, string>[]): FirstHalfPredictionRecord[] {
  const predictions: FirstHalfPredictionRecord[] = [];
  const ids = new Set<string>();
  for (const row of rows) {
    const prediction = predictionFromRow(row);
    if (ids.has(prediction.predictionId) || !validateFirstHalfPredictionRecord(prediction, predictions)) {
      throw new Error('Existing prediction ledger contains a duplicate or invalid record.');
    }
    ids.add(prediction.predictionId);
    predictions.push(prediction);
  }
  return predictions;
}

function evaluationFromRow(row: Record<string, string>): FirstHalfEvaluationRecord {
  return {
    predictionId: row.prediction_id,
    provider: row.provider,
    providerEventId: row.provider_event_id,
    leagueId: row.league_slug,
    season: row.season,
    kickoffUtc: row.kickoff_utc,
    homeTeamId: row.home_team_id,
    awayTeamId: row.away_team_id,
    htHomeGoals: integerField(row.ht_home_goals),
    htAwayGoals: integerField(row.ht_away_goals),
    htTotalGoals: integerField(row.ht_total_goals),
    htGoalLabel1Plus: integerField(row.ht_goal_label_1plus) as 0 | 1,
    labelSource: row.label_source,
    labelValidationStatus: row.label_validation_status as FirstHalfEvaluationRecord['labelValidationStatus'],
    evaluatedAtUtc: row.evaluated_at_utc,
  };
}

function predictionValues(record: FirstHalfPredictionRecord): unknown[] {
  return [
    record.predictionId,record.provider,record.providerEventId,record.leagueId,record.season,
    record.kickoffUtc,record.homeTeamId,record.awayTeamId,record.engineId,record.engineVersion,
    record.featureSetVersion,record.predictionCreatedAtUtc,record.featureDataCutoffUtc,
    record.featureSnapshotSha256,record.lambdaHome1H,record.lambdaAway1H,
    record.probabilityGoalOrMore,record.probabilityZeroZero,record.predictedClass,
    record.abstained,record.abstentionReason ?? '',
  ];
}

function evaluationValues(record: FirstHalfEvaluationRecord): unknown[] {
  return [
    record.predictionId,record.provider,record.providerEventId,record.leagueId,record.season,
    record.kickoffUtc,record.homeTeamId,record.awayTeamId,record.htHomeGoals,record.htAwayGoals,
    record.htTotalGoals,record.htGoalLabel1Plus,record.labelSource,record.labelValidationStatus,
    record.evaluatedAtUtc,
  ];
}

export async function appendFirstHalfPrediction(
  predictionPath: string,
  record: FirstHalfPredictionRecord,
): Promise<LedgerWriteResult> {
  const directory = dirname(resolve(predictionPath));
  return withLedgerLock(directory, async () => {
    const ledger = await readLedger(predictionPath, predictionColumns);
    const existing = validatedPredictions(ledger.rows);
    const row = encodeCsv(predictionValues(record));
    const priorId = ledger.rows.find(item => item.prediction_id === record.predictionId);
    if (priorId) {
      if (encodeCsv(predictionColumns.map(column => priorId[column])) === row) return 'already_present';
      throw new Error('Prediction ID already exists with different content.');
    }
    if (!validateFirstHalfPredictionRecord(record, existing)) {
      throw new Error('Prediction rejected by validation or duplicate fixture/engine/version key.');
    }
    await appendLine(predictionPath, predictionColumns.join(','), row, ledger.exists);
    return 'appended';
  });
}

export async function appendFirstHalfEvaluation(
  predictionPath: string,
  evaluationPath: string,
  record: FirstHalfEvaluationRecord,
): Promise<LedgerWriteResult> {
  const predictionDirectory = dirname(resolve(predictionPath));
  const evaluationDirectory = dirname(resolve(evaluationPath));
  if (predictionDirectory !== evaluationDirectory) {
    throw new Error('Prediction and evaluation ledgers must share a directory and lock.');
  }
  return withLedgerLock(predictionDirectory, async () => {
    const predictions = await readLedger(predictionPath, predictionColumns);
    const validPredictions = validatedPredictions(predictions.rows);
    const matches = validPredictions.filter(row => row.predictionId === record.predictionId);
    if (matches.length !== 1) throw new Error('Evaluation requires exactly one frozen prediction with this ID.');
    const prediction = matches[0];
    const evaluations = await readLedger(evaluationPath, evaluationColumns);
    const seenEvaluationIds = new Set<string>();
    for (const storedRow of evaluations.rows) {
      const stored = evaluationFromRow(storedRow);
      const storedPredictions = validPredictions.filter(row => row.predictionId === stored.predictionId);
      if (seenEvaluationIds.has(stored.predictionId) || storedPredictions.length !== 1 ||
          !validateFirstHalfEvaluationRecord(stored, storedPredictions[0])) {
        throw new Error('Existing evaluation ledger contains a duplicate or invalid record.');
      }
      seenEvaluationIds.add(stored.predictionId);
    }
    const row = encodeCsv(evaluationValues(record));
    const prior = evaluations.rows.find(item => item.prediction_id === record.predictionId);
    if (prior) {
      if (encodeCsv(evaluationColumns.map(column => prior[column])) === row) return 'already_present';
      throw new Error('Evaluation already exists for this prediction ID with different content.');
    }
    if (!validateFirstHalfEvaluationRecord(record, prediction)) {
      throw new Error('Evaluation rejected: only verified, identity-matched post-kickoff labels are accepted.');
    }
    await appendLine(evaluationPath, evaluationColumns.join(','), row, evaluations.exists);
    return 'appended';
  });
}
