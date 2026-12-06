import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDeterministicTeamComparison } from '../src/shared/teamComparisonFacts.ts';
import type { TeamDetailedAnalysis } from '../src/shared/types.ts';

function makeTeam(
  name: string,
  attackStrength: number,
  defenseStrength: number,
  overallFor: number,
  overallAgainst: number,
  homeFor: number,
  homeAgainst: number,
  awayFor: number,
  awayAgainst: number,
  opponentQualityScore: number | null
): TeamDetailedAnalysis {
  const split = (avgGoalsFor: number, avgGoalsAgainst: number) => ({
    played: 10,
    wins: 4,
    draws: 3,
    losses: 3,
    goalsFor: avgGoalsFor * 10,
    goalsAgainst: avgGoalsAgainst * 10,
    avgGoalsFor,
    avgGoalsAgainst,
    cleanSheets: 2,
  });
  const empty = split(0, 0);
  return {
    team: { id: name, nameEn: name, nameAr: name, shortName: name, abbreviation: name.slice(0, 3), logo: null, color: null },
    leagueRank: null,
    leaguePoints: null,
    last5Matches: [],
    last5Overall: empty,
    last5Home: empty,
    last5Away: empty,
    seasonHome: split(homeFor, homeAgainst),
    seasonAway: split(awayFor, awayAgainst),
    seasonOverall: split(overallFor, overallAgainst),
    avgXG: null,
    avgXGA: null,
    avgShots: null,
    avgShotsOnTarget: null,
    avgPossession: null,
    attackStrength,
    defenseStrength,
    opponentQualityScore,
    opponentQualityLabel: 'test',
    recentFormSequence: [],
    recentFormPoints: 0,
    congestion: {
      daysSinceLastMatch: null,
      restDaysBetweenLastTwo: null,
      matchesInLast14Days: 0,
      daysToNextMatch: null,
      nextMatchDate: null,
      level: 'غير متاح',
      fatigueLabel: 'غير متاح',
    },
    injuriesAndSuspensions: [],
    injuriesFeedAvailable: false,
    lineup: null,
    verifiedPlayers: [],
    historicalAndReturnedPlayers: [],
    newlyDiscoveredAbsences: [],
    officialLineupVerification: {
      officialConfirmed: false,
      verificationLabel: 'غير متاح',
      formation: null,
      starters: [],
      missingPreviousStarters: [],
      source: null,
      publishedAt: null,
      previousMatchLineup: null,
    },
    absenceImpact: {
      verified: false,
      verificationStatusText: '',
      confirmedOutCount: 0,
      suspendedCount: 0,
      doubtfulCount: 0,
      insufficientDataCount: 0,
      oldInjuryUnknownCount: 0,
      returnedToPlayCount: 0,
      conflictCount: 0,
      attackMultiplier: 1,
      defenseMultiplier: 1,
      summaryText: '',
      calculationMethodTitle: '',
      calculationMethodology: [],
      keyAbsencesImpactNotes: [],
    },
    relevantNews: [],
    fetchedTeamNews: [],
    fetchedNewsCount: 0,
    verificationSourcesChecked: [],
    playerReadinessTable: [],
    lineupChangesReport: {
      expectedLineupIsOfficial: false,
      expectedLineupLabel: '',
      expectedLineupUpdatedAt: '',
      actualRecentLineupsCount: 0,
      expectedStarters: [],
      expectedFormation: null,
      consistentStarters: [],
      missedLastMatchPlayers: [],
      minutesDropPlayers: [],
      returnedAfterAbsencePlayers: [],
      tacticallyOmittedCount: 0,
      substituteRoleCount: 0,
      injuredCount: 0,
      noInfoCount: 0,
    },
  };
}

test('treats lower defensive strength as better and reports actual goals conceded', () => {
  const home = makeTeam('NAC Breda', 1.265, 0.933, 1.8, 1.1, 2.0, 3.2, 1.0, 1.5, 1.51);
  const away = makeTeam('FC Volendam', 0.953, 0.996, 1.2, 1.3, 1.1, 1.4, 1.3, 1.5, 1.45);
  const result = buildDeterministicTeamComparison(home, away, 2.5, 1.5);
  assert.match(result.strongerDefenseAr, /NAC Breda يتفوق/);
  assert.match(result.strongerDefenseAr, /1.10/);
  assert.match(result.venuePerformanceEdgeAr, /3.20/);
  assert.match(result.expectedGoalsOutlookAr, /4.00/);
});

test('flags conflicting defensive strength and goals-conceded evidence instead of choosing a side', () => {
  const home = makeTeam('Home', 1.2, 1.2, 1.5, 0.8, 1.5, 0.8, 1.0, 1.0, 1.4);
  const away = makeTeam('Away', 1.1, 0.9, 1.3, 1.4, 1.2, 1.1, 1.3, 1.4, 1.3);
  const result = buildDeterministicTeamComparison(home, away, 1.4, 1.1);
  assert.match(result.strongerDefenseAr, /متعارضة/);
  assert.match(result.strongerDefenseAr, /لا نحسم الأفضلية/);
});

test('does not invent opponent quality or a winner when data is missing', () => {
  const home = makeTeam('Home', 1, 1, 1.2, 1.1, 1.3, 1.2, 1.0, 1.0, null);
  const away = makeTeam('Away', 1, 1, 1.2, 1.1, 1.3, 1.2, 1.0, 1.0, null);
  const result = buildDeterministicTeamComparison(home, away, 1.2, 1.1);
  assert.match(result.opponentStrengthComparisonAr, /غير متاحة/);
  assert.match(result.moreLikelyWinnerAr, /لا تتوفر/);
});

test('uses baseline Poisson winner probabilities when provided', () => {
  const home = makeTeam('Home', 1.2, 0.9, 1.5, 1.0, 1.5, 1.0, 1.0, 1.2, 1.5);
  const away = makeTeam('Away', 1.0, 1.0, 1.3, 1.2, 1.2, 1.2, 1.2, 1.2, 1.4);
  const result = buildDeterministicTeamComparison(home, away, 1.5, 1.2, { homeWinProb: 52, awayWinProb: 20 });
  assert.match(result.moreLikelyWinnerAr, /Home أقرب للفوز/);
  assert.match(result.moreLikelyWinnerAr, /52\.0%/);
});
