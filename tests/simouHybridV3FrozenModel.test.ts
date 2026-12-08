import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const modelPath = resolve(here, '../artifacts/simou-hybrid-v3-frozen-model.json');

test('frozen Hybrid V3 package has immutable training provenance and valid coefficients', () => {
  const model = JSON.parse(readFileSync(modelPath, 'utf8')) as {
    schemaVersion: number;
    modelId: string;
    status: string;
    productionChanged: boolean;
    training: { count: number; fixtureIdsSha256: string; cohortSha256: string };
    calibration: { fitCount: number; calibrationCount: number; temperature: number };
    engine: {
      alpha: number;
      lambdaBlendGamma: number;
      dixonColesRho: number;
      scoreGridMaxGoals: number;
      home: { b: number[]; mean: number[]; sd: number[]; n: number };
      away: { b: number[]; mean: number[]; sd: number[]; n: number };
    };
    guardrails: {
      noSelectionRead: boolean;
      noReservedEvaluationRead: boolean;
      noTargetResultFeatures: boolean;
      immutablePerFixturePrediction: boolean;
    };
  };

  assert.equal(model.schemaVersion, 1);
  assert.equal(model.modelId, 'simou-hybrid-v3-frozen-2026-12-08');
  assert.equal(model.status, 'FROZEN_FOR_PROSPECTIVE_TEST_ONLY');
  assert.equal(model.productionChanged, false);
  assert.equal(model.training.count, 1499);
  assert.match(model.training.fixtureIdsSha256, /^[a-f0-9]{64}$/);
  assert.equal(model.training.cohortSha256, '46580a2b639399b5fcf0eb72339e56a3cfbf199ece81c7e0afde6753118d1589');
  assert.equal(model.calibration.fitCount, 1199);
  assert.equal(model.calibration.calibrationCount, 300);
  assert.equal(model.calibration.temperature, 1.15);
  assert.equal(model.engine.alpha, 0.0003);
  assert.equal(model.engine.lambdaBlendGamma, 0.3);
  assert.equal(model.engine.dixonColesRho, -0.035);
  assert.equal(model.engine.scoreGridMaxGoals, 10);

  for (const side of [model.engine.home, model.engine.away]) {
    assert.equal(side.n, 1499);
    assert.equal(side.b.length, 10);
    assert.equal(side.mean.length, 10);
    assert.equal(side.sd.length, 10);
    assert.ok([...side.b, ...side.mean, ...side.sd].every(Number.isFinite));
    assert.ok(side.sd.every((value) => value > 0));
  }

  assert.equal(model.guardrails.noSelectionRead, true);
  assert.equal(model.guardrails.noReservedEvaluationRead, true);
  assert.equal(model.guardrails.noTargetResultFeatures, true);
  assert.equal(model.guardrails.immutablePerFixturePrediction, true);
});
