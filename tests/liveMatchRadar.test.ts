import assert from 'node:assert/strict';
import test from 'node:test';
import { isTooLateForLiveRecommendation, liveMarketProbabilities, parseClockMinute, parseEspnScore, selectClockLabel, selectMatchCompetitors } from '../server/liveMatchRadar.ts';

test('accepts only complete non-negative integer ESPN scores', () => {
  assert.equal(parseEspnScore('0'), 0);
  assert.equal(parseEspnScore('2'), 2);
  assert.equal(parseEspnScore(' 12 '), 12);
  assert.equal(parseEspnScore('2abc'), null);
  assert.equal(parseEspnScore('1.5'), null);
  assert.equal(parseEspnScore('-1'), null);
  assert.equal(parseEspnScore(''), null);
  assert.equal(parseEspnScore(null), null);
  assert.equal(parseEspnScore(undefined), null);
  assert.equal(parseEspnScore('9007199254740992'), null);
});

test('parses ESPN clock values with a half label after the time', () => {
  assert.equal(parseClockMinute('45:00 - 2nd Half'), 45);
  assert.equal(parseClockMinute('12:34 - 1st Half'), 12);
});

test('parses ESPN clock values with a half label before the time', () => {
  assert.equal(parseClockMinute('2nd Half - 45:00'), 45);
  assert.equal(parseClockMinute('1st Half - 12:34'), 12);
});

test('parses minute and stoppage-time formats', () => {
  assert.equal(parseClockMinute("45+2'"), 47);
  assert.equal(parseClockMinute('90 min'), 90);
  assert.equal(parseClockMinute('45:00'), 45);
});

test('parses three-digit extra-time clock values', () => {
  assert.equal(parseClockMinute('105:00'), 105);
  assert.equal(parseClockMinute('120:00'), 120);
});

test('rejects missing or malformed clocks instead of guessing', () => {
  assert.equal(parseClockMinute(null), null);
  assert.equal(parseClockMinute(undefined), null);
  assert.equal(parseClockMinute('Half-time'), null);
  assert.equal(parseClockMinute('12:99 - 1st Half'), null);
});

test('late recommendation cutoff applies from minute 85 through extra time only while live', () => {
  assert.equal(isTooLateForLiveRecommendation('in', 84), false);
  assert.equal(isTooLateForLiveRecommendation('in', 85), true);
  assert.equal(isTooLateForLiveRecommendation('in', 90), true);
  assert.equal(isTooLateForLiveRecommendation('in', 105), true);
  assert.equal(isTooLateForLiveRecommendation('in', 120), true);
  assert.equal(isTooLateForLiveRecommendation('post', 90), false);
  assert.equal(isTooLateForLiveRecommendation('pre', 0), false);
  assert.equal(isTooLateForLiveRecommendation('in', null), false);
});

test('live 1X2 probabilities preserve the full Poisson probability mass', () => {
  const markets = liveMarketProbabilities(0, 0, 6, 6, 0);
  const total = markets.homeWin! + markets.draw! + markets.awayWin!;

  assert.ok(Math.abs(total - 100) < 0.01, `expected 1X2 total near 100%, got ${total}%`);
});

test('live 1X2 probabilities remain normalized for asymmetric high scoring rates', () => {
  const markets = liveMarketProbabilities(1, 0, 5.8, 3.7, 8);
  const total = markets.homeWin! + markets.draw! + markets.awayWin!;

  assert.ok(Math.abs(total - 100) < 0.01, `expected 1X2 total near 100%, got ${total}%`);
});

test('normalizes ESPN statistic labels with spaces and punctuation', async () => {
  const { statValue } = await import('../server/liveMatchRadar.ts');
  assert.equal(statValue([{ name: 'Shots on Target', displayValue: '7' }], ['shotsontarget']), 7);
  assert.equal(statValue([{ name: 'Possession %', displayValue: '54%' }], ['possessionpct', 'possession']), 54);
  assert.equal(statValue([{ name: 'Expected Goals', displayValue: '1,25' }], ['expectedgoals']), 1.25);
  assert.equal(statValue([{ name: 'Shots', displayValue: '7 shots' }], ['shots']), null);
  assert.equal(statValue([{ name: 'Possession', displayValue: '54abc' }], ['possession']), null);
  assert.equal(statValue([{ name: 'Expected Goals', displayValue: '1.2.3' }], ['expectedgoals']), null);
});

test('live goal markets respect already-scored goals and zero remaining rates', () => {
  const noGoalsExpected = liveMarketProbabilities(0, 0, 0, 0, 0);
  assert.equal(noGoalsExpected.over25, 0);
  assert.equal(noGoalsExpected.btts, 0);
  assert.equal(noGoalsExpected.draw, 100);

  const overAlreadyWon = liveMarketProbabilities(2, 1, 0, 0, 50);
  assert.equal(overAlreadyWon.over25, 100);
  assert.equal(overAlreadyWon.btts, 100);
});

test('live goal market probabilities stay within 0..100 at score boundaries', () => {
  const scenarios = [
    liveMarketProbabilities(0, 0, 0.7, 0.6, 1),
    liveMarketProbabilities(1, 0, 0.7, 0.6, 45),
    liveMarketProbabilities(0, 1, 0.2, 1.1, 84),
    liveMarketProbabilities(3, 2, 0, 0, 70),
  ];
  for (const markets of scenarios) {
    for (const [name, value] of Object.entries(markets)) {
      assert.ok(Number.isFinite(value), `${name} must be finite`);
      assert.ok(value >= 0 && value <= 100, `${name} must be within 0..100, got ${value}`);
    }
    const total = markets.homeWin! + markets.draw! + markets.awayWin!;
    assert.ok(Math.abs(total - 100) < 0.01, `expected 1X2 total near 100%, got ${total}%`);
  }
});

test('selects a parseable ESPN clock when shortDetail is only a phase label', () => {
  assert.equal(selectClockLabel(['Halftime', '45:00', '1st Half']), '45:00');
  assert.equal(selectClockLabel(['2nd Half', '45:00 - 2nd Half']), '45:00 - 2nd Half');
  assert.equal(selectClockLabel(['Halftime', '0:00']), '45:00');
  assert.equal(selectClockLabel(['End of 1st Half']), '45:00');
  assert.equal(selectClockLabel(['Final', null, undefined]), 'Final');
  assert.equal(selectClockLabel([null, undefined]), null);
});

test('matches ESPN competitors by exact team IDs, not homeAway fallback', () => {
  const competitors = [
    { id: '101', homeAway: 'home', team: { displayName: 'Home A' } },
    { id: '202', homeAway: 'away', team: { displayName: 'Away A' } },
  ];
  const selected = selectMatchCompetitors(competitors, '101', '202');
  assert.equal(selected?.home.team?.displayName, 'Home A');
  assert.equal(selected?.away.team?.displayName, 'Away A');

  // If IDs do not match, do not silently substitute teams based only on homeAway.
  assert.equal(selectMatchCompetitors(competitors, '303', '404'), null);
  assert.equal(selectMatchCompetitors(competitors, '101', '101'), null);
});
