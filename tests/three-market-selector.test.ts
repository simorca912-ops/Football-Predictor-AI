import test from 'node:test';
import assert from 'node:assert/strict';
import { predictThreeMarketSelector, type SelectorHistoryFixture } from '../src/shared/threeMarketSelector.ts';

function history(): SelectorHistoryFixture[] {
  const rows: SelectorHistoryFixture[] = [];
  for (let index = 0; index < 24; index += 1) {
    const day = String(index + 1).padStart(2, '0');
    rows.push({
      eventId: `league-${index}`,
      kickoffUtc: `2026-01-${day}T15:00:00.000Z`,
      competitionId: 'eng.1',
      homeTeamId: index % 2 === 0 ? 'H' : `team-${index}`,
      awayTeamId: index % 2 === 0 ? `team-${index}` : 'A',
      homeGoals: index % 3 === 0 ? 2 : 1,
      awayGoals: index % 4 === 0 ? 1 : 0,
    });
  }
  return rows;
}

test('selects only one of the three approved markets and never uses odds', () => {
  const result = predictThreeMarketSelector({
    eventId: 'target', kickoffUtc: '2026-02-01T15:00:00.000Z',
    competitionId: 'eng.1', homeTeamId: 'H', awayTeamId: 'A',
  }, history());
  assert.equal(result.status, 'selected');
  assert.ok(['TOTAL_O0.5', 'H_U3.5', 'A_U3.5'].includes(result.selectedMarket!));
  assert.equal(result.estimates.length, 3);
  assert.equal(result.oddsUsed, false);
  assert.equal(result.modelVersion, 'selector-three-market-v1');
});

test('abstains when either team or league has insufficient prior history', () => {
  const result = predictThreeMarketSelector({
    eventId: 'target', kickoffUtc: '2026-01-10T15:00:00.000Z',
    competitionId: 'eng.1', homeTeamId: 'H', awayTeamId: 'A',
  }, history().slice(0, 8));
  assert.equal(result.status, 'abstain');
  assert.equal(result.reason, 'insufficient_prior_history');
});

test('does not use matches from the target day or after kickoff', () => {
  const rows = history().map((row) => ({ ...row, kickoffUtc: '2026-02-01T10:00:00.000Z' }));
  const result = predictThreeMarketSelector({
    eventId: 'target', kickoffUtc: '2026-02-01T15:00:00.000Z',
    competitionId: 'eng.1', homeTeamId: 'H', awayTeamId: 'A',
  }, rows);
  assert.equal(result.status, 'abstain');
  assert.equal(result.leagueHistoryCount, 0);
});
