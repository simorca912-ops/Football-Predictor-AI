import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDailyTop4Report,
  chooseDailyHomepageMarkets,
  rankDailyHomepageCandidates,
} from '../src/shared/dailyTop4.ts';
import type { BestBetMarketCandidate } from '../src/shared/types.ts';

function market(
  marketKey: BestBetMarketCandidate['marketKey'],
  poissonProbPct: number,
  available = true
): BestBetMarketCandidate {
  return {
    marketKey,
    marketLabel: marketKey,
    categoryLabel: 'اختبار',
    modelSourceLabel: 'Poisson',
    available,
    unavailableReason: available ? null : 'غير متاح',
    poissonProbPct,
    empiricalProbPct: null,
    historicalHitRatePct: null,
    historicalSampleSize: 0,
    historicalSampleNote: '',
    modelFormAlignmentPct: 0,
    compositeScore: 0,
    keyPlayerSensitivityPct: 0,
    rationale: '',
    whyLowerThanTop: null,
  };
}

test('homepage chooses the highest available Poisson market and a close alternative', () => {
  const result = chooseDailyHomepageMarkets([
    market('home_win', 72),
    market('over_25', 70),
    market('btts_yes', 68, false),
  ]);
  assert.equal(result.primary?.marketKey, 'home_win');
  assert.equal(result.primary?.poissonProbPct, 72);
  assert.equal(result.alternative?.marketKey, 'over_25');
});

test('homepage returns null rather than inventing a probability when no market is available', () => {
  const result = chooseDailyHomepageMarkets([
    market('home_win', 0, false),
    market('over_25', 0, false),
  ]);
  assert.equal(result.primary, null);
  assert.equal(result.alternative, null);
});

test('homepage ranks at most 15 matches and does not filter low data-quality scores', () => {
  const candidates = Array.from({ length: 19 }, (_, index) => ({
    id: index,
    qualityScore: index === 0 ? 0 : 95 - index,
    chosenMarket: market('home_win', 99 - index),
  }));
  const ranked = rankDailyHomepageCandidates(candidates);
  const visible = ranked.slice(0, 15);
  assert.equal(visible.length, 15);
  assert.equal(visible[0].id, 0);
  assert.ok(visible.some((candidate) => candidate.qualityScore === 0));
  assert.ok(visible.every((candidate, index) => index === 0 || visible[index - 1].chosenMarket!.poissonProbPct >= candidate.chosenMarket!.poissonProbPct));
});

test('unavailable fixtures stay visible with weak quality and a null Poisson probability', () => {
  const report = buildDailyTop4Report({
    date: '2026-12-07',
    totalMatchesFound: 1,
    finishedMatchesCount: 0,
    liveMatchesCount: 0,
    unverifiedPreMatchCount: 1,
    upcomingMatchesCount: 1,
    evaluatedMatches: [],
    unavailableMatches: [{
      eventId: 'fixture-no-league',
      date: '2026-12-07T22:00:00.000Z',
      competitionSlug: 'unknown',
      competitionNameEn: 'Unknown competition',
      competitionNameAr: 'مسابقة غير محددة',
      category: 'friendly',
      categoryLabelAr: 'غير محدد',
      homeTeamId: '',
      homeTeamNameEn: 'Youth Home',
      homeTeamNameAr: 'Youth Home',
      homeLogo: null,
      homeScore: null,
      awayTeamId: '',
      awayTeamNameEn: 'Youth Away',
      awayTeamNameAr: 'Youth Away',
      awayLogo: null,
      awayScore: null,
      statusState: 'pre',
      statusText: 'معرّف الدوري غير متاح',
      verifiedTeamsData: false,
    }],
    failedFetchMatches: [],
    finishedOrLiveMatches: [],
    unverifiedPreMatchMatches: [],
  });
  assert.equal(report.selectedMatches.length, 1);
  assert.equal(report.selectedMatches[0].qualityTier, 'ضعيف');
  assert.equal(report.selectedMatches[0].selectedMarketKey, null);
  assert.equal(report.selectedMatches[0].poissonProbPct, null);
  assert.equal(report.selectedMatches[0].lambdaHome, null);
  assert.equal(report.selectedMatches[0].lambdaAway, null);
  assert.equal(report.selectedMatches[0].poissonAudit, null);
  assert.equal(report.selectedMatches[0].canOpenDetailedAnalysis, false);
});

test('daily report returns no more than 15 weak-quality fixtures instead of excluding them', () => {
  const unavailableMatches = Array.from({ length: 19 }, (_, index) => ({
    eventId: `unresolved-${index}`,
    date: '2026-12-07T12:00:00.000Z',
    competitionSlug: 'unknown',
    competitionNameEn: 'Unknown competition',
    competitionNameAr: 'مسابقة غير محددة',
    category: 'friendly' as const,
    categoryLabelAr: 'غير محدد',
    homeTeamId: '',
    homeTeamNameEn: `Home ${index}`,
    homeTeamNameAr: `Home ${index}`,
    homeLogo: null,
    homeScore: null,
    awayTeamId: '',
    awayTeamNameEn: `Away ${index}`,
    awayTeamNameAr: `Away ${index}`,
    awayLogo: null,
    awayScore: null,
    statusState: 'pre' as const,
    statusText: 'معرّف الدوري غير متاح',
    verifiedTeamsData: false,
  }));
  const report = buildDailyTop4Report({
    date: '2026-12-07',
    totalMatchesFound: 19,
    finishedMatchesCount: 0,
    liveMatchesCount: 0,
    unverifiedPreMatchCount: 19,
    upcomingMatchesCount: 19,
    evaluatedMatches: [],
    unavailableMatches,
    failedFetchMatches: [],
    finishedOrLiveMatches: [],
    unverifiedPreMatchMatches: [],
  });
  assert.equal(report.selectedMatches.length, 15);
  assert.ok(report.selectedMatches.every((match) => match.qualityTier === 'ضعيف'));
  assert.ok(report.selectedMatches.every((match) => match.poissonProbPct === null));
});
