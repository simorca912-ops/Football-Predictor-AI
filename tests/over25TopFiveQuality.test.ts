import assert from 'node:assert/strict';
import test from 'node:test';
import { getOver25TopFiveDataQualityReason } from '../src/shared/over25TopFiveQuality.ts';
import type { MatchRecord, PoissonPrediction, SplitStats, TeamDetailedAnalysis } from '../src/shared/types.ts';

const season: SplitStats = {
  played: 12, wins: 5, draws: 3, losses: 4,
  goalsFor: 19, goalsAgainst: 16,
  avgGoalsFor: 19 / 12, avgGoalsAgainst: 16 / 12,
  cleanSheets: 3,
};

const recent: MatchRecord[] = Array.from({ length: 5 }, (_, index) => ({
  id: String(index + 1), date: '2026-11-01', isHome: index % 2 === 0,
  opponentId: '99', opponentNameEn: 'Opponent', opponentNameAr: 'خصم',
  opponentLogo: null, opponentRank: 8, opponentPPG: 1.2,
  goalsFor: 2, goalsAgainst: 1, result: 'W',
  xG: null, xGA: null, shots: null, shotsOnTarget: null,
  possession: null, redCards: null,
}));

const team = {
  last5Matches: recent,
  seasonOverall: season,
} as Pick<TeamDetailedAnalysis, 'last5Matches' | 'seasonOverall'>;

const poisson = {
  lambdaHome: 1.8, lambdaAway: 1.3,
  leagueAvgHomeGoals: 1.5, leagueAvgAwayGoals: 1.2,
  usedLeagueBaselineFallback: false,
} as Pick<PoissonPrediction, 'lambdaHome' | 'lambdaAway' | 'leagueAvgHomeGoals' | 'leagueAvgAwayGoals' | 'usedLeagueBaselineFallback'>;

test('rejects Over 2.5 shortlist candidates using league baseline fallback', () => {
  assert.match(
    getOver25TopFiveDataQualityReason({ home: team, away: team, poisson: { ...poisson, usedLeagueBaselineFallback: true } }) ?? '',
    /fallback/
  );
});

test('accepts complete recent and season data without changing Poisson inputs', () => {
  assert.equal(getOver25TopFiveDataQualityReason({ home: team, away: team, poisson }), null);
  assert.equal(poisson.lambdaHome, 1.8);
  assert.equal(poisson.lambdaAway, 1.3);
});

test('rejects teams with fewer than five recent matches', () => {
  const incomplete = { ...team, last5Matches: recent.slice(0, 4) };
  assert.match(getOver25TopFiveDataQualityReason({ home: incomplete, away: team, poisson }) ?? '', /five recent/);
});

test('rejects incomplete season goal totals', () => {
  const incomplete = { ...team, seasonOverall: { ...season, goalsFor: Number.NaN } };
  assert.match(getOver25TopFiveDataQualityReason({ home: incomplete, away: team, poisson }) ?? '', /season goal data/);
});

test('rejects incomplete recent match goal records', () => {
  const incomplete = { ...team, last5Matches: recent.map((match, index) => index === 0 ? { ...match, goalsAgainst: Number.NaN } : match) };
  assert.match(getOver25TopFiveDataQualityReason({ home: incomplete, away: team, poisson }) ?? '', /recent goal data/);
});
