import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLiveFeatureSnapshotFromSchedules, type LiveScheduleEvent } from '../server/simouHybridLiveFeatures.ts';
import type { UpcomingFixture } from '../src/shared/types.ts';

const target: UpcomingFixture = {
  id: 'target-900', date: '2026-12-10T18:00:00.000Z',
  homeTeamId: 'home-1', awayTeamId: 'away-1',
  homeTeamName: 'Home FC', awayTeamName: 'Away FC',
  homeLogo: null, awayLogo: null,
};

function event(
  id: string, date: string, home: string, away: string, homeGoals: number, awayGoals: number,
  completed = true, seasonYear = 2026,
): LiveScheduleEvent {
  return {
    id, date, season: { year: seasonYear },
    competitions: [{
      status: { type: { completed, detail: completed ? 'Full Time' : 'Scheduled' } },
      competitors: [
        { id: home, homeAway: 'home', score: completed ? String(homeGoals) : undefined, team: { displayName: home } },
        { id: away, homeAway: 'away', score: completed ? String(awayGoals) : undefined, team: { displayName: away } },
      ],
    }],
  };
}

test('live feature reconstruction exact-joins target and excludes target result', () => {
  const history = [
    event('prior-1','2026-12-08T12:00:00.000Z','home-1','rival-1',2,0),
    event('prior-2','2026-12-08T14:00:00.000Z','rival-2','away-1',1,1),
    event('too-recent','2026-12-10T12:00:00.000Z','home-1','rival-3',4,0),
    event('target-900',target.date,'home-1','away-1',99,99,true),
  ];
  const result = buildLiveFeatureSnapshotFromSchedules(
    'eng.1', target, history, '2026-12-10T11:59:30.000Z',
  );
  assert.equal(result.eventId, target.id);
  assert.equal(result.informationCutoff, '2026-12-10T12:00:00.000Z');
  assert.equal(result.snapshot.home.id, target.homeTeamId);
  assert.equal(result.snapshot.away.id, target.awayTeamId);
  assert.deepEqual(result.priorFixtureIds, ['prior-1','prior-2']);
  assert.ok(!result.priorFixtureIds.includes(target.id));
  assert.ok(!result.priorFixtureIds.includes('too-recent'));
  assert.equal(result.snapshot.home.goalsFor, 2);
  assert.equal(result.snapshot.away.goalsFor, 1);
  assert.equal(result.snapshot.league.avgHomeGoals, 1.5);
  assert.equal(result.snapshot.league.avgAwayGoals, 0.5);
  assert.equal(result.seasonMetadataAvailable, true);
});

test('live feature reconstruction rejects mismatched event identity and duplicate conflicts', () => {
  assert.throws(() => buildLiveFeatureSnapshotFromSchedules('eng.1', target, [
    event('target-900',target.date,'wrong-home','away-1',0,0,false),
  ], '2026-12-10T11:59:30.000Z'), /exact join failed/);
  assert.throws(() => buildLiveFeatureSnapshotFromSchedules('eng.1', target, [
    event('target-900',target.date,'home-1','away-1',0,0,false),
    event('duplicate','2026-12-08T12:00:00.000Z','home-1','rival-1',2,0),
    event('duplicate','2026-12-08T12:00:00.000Z','home-1','rival-1',1,0),
  ], '2026-12-10T11:59:30.000Z'), /conflicting duplicate/);
});

test('live feature reconstruction rejects captures inside the six-hour safety buffer', () => {
  assert.throws(() => buildLiveFeatureSnapshotFromSchedules('eng.1', target, [
    event('target-900',target.date,'home-1','away-1',0,0,false),
  ], '2026-12-10T12:01:00.000Z'), /later than the six-hour/);
});
