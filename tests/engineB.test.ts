import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEngineB,
  applyCloseLambdaDrawAwareness,
  applyGentleProbabilitySmoothing,
  ENGINE_B_VERSION,
} from '../src/shared/engineB/index.ts';
import {
  calculateShrunkPoissonPrediction,
  computeTeamStrengths,
} from '../src/shared/poisson.ts';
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

const recent = [
  match('1',0,1,1), match('2',2,0,2), match('3',1,1,3),
  match('4',3,0,4), match('5',1,2,5), match('6',2,1,6),
];

const base = {
  last5Matches: recent.slice(1),
  last10Matches: recent,
  venueMatchesLast5: recent.slice(1),
  venueMatchesLast10: recent,
  seasonVenueSplit: {
    played:6,wins:3,draws:1,losses:2,goalsFor:13,goalsAgainst:5,
    avgGoalsFor:13/6,avgGoalsAgainst:5/6,cleanSheets:2,
  },
  seasonOverallSplit: {
    played:6,wins:3,draws:1,losses:2,goalsFor:13,goalsAgainst:5,
    avgGoalsFor:13/6,avgGoalsAgainst:5/6,cleanSheets:2,
  },
  leagueAvgScoredForVenue:1.48,
  leagueAvgConcededForVenue:1.18,
  congestionPenaltyFactor:1,
};

function makeInput() {
  return {
    leagueSize:20,
    home: {
      strengthInput:{...structuredClone(base),venue:'home' as const},
      leagueAvgHomeGoals:1.48,leagueAvgAwayGoals:1.18,
      usedLeagueBaselineFallback:false,sampleMatches:6,rank:4,
    },
    away: {
      strengthInput:{...structuredClone(base),venue:'away' as const},
      leagueAvgHomeGoals:1.48,leagueAvgAwayGoals:1.18,
      usedLeagueBaselineFallback:false,sampleMatches:6,rank:9,
    },
  };
}

test('close-lambda adjustment is bounded to the 0.25 goal band and preserves 1X2 sum', () => {
  const close = applyCloseLambdaDrawAwareness([0.48,0.24,0.28],1.42,1.38);
  const boundary = applyCloseLambdaDrawAwareness([0.48,0.24,0.28],1.50,1.25);
  const outside = applyCloseLambdaDrawAwareness([0.48,0.24,0.28],1.51,1.25);
  assert.ok(close.probabilities[1] > 0.24);
  assert.ok(boundary.drawBoost >= 0);
  assert.equal(outside.drawBoost,0);
  assert.ok(Math.abs(close.probabilities.reduce((a,b)=>a+b,0)-1)<1e-12);
});

test('gentle smoothing slightly reduces a high favourite probability and preserves normalization', () => {
  const result = applyGentleProbabilitySmoothing([0.76,0.14,0.10]);
  assert.ok(result.probabilities[0] < 0.76);
  assert.ok(result.probabilities[0] > 0.74);
  assert.ok(Math.abs(result.probabilities.reduce((a,b)=>a+b,0)-1)<1e-12);
  const balanced = applyGentleProbabilitySmoothing([0.40,0.35,0.25]);
  assert.ok(Math.abs(balanced.probabilities[0]-0.40)<1e-12);
});

test('Engine B v0.3 uses the exact Engine A lambdas and changes only final probabilities', () => {
  const input = makeInput();
  const before = structuredClone(input);
  const home = computeTeamStrengths(input.home.strengthInput);
  const away = computeTeamStrengths(input.away.strengthInput);
  const engineA = calculateShrunkPoissonPrediction({
    homeAttackStrength:home.rawAttackStrength,
    homeDefenseStrength:home.rawDefenseStrength,
    awayAttackStrength:away.rawAttackStrength,
    awayDefenseStrength:away.rawDefenseStrength,
    homeSampleMatches:input.home.sampleMatches,
    awaySampleMatches:input.away.sampleMatches,
    homeRank:input.home.rank,
    awayRank:input.away.rank,
    leagueSize:input.leagueSize,
    leagueAvgHomeGoals:input.home.leagueAvgHomeGoals,
    leagueAvgAwayGoals:input.home.leagueAvgAwayGoals,
    usedLeagueBaselineFallback:false,
  }).poisson;
  const first = calculateEngineB(input);
  const second = calculateEngineB(input);

  assert.equal(ENGINE_B_VERSION,'0.3.0');
  assert.deepEqual(first,second);
  assert.equal(first.poisson.lambdaHome,engineA.lambdaHome);
  assert.equal(first.poisson.lambdaAway,engineA.lambdaAway);
  assert.deepEqual(first.poisson.topCorrectScores,engineA.topCorrectScores);
  assert.deepEqual(input,before);
  assert.ok(Math.abs(
    first.poisson.homeWinProb + first.poisson.drawProb + first.poisson.awayWinProb - 100
  ) < 0.03);
  assert.ok(first.smoothingStrength === 0 || first.smoothingStrength === 0.02);
});

test('historical as-of guard rejects fixtures inside or exactly at the six-hour boundary', () => {
  const target = Date.UTC(2026, 10, 1, 20);
  assert.equal(isEligibleCompletedPriorFixture(
    target - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS + 1,target,true
  ),false);
  assert.equal(isEligibleCompletedPriorFixture(
    target - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS,target,true
  ),false);
  assert.equal(isEligibleCompletedPriorFixture(
    target - BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS - 1,target,true
  ),true);
  assert.equal(isEligibleCompletedPriorFixture(
    target - 10 * 60 * 60 * 1000,target,false
  ),false);
});
