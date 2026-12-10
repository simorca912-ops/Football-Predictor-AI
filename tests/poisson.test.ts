import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildUnifiedPoissonMatrix,
  calculatePoissonPrediction,
  calculateShrunkPoissonPrediction,
  applyLeagueRankAdjustment,
  poissonPmf,
  poissonOver25ProbabilityPct,
  computeTeamStrengths,
  computePlayerHypotheticalMultipliers,
  buildSeasonHomeRecordNote,
  shrinkTeamStrength,
  poissonTailSafeMaxGoals,
} from '../src/shared/poisson.ts';

test('team-strength shrinkage moves estimates toward league average according to sample size', () => {
  assert.equal(shrinkTeamStrength(1.8, 8, 12), 1.32);
  assert.equal(shrinkTeamStrength(0.6, 8, 12), 0.84);
  assert.equal(shrinkTeamStrength(1.8, 32, 12), 1.582);
  assert.equal(shrinkTeamStrength(1.8, 8, 0), 1.8);
  assert.equal(shrinkTeamStrength(1.8, 0, 12), 1);
});

test('live and walk-forward paths share identical shrinkage and Poisson output for the same inputs', () => {
  const input = {
    homeAttackStrength: 1.82,
    homeDefenseStrength: 0.86,
    awayAttackStrength: 0.74,
    awayDefenseStrength: 1.28,
    homeSampleMatches: 8,
    awaySampleMatches: 19,
    homeRank: 4,
    awayRank: 15,
    leagueSize: 20,
    leagueAvgHomeGoals: 1.52,
    leagueAvgAwayGoals: 1.08,
    usedLeagueBaselineFallback: false,
  };

  // The live path uses the shared default prior; the audit passes its selected prior explicitly.
  const livePrediction = calculateShrunkPoissonPrediction(input);
  const walkForwardPrediction = calculateShrunkPoissonPrediction({ ...input, priorMatches: 12 });
  assert.deepEqual(livePrediction, walkForwardPrediction);

  const expectedHome = applyLeagueRankAdjustment({
    attackStrength: shrinkTeamStrength(input.homeAttackStrength, input.homeSampleMatches, 12),
    defenseStrength: shrinkTeamStrength(input.homeDefenseStrength, input.homeSampleMatches, 12),
    teamRank: input.homeRank,
    opponentRank: input.awayRank,
    leagueSize: input.leagueSize,
  });
  const expectedAway = applyLeagueRankAdjustment({
    attackStrength: shrinkTeamStrength(input.awayAttackStrength, input.awaySampleMatches, 12),
    defenseStrength: shrinkTeamStrength(input.awayDefenseStrength, input.awaySampleMatches, 12),
    teamRank: input.awayRank,
    opponentRank: input.homeRank,
    leagueSize: input.leagueSize,
  });
  assert.deepEqual(livePrediction.homeStrengths, expectedHome);
  assert.deepEqual(livePrediction.awayStrengths, expectedAway);
  assert.deepEqual(livePrediction.poisson, calculatePoissonPrediction({
    homeAttackStrength: expectedHome.attackStrength,
    homeDefenseStrength: expectedHome.defenseStrength,
    awayAttackStrength: expectedAway.attackStrength,
    awayDefenseStrength: expectedAway.defenseStrength,
    leagueAvgHomeGoals: input.leagueAvgHomeGoals,
    leagueAvgAwayGoals: input.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: input.usedLeagueBaselineFallback,
  }));
});

test('Poisson probability mass is approximately 1 across a sufficiently wide score range', () => {
  for (const lambda of [0.25, 0.8, 1.6, 2.4, 3.8]) {
    const total = Array.from({ length: 25 }, (_, goals) => poissonPmf(goals, lambda))
      .reduce((sum, probability) => sum + probability, 0);
    assert.ok(Math.abs(total - 1) < 1e-8, `lambda=${lambda}, total=${total}`);
  }
});

