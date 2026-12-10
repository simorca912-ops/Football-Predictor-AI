import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateMinuteFiveMarketProbabilities,
  createMinuteFivePrediction,
  settleMinuteFivePrediction,
} from '../server/minuteFiveExperiment.ts';

const validInput = {
  eventId: '123456',
  state: 'in' as const,
  minute: 5,
  homeScore: 0,
  awayScore: 0,
  lambdaHome: 1.4,
  lambdaAway: 1.1,
  capturedAt: '2026-12-10T12:05:00.000Z',
};

test('calculates all eight requested minute-five markets within probability bounds', () => {
  const probabilities = calculateMinuteFiveMarketProbabilities({
    homeScore: 0,
    awayScore: 0,
    lambdaHome: 1.4,
    lambdaAway: 1.1,
  });
  assert.deepEqual(Object.keys(probabilities), [
    'home_exactly_one', 'away_exactly_one', 'under_2_5', 'over_2_5',
    'home_win', 'away_win', 'home_exactly_two', 'away_exactly_two',
  ]);
  for (const [market, probability] of Object.entries(probabilities)) {
    assert.ok(Number.isFinite(probability), market);
    assert.ok(probability >= 0 && probability <= 100, market + ': ' + probability);
  }
  assert.ok(Math.abs(probabilities.under_2_5 + probabilities.over_2_5 - 100) < 1e-9);
});

test('exact team-goal markets account for goals already scored at minute five', () => {
  const probabilities = calculateMinuteFiveMarketProbabilities({
    homeScore: 1,
    awayScore: 2,
    lambdaHome: 1.2,
    lambdaAway: 0.9,
  });
  assert.ok(probabilities.home_exactly_one > 0);
  assert.equal(probabilities.home_exactly_two, 0);
  assert.equal(probabilities.away_exactly_one, 0);
  assert.equal(probabilities.away_exactly_two, 0);
  assert.equal(probabilities.over_2_5, 100);
  assert.equal(probabilities.under_2_5, 0);
});

test('captures exactly one immutable market pick only at live minute five', () => {
  const prediction = createMinuteFivePrediction(validInput);
  assert.equal(prediction.minute, 5);
  assert.equal(prediction.eventId, '123456');
  assert.ok(prediction.pick.market);
  assert.equal(prediction.pick.probability, prediction.probabilities[prediction.pick.market]);
  assert.throws(() => createMinuteFivePrediction({ ...validInput, minute: 4 }), /minute 5/);
  assert.throws(() => createMinuteFivePrediction({ ...validInput, minute: 6 }), /minute 5/);
  assert.throws(() => createMinuteFivePrediction({ ...validInput, state: 'post' }), /live/);
  assert.throws(() => createMinuteFivePrediction({ ...validInput, homeScore: null }), /score/);
});

test('chooses the most probable of the eight requested markets with stable tie order', () => {
  const prediction = createMinuteFivePrediction({
    ...validInput,
    lambdaHome: 0,
    lambdaAway: 0,
  });
  assert.equal(prediction.pick.market, 'under_2_5');
  assert.equal(prediction.pick.probability, 100);
});

test('settles the frozen pick against the final score and rejects double settlement', () => {
  const prediction = createMinuteFivePrediction(validInput);
  const settled = settleMinuteFivePrediction(prediction, { home: 1, away: 1 }, '2026-12-10T13:00:00.000Z');
  const won = (() => {
    switch (prediction.pick.market) {
      case 'home_exactly_one': return true;
      case 'away_exactly_one': return true;
      case 'under_2_5': return true;
      case 'over_2_5': return false;
      case 'home_win': return false;
      case 'away_win': return false;
      case 'home_exactly_two': return false;
      case 'away_exactly_two': return false;
    }
  })();
  assert.equal(settled.outcome, won ? 'won' : 'lost');
  assert.deepEqual(settled.finalScore, { home: 1, away: 1 });
  assert.throws(() => settleMinuteFivePrediction(settled, { home: 2, away: 1 }), /already been settled/);
  assert.throws(() => settleMinuteFivePrediction(prediction, { home: -1, away: 0 }), /final score/);
});
