import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { computeTeamStrengths, calculatePoissonPrediction } from '../src/shared/poisson.ts';
import type { StrengthInput } from '../src/shared/poisson.ts';

// Git blob SHA pinned to the unmodified main version used to create this research branch.
const FROZEN_ENGINE_A_POISSON_BLOB = '2cededeeab1f23b67fb4d1fea58ee6a2f4381735';

test('Engine A source file remains byte-for-byte identical to frozen main', async () => {
  const bytes = await readFile(new URL('../src/shared/poisson.ts', import.meta.url));
  const header = Buffer.from(`blob ${bytes.length}\0`);
  const actual = createHash('sha1').update(header).update(bytes).digest('hex');
  assert.equal(actual, FROZEN_ENGINE_A_POISSON_BLOB);
});

test('Engine A is deterministic on the same immutable input snapshot', () => {
  const record = (id: string, gf: number, ga: number, day: number) => ({
    id, date: new Date(Date.UTC(2026,0,day)).toISOString(), isHome:true,
    opponentId:'op-'+id, opponentNameEn:'Opponent', opponentNameAr:'خصم',
    opponentLogo:null, opponentRank:7, opponentPPG:1.4, goalsFor:gf, goalsAgainst:ga,
    result:gf>ga?'W' as const:gf<ga?'L' as const:'D' as const,
    xG:null, xGA:null, shots:null, shotsOnTarget:null, possession:null, redCards:null,
  });
  const matches = [record('a',1,0,1),record('b',2,1,2),record('c',0,0,3),record('d',3,1,4),record('e',1,2,5)];
  const input: StrengthInput = {
    last5Matches:matches, last10Matches:matches, venueMatchesLast5:matches,
    venueMatchesLast10:matches,
    seasonVenueSplit:{played:5,wins:3,draws:1,losses:1,goalsFor:7,goalsAgainst:4,avgGoalsFor:1.4,avgGoalsAgainst:0.8,cleanSheets:2},
    seasonOverallSplit:{played:5,wins:3,draws:1,losses:1,goalsFor:7,goalsAgainst:4,avgGoalsFor:1.4,avgGoalsAgainst:0.8,cleanSheets:2},
    leagueAvgScoredForVenue:1.48,leagueAvgConcededForVenue:1.18,congestionPenaltyFactor:1,venue:'home',
  };
  const before = structuredClone(input);
  const run = () => {
    const strengths = computeTeamStrengths(input);
    return calculatePoissonPrediction({
      homeAttackStrength:strengths.attackStrength,homeDefenseStrength:strengths.defenseStrength,
      awayAttackStrength:1,awayDefenseStrength:1,leagueAvgHomeGoals:1.48,leagueAvgAwayGoals:1.18,
      usedLeagueBaselineFallback:false,
    });
  };
  const first = run();
  const second = run();
  assert.deepEqual(first, second);
  assert.deepEqual(input, before);
});