test('swapping home and away expected goals swaps 1X2 and team scoring probabilities', () => {
  const forward = buildUnifiedPoissonMatrix(1.9, 0.8);
  const reversed = buildUnifiedPoissonMatrix(0.8, 1.9);

  const closePct = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) <= 0.2, `${actual} differs from ${expected}`);

  closePct(forward.markets.homeWinProb, reversed.markets.awayWinProb);
  closePct(forward.markets.awayWinProb, reversed.markets.homeWinProb);
  closePct(forward.markets.drawProb, reversed.markets.drawProb);
  closePct(forward.markets.homeScore1PlusProb, reversed.markets.awayScore1PlusProb);
  closePct(forward.markets.awayScore1PlusProb, reversed.markets.homeScore1PlusProb);
  closePct(forward.markets.bttsYesProb, reversed.markets.bttsYesProb);
  assert.equal(forward.markets.expectedTotalGoals, reversed.markets.expectedTotalGoals);
});

test('calculatePoissonPrediction preserves side orientation when team inputs are swapped', () => {
  const homeFirst = calculatePoissonPrediction({
    homeAttackStrength: 1.35,
    homeDefenseStrength: 0.92,
    awayAttackStrength: 0.78,
    awayDefenseStrength: 1.22,
    leagueAvgHomeGoals: 1.48,
    leagueAvgAwayGoals: 1.12,
    usedLeagueBaselineFallback: false,
  });
  const awayFirst = calculatePoissonPrediction({
    homeAttackStrength: 0.78,
    homeDefenseStrength: 1.22,
    awayAttackStrength: 1.35,
    awayDefenseStrength: 0.92,
    leagueAvgHomeGoals: 1.12,
    leagueAvgAwayGoals: 1.48,
    usedLeagueBaselineFallback: false,
  });

  assert.equal(homeFirst.lambdaHome, awayFirst.lambdaAway);
  assert.equal(homeFirst.lambdaAway, awayFirst.lambdaHome);
  assert.equal(homeFirst.homeWinProb, awayFirst.awayWinProb);
  assert.equal(homeFirst.awayWinProb, awayFirst.homeWinProb);
  assert.equal(homeFirst.drawProb, awayFirst.drawProb);
});

test('league rank gives a modest bounded advantage to the higher-ranked team', () => {
  const fourth = applyLeagueRankAdjustment({
    attackStrength: 1,
    defenseStrength: 1,
    teamRank: 4,
    opponentRank: 17,
    leagueSize: 20,
  });
  const seventeenth = applyLeagueRankAdjustment({
    attackStrength: 1,
    defenseStrength: 1,
    teamRank: 17,
    opponentRank: 4,
    leagueSize: 20,
  });

  assert.ok(fourth.multiplier > 1);
  assert.ok(fourth.multiplier <= 1.08);
  assert.ok(seventeenth.multiplier < 1);
  assert.ok(Math.abs(fourth.multiplier * seventeenth.multiplier - 1) < 0.001);
  assert.ok(fourth.attackStrength > 1);
  assert.ok(fourth.defenseStrength < 1);
});

test('league rank adjustment is neutral when standings are missing or tied', () => {
  for (const input of [
    { attackStrength: 1.2, defenseStrength: 0.9, teamRank: null, opponentRank: 8, leagueSize: 20 },
    { attackStrength: 1.2, defenseStrength: 0.9, teamRank: 8, opponentRank: 8, leagueSize: 20 },
    { attackStrength: 1.2, defenseStrength: 0.9, teamRank: 4, opponentRank: 17, leagueSize: 1 },
  ]) {
    const result = applyLeagueRankAdjustment(input);
    assert.equal(result.multiplier, 1);
    assert.equal(result.attackStrength, 1.2);
    assert.equal(result.defenseStrength, 0.9);
  }
});


test('an unbeaten home season record adds only a small bounded Poisson strength signal', () => {
  const base = {
    last5Matches: [],
    venueMatchesLast5: [],
    seasonOverallSplit: null,
    leagueAvgScoredForVenue: 1.4,
    leagueAvgConcededForVenue: 1.2,
    congestionPenaltyFactor: 1,
    venue: 'home' as const,
  };
  const unbeaten = computeTeamStrengths({
    ...base,
    seasonVenueSplit: {
      played: 8, wins: 5, draws: 3, losses: 0,
      goalsFor: 12, goalsAgainst: 5,
      avgGoalsFor: 1.5, avgGoalsAgainst: 0.625, cleanSheets: 4,
    },
  });
  const withLosses = computeTeamStrengths({
    ...base,
    seasonVenueSplit: {
      played: 8, wins: 4, draws: 2, losses: 2,
      goalsFor: 12, goalsAgainst: 5,
      avgGoalsFor: 1.5, avgGoalsAgainst: 0.625, cleanSheets: 4,
    },
  });

  assert.ok(unbeaten.attackStrength > withLosses.attackStrength);
  assert.ok(unbeaten.defenseStrength < withLosses.defenseStrength);
  assert.ok(unbeaten.attackStrength / withLosses.attackStrength < 1.06);
});

