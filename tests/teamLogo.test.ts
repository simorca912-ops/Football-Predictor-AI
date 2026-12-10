import assert from 'node:assert/strict';
import test from 'node:test';
import { getEspnSoccerTeamLogoUrl } from '../src/shared/teamLogo.ts';

test('builds the ESPN soccer crest URL from a verified numeric team id', () => {
  assert.equal(getEspnSoccerTeamLogoUrl('359'), 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png');
  assert.equal(getEspnSoccerTeamLogoUrl(362), 'https://a.espncdn.com/i/teamlogos/soccer/500/362.png');
});

test('does not build logo URLs for missing or invalid team ids', () => {
  assert.equal(getEspnSoccerTeamLogoUrl(null), null);
  assert.equal(getEspnSoccerTeamLogoUrl(''), null);
  assert.equal(getEspnSoccerTeamLogoUrl('../359'), null);
});
