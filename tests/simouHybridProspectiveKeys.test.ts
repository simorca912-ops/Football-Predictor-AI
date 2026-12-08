import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prospectiveOutcomeKey,
  prospectivePredictionKey,
} from '../server/simouHybridProspectiveStore.ts';

test('prospective storage keys are scoped by model, competition, and ESPN event ID', () => {
  assert.equal(
    prospectivePredictionKey('model-v3', 'eng.1', '12345'),
    'prediction:model-v3:eng.1:12345',
  );
  assert.equal(
    prospectivePredictionKey('model-v3', 'uefa.champions', '12345'),
    'prediction:model-v3:uefa.champions:12345',
  );
  assert.notEqual(
    prospectivePredictionKey('model-v3', 'eng.1', '12345'),
    prospectivePredictionKey('model-v3', 'uefa.champions', '12345'),
  );
  assert.equal(
    prospectiveOutcomeKey('model-v3', 'eng.1', '12345'),
    'outcome:model-v3:eng.1:12345',
  );
  assert.notEqual(
    prospectiveOutcomeKey('model-v3', 'eng.1', '12345'),
    prospectiveOutcomeKey('model-v3', 'uefa.champions', '12345'),
  );
});

test('prospective storage keys reject missing competition identity', () => {
  assert.throws(() => prospectivePredictionKey('model-v3', '', '12345'));
  assert.throws(() => prospectiveOutcomeKey('model-v3', '', '12345'));
});