test('season home record note distinguishes a genuine unbeaten record and small samples', () => {
  const makeSplit = (played: number, losses: number) => ({
    played, wins: played - losses, draws: 0, losses,
    goalsFor: played * 2, goalsAgainst: played,
    avgGoalsFor: 2, avgGoalsAgainst: 1, cleanSheets: 0,
  });
  const unbeaten = buildSeasonHomeRecordNote('الفريق', makeSplit(8, 0));
  const small = buildSeasonHomeRecordNote('الفريق', makeSplit(2, 0));

  assert.ok(unbeaten?.includes('لم يُهزم على أرضه هذا الموسم'));
  assert.ok(small?.includes('العينة ما زالت صغيرة'));
  assert.equal(buildSeasonHomeRecordNote('الفريق', null), null);
});

test('Over 2.5 probability uses the combined Poisson goal rate and stays bounded', () => {
  const low = poissonOver25ProbabilityPct(0.7, 0.6);
  const high = poissonOver25ProbabilityPct(2.5, 2.5);
  assert.ok(low >= 0 && low <= 100);
  assert.ok(high > 80, `expected high scoring rates to exceed 80%, got ${high}%`);
  assert.ok(high > low);
  assert.equal(poissonOver25ProbabilityPct(0, 0), 0);
  assert.throws(() => poissonOver25ProbabilityPct(-1, 1));
});


function makeXgStrengthMatch(index: number, xG: number | null, xGA: number | null) {
  return {
    id: `xg-${index}`,
    date: `2026-11-${String(index + 1).padStart(2, '0')}`,
    isHome: index % 2 === 0,
    opponentId: `opponent-${index}`,
    opponentNameEn: `Opponent ${index}`,
    opponentNameAr: `خصم ${index}`,
    opponentLogo: null,
    opponentRank: null,
    opponentPPG: null,
    goalsFor: 1,
    goalsAgainst: 1,
    result: 'D' as const,
    xG,
    xGA,
    shots: null,
    shotsOnTarget: null,
    possession: null,
    redCards: null,
  };
}

test('recency decay is tunable for research while the default remains exactly 0.82', () => {
  const makeMatch = (index: number, goalsFor: number, goalsAgainst: number) => ({
    ...makeXgStrengthMatch(index, null, null),
    goalsFor,
    goalsAgainst,
    result: goalsFor > goalsAgainst ? 'W' as const : goalsFor < goalsAgainst ? 'L' as const : 'D' as const,
  });
  const matches = [
    makeMatch(0, 0, 2),
    makeMatch(1, 1, 1),
    makeMatch(2, 0, 2),
    makeMatch(3, 2, 0),
    makeMatch(4, 3, 0),
  ];
  const input = {
    last5Matches: matches,
    venueMatchesLast5: matches.filter((match) => match.isHome),
    seasonVenueSplit: null,
    seasonOverallSplit: null,
    leagueAvgScoredForVenue: 1.5,
    leagueAvgConcededForVenue: 1.2,
    congestionPenaltyFactor: 1,
    venue: 'home' as const,
  };
  const defaultResult = computeTeamStrengths(input);
  const explicitDefault = computeTeamStrengths({ ...input, recencyDecay: 0.82 });
  const fasterDecay = computeTeamStrengths({ ...input, recencyDecay: 0.65 });
  const slowerDecay = computeTeamStrengths({ ...input, recencyDecay: 0.95 });

  assert.deepEqual(defaultResult, explicitDefault);
  assert.notEqual(fasterDecay.rawAttackStrength, slowerDecay.rawAttackStrength);
  assert.notEqual(fasterDecay.rawDefenseStrength, slowerDecay.rawDefenseStrength);
});

