import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  buildHybridV3FeatureVectors,
  predictSimouHybridV3,
  SIMOU_HYBRID_V3_FEATURE_NAMES,
  type FrozenHybridV3Model,
  type HybridFeatureSnapshot,
} from '../src/shared/simouHybridV3.ts';

const here = dirname(fileURLToPath(import.meta.url));
const model = JSON.parse(readFileSync(resolve(here, '../artifacts/simou-hybrid-v3-frozen-model.json'), 'utf8')) as FrozenHybridV3Model;

const snapshot: HybridFeatureSnapshot = {
  league: { avgHomeGoals: 1.5, avgAwayGoals: 1.1 },
  home: {
    id: 'home-1',
    playedBeforeCutoff: 24, goalsFor: 39, goalsAgainst: 21, pointsPerMatch: 1.8,
    last5: [{gf:2,ga:0},{gf:1,ga:1},{gf:3,ga:1},{gf:0,ga:1},{gf:2,ga:2}],
    homeSplit: {played:12,goalsFor:23,goalsAgainst:9},
    awaySplit: {played:12,goalsFor:16,goalsAgainst:12},
    opponentStrength: {meanOpponentPointsPerMatch:1.42},
    observedSeasonRank:4, seasonTableTeams:18, elo:1570,
  },
  away: {
    id: 'away-1',
    playedBeforeCutoff: 24, goalsFor: 28, goalsAgainst: 31, pointsPerMatch: 1.25,
    last5: [{gf:0,ga:2},{gf:2,ga:1},{gf:1,ga:1},{gf:1,ga:3},{gf:2,ga:0}],
    homeSplit: {played:12,goalsFor:17,goalsAgainst:13},
    awaySplit: {played:12,goalsFor:11,goalsAgainst:18},
    opponentStrength: {meanOpponentPointsPerMatch:1.31},
    observedSeasonRank:11, seasonTableTeams:18, elo:1490,
  },
};

test('Hybrid V3 feature order and dimensions match the frozen training schema', () => {
  const vectors = buildHybridV3FeatureVectors(snapshot);
  assert.deepEqual(SIMOU_HYBRID_V3_FEATURE_NAMES.home.length, 10);
  assert.deepEqual(SIMOU_HYBRID_V3_FEATURE_NAMES.away.length, 10);
  assert.equal(vectors.home.length, 10);
  assert.equal(vectors.away.length, 10);
  assert.ok([...vectors.home, ...vectors.away].every(Number.isFinite));
  assert.ok(Math.abs(vectors.home[0] - Math.log(((23 + 5 * 1.5) / 17) / 1.5)) < 1e-12);
});

test('Hybrid V3 inference returns normalized markets and preserves production lambdas', () => {
  const baseline = { lambdaHome: 1.62, lambdaAway: 1.08 };
  const before = { ...baseline };
  const result = predictSimouHybridV3(snapshot, baseline, model);
  assert.deepEqual(baseline, before);
  assert.equal(result.modelId, model.modelId);
  assert.ok(Number.isFinite(result.lambdaHome) && result.lambdaHome > 0);
  assert.ok(Number.isFinite(result.lambdaAway) && result.lambdaAway > 0);
  const p = result.markets;
  assert.ok(Math.abs(p.home + p.draw + p.away - 1) < 1e-10);
  for (const value of [p.home,p.draw,p.away,p.over25,p.btts]) {
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }
  assert.ok(Math.abs(result.probabilityMass - 1) < 1e-10);
  assert.equal(result.topCorrectScores.length, 5);
  assert.ok(result.topCorrectScores.every(x => Number.isFinite(x.probability) && x.probability >= 0));
  assert.ok(result.topCorrectScores.every((x,i,all) => i === 0 || all[i-1].probability >= x.probability));
});

test('Hybrid V3 refuses a package that is not frozen for prospective testing', () => {
  assert.throws(() => predictSimouHybridV3(snapshot, {lambdaHome:1.4,lambdaAway:1.1}, {
    ...model, status: 'EXPERIMENTAL',
  }), /not frozen/);
});
