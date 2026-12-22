import assert from 'node:assert/strict';
import test from 'node:test';
import { isCompetitiveRecentFormEvent, isFriendlyCompetition } from '../src/shared/competitionFilter.ts';

test('excludes ESPN club friendlies from competitive recent form', () => {
  assert.equal(isFriendlyCompetition({
    competitions: [{ type: { text: 'Club Friendly', slug: 'club-friendly' } }],
  }), true);
  assert.equal(isCompetitiveRecentFormEvent({
    league: { name: 'Club Friendlies', slug: 'club-friendlies' },
  }), false);
});

test('keeps official league, domestic cup, and continental competition fixtures', () => {
  const officialEvents = [
    { league: { name: 'English Premier League', slug: 'eng.1' }, competitions: [{ type: { text: 'Regular Season', slug: 'regular-season' } }] },
    { league: { name: 'FA Cup', slug: 'eng.fa' }, competitions: [{ type: { text: 'Cup', slug: 'cup' } }] },
    { league: { name: 'UEFA Champions League', slug: 'uefa.champions' }, competitions: [{ type: { text: 'Knockout Round', slug: 'knockout-round' } }] },
  ];
  for (const event of officialEvents) assert.equal(isCompetitiveRecentFormEvent(event), true);
});

test('detects friendlies from event, league, and competition labels', () => {
  assert.equal(isFriendlyCompetition({ name: 'Pre-season Friendly' }), true);
  assert.equal(isFriendlyCompetition({ competitions: [{ name: 'Club Friendly' }] }), true);
  assert.equal(isFriendlyCompetition({ competitions: [{ notes: [{ headline: 'Friendly match' }] }] }), true);
});

test('does not classify unknown competition labels as friendlies', () => {
  assert.equal(isCompetitiveRecentFormEvent({ league: { name: 'Swiss Super League' } }), true);
});
