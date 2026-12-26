import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTeamGoalResearchBundle,
  fetchEspnCompletedFixtures,
  type IndependentEspnFixture,
} from '../server/independentEspnHistory.ts';

function fixture(
  eventId: string,
  day: number,
  homeTeamId: string,
  awayTeamId: string,
  homeGoals = 2,
  awayGoals = 1,
): IndependentEspnFixture {
  return {
    eventId,
    kickoffUtc: new Date(Date.UTC(2026, 0, day)).toISOString(),
    competitionId: 'eng.1',
    homeTeamId,
    awayTeamId,
    homeGoals,
    awayGoals,
  };
}

test('ESPN parser keeps completed, valid fixtures and deduplicates event IDs', async () => {
  const payload = {
    events: [
      {
        id: 'one', date: '2026-01-01T12:00:00Z',
        competitions: [{ status: { type: { completed: true } }, competitors: [
          { id: 'competitor-home-one', team: { id: 'home-stable' }, homeAway: 'home', score: '2' },
          { id: 'competitor-away-one', team: { id: 'away-stable' }, homeAway: 'away', score: '1' },
        ] }],
      },
      {
        id: 'two', date: '2026-01-04T12:00:00Z',
        competitions: [{ status: { type: { completed: true } }, competitors: [
          { id: 'competitor-home-two', team: { id: 'home-stable' }, homeAway: 'home', score: '1' },
          { id: 'competitor-away-two', team: { id: 'away-stable' }, homeAway: 'away', score: '0' },
        ] }],
      },
      {
        id: 'scheduled', date: '2026-01-02T12:00:00Z',
        competitions: [{ status: { type: { completed: false, state: 'pre' } }, competitors: [
          { id: 'h', homeAway: 'home', score: '0' },
          { id: 'a', homeAway: 'away', score: '0' },
        ] }],
      },
      {
        id: 'invalid-score', date: '2026-01-03T12:00:00Z',
        competitions: [{ status: { type: { completed: true } }, competitors: [
          { id: 'h', homeAway: 'home', score: 'NaN' },
          { id: 'a', homeAway: 'away', score: '1' },
        ] }],
      },
    ],
  };
  const fetchImpl = async () => new Response(JSON.stringify(payload), { status: 200 });
  const result = await fetchEspnCompletedFixtures('eng.1', [2026], { fetchImpl });
  assert.equal(result.length, 2);
  assert.equal(result[0].eventId, 'one');
  assert.equal(result[0].homeGoals, 2);
  assert.equal(result[0].homeTeamId, 'home-stable');
  assert.equal(result[1].homeTeamId, 'home-stable');
  assert.equal(result[1].awayTeamId, 'away-stable');
});

test('ESPN parser fails closed on HTTP errors and potentially truncated seasons', async () => {
  const failedFetch = async () => new Response('no', { status: 503 });
  await assert.rejects(fetchEspnCompletedFixtures('eng.1', [2026], { fetchImpl: failedFetch }), /HTTP 503/);
  const truncatedFetch = async () => new Response(JSON.stringify({ events: Array.from({ length: 1000 }, () => ({})) }), { status: 200 });
  await assert.rejects(fetchEspnCompletedFixtures('eng.1', [2026], { fetchImpl: truncatedFetch }), /truncated/);
});

test('target bundle creates role-matched team history and a disjoint competition baseline', () => {
  const target = fixture('target', 20, 'home-target', 'away-target');
  const history = [
    fixture('h-home', 1, 'home-target', 'x1'),
    fixture('h-away', 2, 'x2', 'home-target', 1, 2),
    fixture('a-away', 3, 'x3', 'away-target', 1, 3),
    fixture('a-home', 4, 'away-target', 'x4', 2, 0),
    fixture('baseline-1', 5, 'x5', 'x6'),
    fixture('baseline-2', 6, 'x7', 'x8', 0, 2),
    fixture('future', 21, 'home-target', 'x9'),
    { ...fixture('wrong-league', 7, 'x10', 'x11'), competitionId: 'esp.1' },
  ];
  const bundle = buildTeamGoalResearchBundle(history, target);
  assert.equal(bundle.observations.length, 4);
  assert.equal(bundle.baselineFixtureCount, 2);
  assert.deepEqual(bundle.homeBaseline.eventIdsByThreshold[1], ['baseline-1', 'baseline-2']);
  assert.equal(bundle.homeBaseline.probabilityByThreshold[1], 0.5);
  assert.equal(bundle.awayBaseline.probabilityByThreshold[2], 0.5);
  assert.ok(bundle.observations.every((row) => row.eventId !== 'baseline-1' && row.eventId !== 'baseline-2'));
});

test('target bundle rejects malformed target fixtures', () => {
  const invalid = { ...fixture('bad', 20, 'same', 'same') };
  assert.throws(() => buildTeamGoalResearchBundle([], invalid), /Invalid target fixture/);
});
