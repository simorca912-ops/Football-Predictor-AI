import assert from 'node:assert/strict';
import test from 'node:test';
import { isCompetitiveRecentFormEvent, isFriendlyCompetition, selectCompetitiveRecentFormEvents } from '../src/shared/competitionFilter.ts';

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


test('last-five and last-ten windows are formed after excluding friendlies', () => {
  const events = Array.from({ length: 12 }, (_, index) => ({
    id: String(index + 1),
    competitions: [{
      type: {
        text: index === 4 || index === 9 ? 'Club Friendly' : 'Regular Season',
        slug: index === 4 || index === 9 ? 'club-friendly' : 'regular-season',
      },
    }],
  }));
  const lastTen = selectCompetitiveRecentFormEvents(events, 10);
  const lastFive = selectCompetitiveRecentFormEvents(events, 5);
  assert.deepEqual(lastTen.map((event) => event.id), ['1', '2', '3', '4', '6', '7', '8', '9', '11', '12']);
  assert.deepEqual(lastFive.map((event) => event.id), ['7', '8', '9', '11', '12']);
});


test('matches the real ESPN Winterthur Club Friendly payload shape', () => {
  const winterthurFriendly = {
    name: 'FC Basel at Winterthur',
    season: { year: 2026, displayName: '2026 Club Friendly' },
    seasonType: { name: '2026 Club Friendly', abbreviation: '2026 Club Friendly' },
    league: { name: 'Club Friendly', abbreviation: 'Club Friendly', midsizeName: 'CLUB.FRIENDLY', slug: 'club.friendly' },
    competitions: [{ status: { type: { completed: true } } }],
  };
  assert.equal(isFriendlyCompetition(winterthurFriendly), true);
  assert.equal(isCompetitiveRecentFormEvent(winterthurFriendly), false);
});
