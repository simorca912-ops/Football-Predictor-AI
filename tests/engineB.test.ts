import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateEngineB, computeCappedGoalDifferenceSignal, robustifyRecentMatches } from '../src/shared/engineB/index.ts';
import { isEligibleCompletedPriorFixture, BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS } from '../src/shared/backtestAsOf.ts';
import type { MatchRecord } from '../src/shared/types.ts';

function match(id: string, gf: number, ga: number, dateIndex: number): MatchRecord {
  return {
    id, date: new Date(Date.UTC(2026, 0, dateIndex + 1)).toISOString(), isHome: true,
    opponentId: 'opp-' + id, opponentNameEn: 'Opponent', opponentNameAr: 'خصم',
    opponentLogo: null, opponentRank: 8, opponentPPG: 1.35,
    goalsFor: gf, goalsAgainst: ga, result: gf > ga ? 'W' : gf < ga ? 'L' : 'D',
    xG: null, xGA: null, shots: null, shotsOnTarget: null, possession: null, redCards: null,
  };
}
const recent = [match('1',0,1,1),match('2',2,0,2),match('3',1,1,3),match('4',7,0,4),match('5',1,2,5),match('6',2,1,6)];

test('B caps single-match goal difference and returns new records without mutating A inputs', () => {
  const original = structuredClone(recent);
  const transformed = robustifyRecentMatches(recent);
  assert.deepEqual(recent, original);
  assert.ok(transformed[3].goalsFor - transformed[3].goalsAgainst <= 3);
  assert.notEqual(transformed[3].goalsFor, recent[3].goalsFor);
});

test('capped goal difference signal is bounded and recency-weighted', () => {
  assert.ok(computeCappedGoalDifferenceSignal([match('x',10,0,1)]) <= 3);
  assert.ok(computeCappedGoalDifferenceSignal([match('x',0,10,1)]) >= -3);
  const newestWin = computeCappedGoalDifferenceSignal([match('a',0,1,1),match('b',2,0,2)]);
  const newestLoss = computeCappedGoalDifferenceSignal([match('a',2,0,1),match('b',0,1,2)]);
  assert.ok(newestWin > newestLoss);
});

test('historical as-of guard rejects fixtures inside or exactly at the six-hour boundary', () => {
  const target = Date.UTC(2026, 10, 1, 20);
  assert.equal(isEligibleCompletedPriorFixture(target - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS + 1, target, true), false);
  assert.equal(isEligibleCompletedPriorFixture(target - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS, target, true), false);
  assert.equal(isEligibleCompletedPriorFixture(target - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS - 1, target, true), true);
  assert.equal(isEligibleCompletedPriorFixture(target - 10 * 60 * 60 * 1000, target, false), false);
});

test('Engine B is deterministic and leaves supplied historical records untouched', () => {
  const base = {
    last5Matches: recent.slice(1),
    last10Matches: recent,
    venueMatchesLast5: recent.slice(1),
    venueMatchesLast10: recent,
    seasonVenueSplit: {played:6,wins:3,draws:1,losses:2,goalsFor:13,goalsAgainst:5,avgGoalsFor:13/6,avgGoalsAgainst:5/6,cleanSheets:2},
    seasonOverallSplit: {played:6,wins:3,draws:1,losses:2,goalsFor:13,goalsAgainst:5,avgGoalsFor:13/6,avgGoalsAgainst:5/6,cleanSheets:2},
    leagueAvgScoredForVenue:1.48, leagueAvgConcededForVenue:1.18, congestionPenaltyFactor:1,
  };
  const snapshot = structuredClone(base);
  const input = {
    leagueSize:20,
    home: {strengthInput:{...base,venue:'home' as const},leagueAvgHomeGoals:1.48,leagueAvgAwayGoals:1.18,usedLeagueBaselineFallback:false,sampleMatches:6,rank:4},
    away: {strengthInput:{...base,venue:'away' as const},leagueAvgHomeGoals:1.48,leagueAvgAwayGoals:1.18,usedLeagueBaselineFallback:false,sampleMatches:6,rank:9},
  };
  const first = calculateEngineB(input);
  const second = calculateEngineB(input);
  assert.deepEqual(first, second);
  assert.deepEqual(base, snapshot);
  assert.equal(first.poisson.homeWinProb + first.poisson.drawProb + first.poisson.awayWinProb, 100);
});
