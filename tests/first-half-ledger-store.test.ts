import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendFirstHalfEvaluation, appendFirstHalfPrediction } from '../scripts/first-half-ledger-store.ts';

function prediction(overrides: Record<string, unknown> = {}) {
  return {
    predictionId: 'pred-001',
    provider: 'provider-x',
    providerEventId: 'evt-123',
    leagueId: 'league-1',
    season: '2025',
    kickoffUtc: '2025-01-01T11:00:00Z',
    homeTeamId: 'team-a',
    awayTeamId: 'team-b',
    engineId: 'poisson-original',
    engineVersion: '1.0.0',
    featureSetVersion: 'prematch-v1',
    predictionCreatedAtUtc: '2025-01-01T10:00:00Z',
    featureDataCutoffUtc: '2025-01-01T09:59:00Z',
    featureSnapshotSha256: 'a'.repeat(64),
    lambdaHome1H: 0.62,
    lambdaAway1H: 0.48,
    probabilityGoalOrMore: 0.667,
    probabilityZeroZero: 0.333,
    predictedClass: 'goal_or_more' as const,
    abstained: false,
    ...overrides,
  };
}

function evaluation(overrides: Record<string, unknown> = {}) {
  return {
    predictionId: 'pred-001',
    provider: 'provider-x',
    providerEventId: 'evt-123',
    leagueId: 'league-1',
    season: '2025',
    kickoffUtc: '2025-01-01T11:00:00Z',
    homeTeamId: 'team-a',
    awayTeamId: 'team-b',
    htHomeGoals: 1,
    htAwayGoals: 0,
    htTotalGoals: 1,
    htGoalLabel1Plus: 1 as const,
    labelSource: 'linescores',
    labelValidationStatus: 'verified' as const,
    evaluatedAtUtc: '2025-01-01T13:00:00Z',
    ...overrides,
  };
}

async function withTempDirectory(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'first-half-ledger-'));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('prediction writer is append-only, idempotent, and rejects duplicate engine fixture keys', async () => {
  await withTempDirectory(async directory => {
    const path = join(directory, 'predictions.csv');
    const first = prediction();
    assert.equal(await appendFirstHalfPrediction(path, first), 'appended');
    assert.equal(await appendFirstHalfPrediction(path, first), 'already_present');
    await assert.rejects(() => appendFirstHalfPrediction(path, prediction({ predictionId: 'pred-002' })));
    const contents = await readFile(path, 'utf8');
    assert.equal(contents.trim().split('\n').length, 2);
    assert.match(contents, /feature_set_version/);
    assert.match(contents, /prematch-v1/);
  });
});

test('evaluation writer requires a frozen prediction and preserves the prediction ledger', async () => {
  await withTempDirectory(async directory => {
    const predictions = join(directory, 'predictions.csv');
    const evaluations = join(directory, 'evaluations.csv');
    await assert.rejects(() => appendFirstHalfEvaluation(predictions, evaluations, evaluation()));
    await appendFirstHalfPrediction(predictions, prediction());
    const before = await readFile(predictions, 'utf8');
    assert.equal(await appendFirstHalfEvaluation(predictions, evaluations, evaluation()), 'appended');
    assert.equal(await appendFirstHalfEvaluation(predictions, evaluations, evaluation()), 'already_present');
    assert.equal(await readFile(predictions, 'utf8'), before);
    await assert.rejects(() => appendFirstHalfEvaluation(
      predictions, evaluations, evaluation({ htGoalLabel1Plus: 0 }),
    ));
  });
});

test('concurrent identical prediction writes cannot create duplicate rows', async () => {
  await withTempDirectory(async directory => {
    const path = join(directory, 'predictions.csv');
    const record = prediction();
    const results = await Promise.allSettled([
      appendFirstHalfPrediction(path, record),
      appendFirstHalfPrediction(path, record),
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length >= 1, true);
    const contents = await readFile(path, 'utf8');
    assert.equal(contents.trim().split('\n').length, 2);
    assert.equal(await appendFirstHalfPrediction(path, record), 'already_present');
  });
});


test('writer fails closed when a stale lock directory exists', async () => {
  await withTempDirectory(async directory => {
    const path = join(directory, 'predictions.csv');
    const lockPath = join(directory, '.first-half-ledger.lock');
    await mkdir(lockPath);
    await assert.rejects(() => appendFirstHalfPrediction(path, prediction()));
    await stat(lockPath);
    await assert.rejects(() => readFile(path, 'utf8'));
  });
});

test('writer rejects malformed values in an existing prediction ledger', async () => {
  await withTempDirectory(async directory => {
    const path = join(directory, 'predictions.csv');
    await appendFirstHalfPrediction(path, prediction());
    const original = await readFile(path, 'utf8');
    assert.match(original, /"0.62"/);
    await writeFile(path, original.replace('"0.62"', '"not-a-number"'), 'utf8');
    await assert.rejects(() => appendFirstHalfPrediction(
      path,
      prediction({ predictionId: 'pred-002', providerEventId: 'evt-456', engineId: 'engine-b' }),
    ));
  });
});

test('evaluation writer rejects a result attached to a different fixture identity', async () => {
  await withTempDirectory(async directory => {
    const predictions = join(directory, 'predictions.csv');
    const evaluations = join(directory, 'evaluations.csv');
    await appendFirstHalfPrediction(predictions, prediction());
    await assert.rejects(() => appendFirstHalfEvaluation(
      predictions,
      evaluations,
      evaluation({ homeTeamId: 'different-home-team' }),
    ));
    await assert.rejects(() => readFile(evaluations, 'utf8'));
  });
});