test('recent-season blend weight is tunable while the production default remains 0.40', () => {
  const matches = [
    { ...makeXgStrengthMatch(0, null, null), goalsFor: 0, goalsAgainst: 2, result: 'L' as const },
    { ...makeXgStrengthMatch(1, null, null), goalsFor: 1, goalsAgainst: 1, result: 'D' as const },
    { ...makeXgStrengthMatch(2, null, null), goalsFor: 0, goalsAgainst: 2, result: 'L' as const },
    { ...makeXgStrengthMatch(3, null, null), goalsFor: 3, goalsAgainst: 0, result: 'W' as const },
    { ...makeXgStrengthMatch(4, null, null), goalsFor: 2, goalsAgainst: 0, result: 'W' as const },
  ];
  const input = {
    last5Matches: matches,
    venueMatchesLast5: matches.filter((match) => match.isHome),
    seasonVenueSplit: {
      played: 5, wins: 2, draws: 2, losses: 1,
      goalsFor: 8, goalsAgainst: 6,
      avgGoalsFor: 1.6, avgGoalsAgainst: 1.2, cleanSheets: 2,
    },
    seasonOverallSplit: {
      played: 10, wins: 4, draws: 3, losses: 3,
      goalsFor: 16, goalsAgainst: 14,
      avgGoalsFor: 1.6, avgGoalsAgainst: 1.4, cleanSheets: 3,
    },
    leagueAvgScoredForVenue: 1.5,
    leagueAvgConcededForVenue: 1.2,
    congestionPenaltyFactor: 1,
    venue: 'home' as const,
  };
  const defaultResult = computeTeamStrengths(input);
  const explicitDefault = computeTeamStrengths({ ...input, recentOverallBlendWeight: 0.40 });
  const lowerRecentWeight = computeTeamStrengths({ ...input, recentOverallBlendWeight: 0.25 });
  const higherRecentWeight = computeTeamStrengths({ ...input, recentOverallBlendWeight: 0.55 });

  assert.deepEqual(defaultResult, explicitDefault);
  assert.notEqual(lowerRecentWeight.rawAttackStrength, higherRecentWeight.rawAttackStrength);
  assert.notEqual(lowerRecentWeight.rawDefenseStrength, higherRecentWeight.rawDefenseStrength);
});

test('reliable paired recent xG and xGA gently adjust expected-goal strengths', () => {
  const base = {
    venueMatchesLast5: [],
    seasonVenueSplit: null,
    seasonOverallSplit: null,
    leagueAvgScoredForVenue: 1.5,
    leagueAvgConcededForVenue: 1.2,
    congestionPenaltyFactor: 1,
    venue: 'home' as const,
  };
  const goalsOnly = computeTeamStrengths({
    ...base,
    last5Matches: Array.from({ length: 5 }, (_, i) => makeXgStrengthMatch(i, null, null)),
  });
  const reliableXg = computeTeamStrengths({
    ...base,
    last5Matches: [
      makeXgStrengthMatch(0, 2.0, 0.5),
      makeXgStrengthMatch(1, 2.0, 0.5),
      makeXgStrengthMatch(2, 2.0, 0.5),
      makeXgStrengthMatch(3, null, null),
      makeXgStrengthMatch(4, null, null),
    ],
  });

  assert.ok(reliableXg.rawAttackStrength > goalsOnly.rawAttackStrength);
  assert.ok(reliableXg.rawDefenseStrength < goalsOnly.rawDefenseStrength);
  // The xG signal is deliberately capped at a 25% blend, not allowed to dominate goals.
  assert.ok(reliableXg.rawAttackStrength < 1.0);
});

