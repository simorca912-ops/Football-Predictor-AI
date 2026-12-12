import assert from 'node:assert/strict';
import test from 'node:test';
import { compareExactScoreCandidates } from '../server/exactScoreBenchmark.ts';

const prediction = {
  id: 'fixture-1',
  leagueSlug: 'league-a',
  eventId: 'event-1',
  kickoffAt: '2026-12-10T18:00:00.000Z',
  predictedAt: '2026-12-10T10:00:00.000Z',
  baselinePoisson: { lambdaHome: 1.4, lambdaAway: 0.9 },
  rawAdjustedPoisson: { lambdaHome: 1.5, lambdaAway: 0.8 },
  researchShadow: {
    kickoffAt: '2026-12-10T18:00:00.000Z',
    predictedAt: '2026-12-10T10:00:00.000Z',
    lambdaB: { home: 1.5, away: 0.8 },
    lambdaC: { home: 1.6, away: 0.7 },
  },
};

const result = {
  id: 'fixture-1',
  leagueSlug: 'league-a',
  eventId: 'event-1',
  kickoffAt: '2026-12-10T18:00:00.000Z',
  status: 'completed',
  homeScore: 2,
  awayScore: 1,
  completedAt: '2026-12-10T20:00:00.000Z',
};

test('paired comparator scores all four candidates on the same verified fixture', () => {
  const report = compareExactScoreCandidates([prediction], [result]);
  assert.equal(report.pairedFixtureCount, 1);
  assert.equal(report.excludedPredictionCount, 0);
  assert.equal(report.candidates.A.sampleCount, 1);
  assert.equal(report.candidates.B.sampleCount, 1);
  assert.equal(report.candidates.C.sampleCount, 1);
  assert.equal(report.candidates.D.sampleCount, 1);
  assert.equal(report.dIsIdenticalToC, true);
  assert.equal(report.candidates.C.brierMean, report.candidates.D.brierMean);
  assert.equal(report.candidates.C.logLossMean, report.candidates.D.logLossMean);
});

test('comparator rejects mismatched fixture identity and post-kickoff prediction timestamps', () => {
  const mismatched = { ...result, eventId: 'other-event' };
  const latePrediction = { ...prediction, id: 'fixture-2', eventId: 'event-2',
    predictedAt: '2026-12-10T18:01:00.000Z' };
  const lateResult = { ...result, id: 'fixture-2', eventId: 'event-2' };
  const report = compareExactScoreCandidates([prediction, latePrediction], [mismatched, lateResult]);
  assert.equal(report.pairedFixtureCount, 0);
  assert.equal(report.excludedPredictionCount, 2);
});

test('comparator rejects a late or kickoff-mismatched shadow snapshot for every candidate', () => {
  const lateShadow = {
    ...prediction,
    researchShadow: {
      ...prediction.researchShadow,
      predictedAt: '2026-12-10T18:01:00.000Z',
    },
  };
  const wrongKickoffShadow = {
    ...prediction,
    researchShadow: {
      ...prediction.researchShadow,
      kickoffAt: '2026-12-10T19:00:00.000Z',
    },
  };
  const report = compareExactScoreCandidates(
    [lateShadow, wrongKickoffShadow],
    [result, { ...result, id: 'fixture-1' }],
  );
  assert.equal(report.pairedFixtureCount, 0);
  assert.equal(report.excludedPredictionCount, 2);
});

test('comparator refuses to compare candidates when archived shadow lambdas are missing', () => {
  const withoutShadow = { ...prediction, id: 'fixture-3', eventId: 'event-3', researchShadow: undefined };
  const noShadowResult = { ...result, id: 'fixture-3', eventId: 'event-3' };
  const report = compareExactScoreCandidates([withoutShadow], [noShadowResult]);
  assert.equal(report.pairedFixtureCount, 0);
  assert.equal(report.excludedPredictionCount, 1);
  assert.equal(report.candidates.A.sampleCount, 0);
});

test('duplicate prediction snapshots cannot inflate the paired sample count', () => {
  const duplicate = { ...prediction, predictedAt: '2026-12-10T09:00:00.000Z' };
  const report = compareExactScoreCandidates([prediction, duplicate], [result]);
  assert.equal(report.pairedFixtureCount, 1);
  assert.equal(report.excludedPredictionCount, 1);
  assert.equal(report.candidates.A.sampleCount, 1);
});
