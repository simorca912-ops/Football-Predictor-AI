import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prospectiveOutcomeKey,
  prospectivePredictionKey,
  validateProspectiveOutcome,
  validateProspectivePrediction,
  type SimouHybridProspectiveOutcome,
  type SimouHybridProspectivePrediction,
} from '../server/simouHybridProspectiveStore.ts';

const prediction: SimouHybridProspectivePrediction = {
  schemaVersion: 1,
  recordType: 'prediction',
  modelId: 'simou-hybrid-v3-frozen-2026-12-08',
  eventId: 'event-101',
  leagueSlug: 'eng.1',
  kickoff: '2026-12-10T18:00:00.000Z',
  capturedAt: '2026-12-10T12:00:00.000Z',
  homeTeamId: 'home-1',
  awayTeamId: 'away-1',
  featureSource: 'ESPN team schedules',
  informationCutoff: '2026-12-10T12:00:00.000Z',
  hoursBeforeKickoff: 6,
  priorFixtureIds: ['prior-1','prior-2'],
  baselinePoisson: { lambdaHome: 1.55, lambdaAway: 1.1 },
  hybrid: {
    modelId: 'simou-hybrid-v3-frozen-2026-12-08',
    lambdaHome: 1.62,
    lambdaAway: 1.04,
    markets: { home: 0.48, draw: 0.27, away: 0.25, over25: 0.52, btts: 0.49 },
    topCorrectScores: [
      {homeGoals:1,awayGoals:1,probability:12},
      {homeGoals:1,awayGoals:0,probability:10},
      {homeGoals:2,awayGoals:1,probability:9},
      {homeGoals:0,awayGoals:0,probability:8},
      {homeGoals:2,awayGoals:0,probability:7},
    ],
    probabilityMass: 1,
  },
  featureSnapshot: {
    home: {
      id: 'home-1', playedBeforeCutoff: 20, goalsFor: 32, goalsAgainst: 20, pointsPerMatch: 1.7,
      last5: [{gf:2,ga:1}], homeSplit:{played:10,goalsFor:18,goalsAgainst:9},
      awaySplit:{played:10,goalsFor:14,goalsAgainst:11},
      opponentStrength:{meanOpponentPointsPerMatch:1.4}, observedSeasonRank:4, seasonTableTeams:20, elo:1550,
    },
    away: {
      id: 'away-1', playedBeforeCutoff: 20, goalsFor: 25, goalsAgainst: 27, pointsPerMatch: 1.2,
      last5: [{gf:1,ga:2}], homeSplit:{played:10,goalsFor:15,goalsAgainst:10},
      awaySplit:{played:10,goalsFor:10,goalsAgainst:17},
      opponentStrength:{meanOpponentPointsPerMatch:1.3}, observedSeasonRank:12, seasonTableTeams:20, elo:1480,
    },
    league: {avgHomeGoals:1.5,avgAwayGoals:1.1},
  },
};

test('prospective prediction accepts the exact six-hour frozen feature cutoff', () => {
  assert.doesNotThrow(() => validateProspectivePrediction(prediction));
  assert.equal(prospectivePredictionKey(prediction.modelId, prediction.leagueSlug, prediction.eventId), 'prediction:simou-hybrid-v3-frozen-2026-12-08:eng.1:event-101');
});

test('prospective prediction accepts an early capture while retaining the exact six-hour information cutoff', () => {
  assert.doesNotThrow(() => validateProspectivePrediction({
    ...prediction,
    capturedAt: '2026-12-10T11:55:01.000Z',
    hoursBeforeKickoff: 6 + 299 / 3600,
  }));
});

test('prospective prediction rejects a capture that is not aligned to the six-hour cutoff', () => {
  assert.throws(() => validateProspectivePrediction({
    ...prediction,
    capturedAt: '2026-12-10T11:54:59.000Z',
    hoursBeforeKickoff: 6 + 301 / 3600,
  }), /align with the six-hour/);
});

test('prospective prediction rejects invalid 1X2 probability mass', () => {
  assert.throws(() => validateProspectivePrediction({
    ...prediction,
    hybrid: { ...prediction.hybrid, markets: { ...prediction.hybrid.markets, home: 0.6 } },
  }), /unnormalized probabilities/);
});

test('prospective prediction rejects a target fixture in its prior-history audit list', () => {
  assert.throws(() => validateProspectivePrediction({ ...prediction, priorFixtureIds: ['prior-1', prediction.eventId] }), /target event/);
});

test('prospective outcomes are separate immutable result records after full time', () => {
  const outcome: SimouHybridProspectiveOutcome = {
    schemaVersion: 1, recordType: 'outcome', modelId: prediction.modelId,
    eventId: prediction.eventId, leagueSlug: prediction.leagueSlug, kickoff: prediction.kickoff,
    confirmedAt: '2026-12-10T19:55:00.000Z', recordedAt: '2026-12-10T20:00:00.000Z',
    homeGoals: 2, awayGoals: 1, source: 'ESPN official event result',
  };
  assert.doesNotThrow(() => validateProspectiveOutcome(outcome));
  assert.equal(prospectiveOutcomeKey(outcome.modelId, outcome.leagueSlug, outcome.eventId), 'outcome:simou-hybrid-v3-frozen-2026-12-08:eng.1:event-101');
  assert.throws(() => validateProspectiveOutcome({ ...outcome, homeGoals: -1 }), /score is invalid/);
});
