import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNonNegativeInteger, parseTwoHalfScores, reconcileHalfScores, validateIsoDate, validatePredictionTiming, validateFixtureIdentity, sameFixtureIdentity, validateFirstHalfPredictionRecord, hasDuplicateFirstHalfPrediction, validateFirstHalfEvaluationRecord, parseCsvRecords, fixtureIdentityKey } from '../src/shared/firstHalfArchive.ts';

test('rejects blank and malformed score values instead of coercing them to zero', () => {
  assert.equal(parseNonNegativeInteger(''), null);
  assert.equal(parseNonNegativeInteger(' '), null);
  assert.equal(parseNonNegativeInteger('1.5'), null);
  assert.equal(parseNonNegativeInteger('-1'), null);
  assert.equal(parseNonNegativeInteger('0'), 0);
});

test('accepts valid ISO calendar dates and rejects impossible dates', () => {
  assert.equal(validateIsoDate('2025-02-28'), '2025-02-28');
  assert.throws(() => validateIsoDate('2025-02-30'));
  assert.throws(() => validateIsoDate('2025-2-03'));
});

test('parses only two non-negative integer half scores', () => {
  assert.deepEqual(parseTwoHalfScores([{ value: '1' }, { value: 0 }]), [1, 0]);
  assert.equal(parseTwoHalfScores([{ value: '1.5' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: '-1' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: 'x' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: '' }, { value: 0 }]), null);
  assert.equal(parseTwoHalfScores([{ value: 1 }]), null);
  assert.equal(parseTwoHalfScores([{ value: 1 }, { value: 0 }, { value: 2 }]), null);
});

test('requires both teams halves to reconcile exactly with full-time score', () => {
  assert.equal(reconcileHalfScores([1, 2], [0, 1], 3, 1), true);
  assert.equal(reconcileHalfScores([1, 1], [0, 1], 3, 1), false);
  assert.equal(reconcileHalfScores(null, [0, 1], 3, 1), false);
  assert.equal(reconcileHalfScores([1, 2], [0, 1], -1, 1), false);
});


test('rejects predictions at or after kickoff and feature cutoffs after prediction time', () => {
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00Z', '2025-01-01T09:59:00Z', '2025-01-01T10:00:01Z'), true);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00Z', '2025-01-01T10:00:00Z', '2025-01-01T10:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:01Z', '2025-01-01T10:00:00Z', '2025-01-01T10:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00Z', '2025-01-01T10:00:01Z', '2025-01-01T10:01:00Z'), false);
  assert.equal(validatePredictionTiming('2025-02-30T10:00:00Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:00+01:00', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
});

test('requires complete and consistent fixture identity', () => {
  const fixture = {
    provider: 'provider-x',
    providerEventId: 'evt-123',
    leagueId: 'league-1',
    season: '2025',
    kickoffUtc: '2025-01-01T11:00:00Z',
    homeTeamId: 'team-a',
    awayTeamId: 'team-b',
  };
  assert.equal(validateFixtureIdentity(fixture), true);
  assert.equal(sameFixtureIdentity(fixture, { ...fixture }), true);
  assert.equal(sameFixtureIdentity(fixture, { ...fixture, kickoffUtc: '2025-01-01T11:00:00.000Z' }), true);
  assert.equal(sameFixtureIdentity(fixture, { ...fixture, awayTeamId: 'team-c' }), false);
  assert.equal(sameFixtureIdentity(fixture, { ...fixture, kickoffUtc: '2025-01-01T11:01:00Z' }), false);
  assert.equal(validateFixtureIdentity({ ...fixture, homeTeamId: 'team-b', awayTeamId: 'team-b' }), false);
  assert.equal(validateFixtureIdentity({ ...fixture, leagueId: '' }), false);
});

