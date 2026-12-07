import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateSlipCombinedProbabilityPct,
  isBettingSlipKickoffEligible,
  selectDiverseSlipPicks,
} from '../src/shared/bettingSlip.ts';

test('slip selection limits each competition to two matches and prevents repeated teams', () => {
  const candidates = [
    { eventId: '1', competitionSlug: 'league-a', homeTeamId: 'a', awayTeamId: 'b' },
    { eventId: '2', competitionSlug: 'league-a', homeTeamId: 'c', awayTeamId: 'd' },
    { eventId: '3', competitionSlug: 'league-a', homeTeamId: 'e', awayTeamId: 'f' },
    { eventId: '4', competitionSlug: 'league-b', homeTeamId: 'a', awayTeamId: 'g' },
    { eventId: '5', competitionSlug: 'league-b', homeTeamId: 'h', awayTeamId: 'i' },
    { eventId: '6', competitionSlug: 'league-c', homeTeamId: 'j', awayTeamId: 'k' },
  ];

  const result = selectDiverseSlipPicks(candidates, 6, 2);
  assert.equal(result.selected.length, 4);
  assert.equal(result.skippedForDiversity, 2);
  assert.equal(result.selected.filter((item) => item.competitionSlug === 'league-a').length, 2);

  const teams = result.selected.flatMap((item) => [item.homeTeamId, item.awayTeamId]);
  assert.equal(new Set(teams).size, teams.length);
});

test('combined probability is only calculated for a complete slip', () => {
  assert.equal(calculateSlipCombinedProbabilityPct([
    { poissonProbPct: 80 },
    { poissonProbPct: 50 },
    { poissonProbPct: 60 },
    { poissonProbPct: 70 },
    { poissonProbPct: 90 },
    { poissonProbPct: 40 },
  ]), 6.048);
  assert.equal(calculateSlipCombinedProbabilityPct([{ poissonProbPct: 80 }]), null);
});

test('kickoff cutoff rejects matches starting within thirty minutes or earlier', () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  assert.equal(isBettingSlipKickoffEligible('2026-12-07T12:29:59.000Z', now), false);
  assert.equal(isBettingSlipKickoffEligible('2026-12-07T12:30:00.000Z', now), true);
  assert.equal(isBettingSlipKickoffEligible('invalid-date', now), false);
});