test('recent xG is ignored when fewer than three paired xG/xGA matches are available', () => {
  const base = {
    venueMatchesLast5: [],
    seasonVenueSplit: null,
    seasonOverallSplit: null,
    leagueAvgScoredForVenue: 1.5,
    leagueAvgConcededForVenue: 1.2,
    congestionPenaltyFactor: 1,
    venue: 'home' as const,
  };
  const goalsOnly = computeTeamStrengths({
    ...base,
    last5Matches: Array.from({ length: 5 }, (_, i) => makeXgStrengthMatch(i, null, null)),
  });
  const sparseXg = computeTeamStrengths({
    ...base,
    last5Matches: [
      makeXgStrengthMatch(0, 2.0, 0.5),
      makeXgStrengthMatch(1, 2.0, 0.5),
      makeXgStrengthMatch(2, null, null),
      makeXgStrengthMatch(3, null, null),
      makeXgStrengthMatch(4, null, null),
    ],
  });

  assert.equal(sparseXg.rawAttackStrength, goalsOnly.rawAttackStrength);
  assert.equal(sparseXg.rawDefenseStrength, goalsOnly.rawDefenseStrength);
});


test('ten-match recency weights give newer results more influence than older results', () => {
  const matches = Array.from({ length: 10 }, (_, index) => ({
    ...makeXgStrengthMatch(index, null, null),
    goalsFor: index === 9 ? 4 : 0,
    goalsAgainst: 0,
    result: index === 9 ? 'W' as const : 'L' as const,
  }));
  const base = {
    last5Matches: matches.slice(-5),
    last10Matches: matches,
    venueMatchesLast5: [],
    venueMatchesLast10: [],
    seasonVenueSplit: null,
    seasonOverallSplit: null,
    leagueAvgScoredForVenue: 1.5,
    leagueAvgConcededForVenue: 1.2,
    congestionPenaltyFactor: 1,
    venue: 'home' as const,
  };
  const weighted = computeTeamStrengths(base);
  const reverse = computeTeamStrengths({
    ...base,
    last10Matches: [...matches].reverse(),
  });
  assert.ok(weighted.rawAttackStrength > reverse.rawAttackStrength);
});

test('confirmed player absence multipliers are capped at ten percent', () => {
  const impact = computePlayerHypotheticalMultipliers({
    impactRole: 'both',
    seasonAttackShare: 0.8,
    seasonDefenseMinuteShare: 0.9,
    recentMatchesAnalyzed: 5,
    recentStartsInLast5: 5,
  });
  assert.ok(impact.attDelta <= 0.10);
  assert.ok(impact.defDelta <= 0.10);
});

test('Poisson keeps raw 1X2 and exact-score probabilities without a win-probability ceiling', () => {
  const matrix = buildUnifiedPoissonMatrix(4.2, 0.25);
  assert.ok(matrix.markets.homeWinProb > 75);
  assert.equal(Number((matrix.markets.homeWinProb + matrix.markets.drawProb + matrix.markets.awayWinProb).toFixed(1)), 100);
  assert.ok(Math.abs(matrix.markets.expectedTotalGoals! - 4.45) < 0.02);
  assert.equal(matrix.topCorrectScores[0].probability, Math.max(...matrix.topCorrectScores.map((score) => score.probability)));
});

test('legacy exceptional-win option cannot reweight the independent Poisson matrix', () => {
  const standard = buildUnifiedPoissonMatrix(4.2, 0.25);
  const legacyOption = buildUnifiedPoissonMatrix(4.2, 0.25, 14, { allowExceptionalWinProbability: true });
  assert.deepEqual(legacyOption, standard);
});

test('Poisson tail grid remains finite when the zero-goal probability underflows', () => {
  const maxGoals = poissonTailSafeMaxGoals(800);
  assert.ok(Number.isSafeInteger(maxGoals));
  assert.ok(maxGoals > 800);
  assert.ok(maxGoals < 1200);
});

test('Poisson tail grid rejects rates too large to represent a safe score ceiling', () => {
  assert.throws(
    () => poissonTailSafeMaxGoals(Number.MAX_SAFE_INTEGER),
    /too large to build a safe score grid/
  );
});

test('Poisson score grid expands with the goal rates instead of imposing a fixed score ceiling', () => {
  const highScoring = buildUnifiedPoissonMatrix(4.2, 4.2);
  assert.ok(highScoring.markets.maxGoalsGrid > 14);
  assert.ok(highScoring.markets.truncationResidualPct < 0.0001);
  assert.ok(Math.abs(highScoring.markets.expectedTotalGoals! - 8.4) < 0.01);
  assert.ok(highScoring.topCorrectScores.some((score) => score.homeGoals >= 4 && score.awayGoals >= 4));
});