test('rejects out-of-range UTC clock components', () => {
  assert.equal(validatePredictionTiming('2025-01-01T24:00:00Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:60:00Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
  assert.equal(validatePredictionTiming('2025-01-01T10:00:60Z', '2025-01-01T09:00:00Z', '2025-01-01T11:00:00Z'), false);
});


test('validates frozen first-half prediction records and rejects duplicate engine versions', () => {
  const record = {
    predictionId: 'pred-duplicate-check',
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
  };
  assert.equal(validateFirstHalfPredictionRecord(record), true);
  assert.equal(hasDuplicateFirstHalfPrediction(record, [record]), true);
  assert.equal(validateFirstHalfPredictionRecord(record, [record]), false);
  assert.equal(validateFirstHalfPredictionRecord({ ...record, predictionCreatedAtUtc: record.kickoffUtc }), false);
  assert.equal(validateFirstHalfPredictionRecord({ ...record, featureSnapshotSha256: 'not-a-hash' }), false);
  assert.equal(validateFirstHalfPredictionRecord({ ...record, probabilityZeroZero: 0.4 }), false);
  assert.equal(validateFirstHalfPredictionRecord({ ...record, predictedClass: 'abstain' }), false);
  assert.equal(validateFirstHalfPredictionRecord({ ...record, predictedClass: 'abstain', abstained: true, abstentionReason: 'insufficient pre-match data' }), true);
  assert.equal(validateFirstHalfPredictionRecord({ ...record, engineVersion: '1.0.1' }, [record]), true);
});


test('accepts only a verified post-kickoff half-time label matching its frozen prediction', () => {
  const prediction = {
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
    featureSnapshotSha256: 'b'.repeat(64),
    lambdaHome1H: 0.62,
    lambdaAway1H: 0.48,
    probabilityGoalOrMore: 0.667,
    probabilityZeroZero: 0.333,
    predictedClass: 'goal_or_more' as const,
    abstained: false,
    predictionId: 'pred-001',
  };
  const evaluation = {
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
  };
  assert.equal(validateFirstHalfEvaluationRecord(evaluation, prediction), true);
  assert.equal(validateFirstHalfEvaluationRecord({ ...evaluation, awayTeamId: 'team-c' }, prediction), false);
  assert.equal(validateFirstHalfEvaluationRecord({ ...evaluation, predictionId: 'other' }, prediction), false);
  assert.equal(validateFirstHalfEvaluationRecord({ ...evaluation, htTotalGoals: 0 }, prediction), false);
  assert.equal(validateFirstHalfEvaluationRecord({ ...evaluation, htGoalLabel1Plus: 0 }, prediction), false);
  assert.equal(validateFirstHalfEvaluationRecord({ ...evaluation, labelValidationStatus: 'missing' }, prediction), false);
  assert.equal(validateFirstHalfEvaluationRecord({ ...evaluation, evaluatedAtUtc: prediction.kickoffUtc }, prediction), false);
});


test('parses quoted CSV fields, escaped quotes, and embedded newlines safely', () => {
  const csv = 'id,name,note\\r\\n1,"Home, FC","said ""go""\\nagain"\\r\\n';
  assert.deepEqual(parseCsvRecords(csv), [
    ['id', 'name', 'note'],
    ['1', 'Home, FC', 'said "go"\\nagain'],
  ]);
  assert.equal(parseCsvRecords('id,name\\n1,"unterminated'), null);
  assert.equal(parseCsvRecords('id,name\\n1,broken"quote\\n'), null);
});

test('deduplication key includes every fixture identity field', () => {
  const fixture = {
    provider: 'provider-x',
    providerEventId: 'evt-123',
    leagueId: 'league-1',
    season: '2025',
    kickoffUtc: '2025-01-01T11:00:00Z',
    homeTeamId: 'team-a',
    awayTeamId: 'team-b',
  };
  assert.equal(typeof fixtureIdentityKey(fixture), 'string');
  assert.notEqual(fixtureIdentityKey(fixture), fixtureIdentityKey({ ...fixture, leagueId: 'league-2' }));
  assert.notEqual(fixtureIdentityKey(fixture), fixtureIdentityKey({ ...fixture, kickoffUtc: '2025-01-01T12:00:00Z' }));
  assert.equal(fixtureIdentityKey(fixture), fixtureIdentityKey({ ...fixture, kickoffUtc: '2025-01-01T11:00:00.000Z' }));
  assert.equal(fixtureIdentityKey({ ...fixture, homeTeamId: 'team-b', awayTeamId: 'team-b' }), null);
});
