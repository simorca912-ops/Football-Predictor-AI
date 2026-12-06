import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQuota20Candidates,
  buildQuota20Report,
  type Quota20Candidate,
  type Quota20OddsQuote,
  type Quota20MarketKey,
} from '../src/shared/quota20.ts';
import type { BettingSlipMatchDiagnostic, DailyMatchItem } from '../src/shared/types.ts';

function match(eventId: string): DailyMatchItem {
  return {
    eventId,
    date: '2026-12-06T18:00:00Z',
    competitionSlug: 'eng.1',
    competitionNameEn: 'Premier League',
    competitionNameAr: 'الدوري الإنجليزي',
    category: 'domestic_league',
    categoryLabelAr: 'دوري',
    homeTeamId: `${eventId}1`,
    homeTeamNameEn: 'Home FC',
    homeTeamNameAr: 'الفريق المحلي',
    homeLogo: null,
    homeScore: null,
    awayTeamId: `${eventId}2`,
    awayTeamNameEn: 'Away FC',
    awayTeamNameAr: 'الفريق الضيف',
    awayLogo: null,
    awayScore: null,
    statusState: 'pre',
    statusText: 'مجدولة',
    verifiedTeamsData: true,
  };
}

function diagnostic(eventId: string, lambdaHome: number, lambdaAway: number): BettingSlipMatchDiagnostic {
  return {
    eventId,
    matchLabel: 'Home FC vs Away FC',
    competitionSlug: 'eng.1',
    status: 'qualified_not_top6',
    lambdaHome,
    lambdaAway,
    allThreeMarketsEvaluated: true,
    homeWinProbPct: 0,
    awayWinProbPct: 0,
    drawProbPct: 0,
    bestWinnerMarketKey: 'home_win',
    bestWinnerProbPct: 0,
    over25ProbPct: 0,
    bttsYesProbPct: 0,
    selectedMarketKey: null,
    selectedMarketLabelAr: null,
    selectedProbPct: null,
    selectionReason: 'test',
  };
}

test('quota 20 creates no more than one Poisson pick for each match', () => {
  const matches = [match('100'), match('101')];
  const diagnostics = [
    diagnostic('100', 3.8, 0.45),
    diagnostic('101', 0.45, 3.8),
  ];
  const candidates = buildQuota20Candidates(diagnostics, matches, 75);
  assert.equal(candidates.length, 2);
  assert.equal(new Set(candidates.map((item) => item.eventId)).size, 2);
  assert.ok(candidates.every((item) => item.poissonProbPct >= 75));
});

test('quota 20 carries factual review context without changing its Poisson probability', () => {
  const homeFacts = {
    teamNameAr: 'المحلي',
    leagueRank: 2,
    leaguePoints: 40,
    recentFormSequence: ['W', 'W', 'D', 'W', 'L'] as ('W' | 'D' | 'L')[],
    recentFormPoints: 10,
    seasonOverall: null,
    seasonHome: null,
    seasonAway: null,
    last5: [],
    confirmedAbsences: [],
    officialLineupConfirmed: false,
  };
  const diagnosticWithFacts = {
    ...diagnostic('205', 3.4, 0.6),
    aiReviewFacts: { home: homeFacts, away: homeFacts, dataQualityScore: 82 },
  };
  const [candidate] = buildQuota20Candidates(
    [diagnosticWithFacts],
    [match('205')],
    75
  );
  assert.equal(candidate.poissonProbPct >= 75, true);
  assert.equal(candidate.aiReviewFacts?.home.leagueRank, 2);
  assert.equal(candidate.aiReviewFacts?.dataQualityScore, 82);
});

test('quota 20 excludes matches without a market at the 75 percent Poisson floor', () => {
  const candidates = buildQuota20Candidates(
    [diagnostic('200', 1.05, 1.05)],
    [match('200')],
    75
  );
  assert.equal(candidates.length, 0);
});

test('quota 20 uses only exact candidate market odds and approaches the target without filler', () => {
  const base = (eventId: string): Omit<Quota20Candidate, 'decimalOdds' | 'bookmakerName'> => ({
    eventId,
    date: '2026-12-06T18:00:00Z',
    competitionNameAr: 'الدوري الإنجليزي',
    competitionNameEn: 'Premier League',
    homeTeamNameAr: 'المحلي',
    homeTeamNameEn: 'Home FC',
    homeLogo: null,
    awayTeamNameAr: 'الضيف',
    awayTeamNameEn: 'Away FC',
    awayLogo: null,
    marketKey: 'home_win',
    marketLabelAr: 'فوز المحلي',
    poissonProbPct: 80,
    lambdaHome: 3,
    lambdaAway: 0.5,
  });
  const candidates = ['a', 'b', 'c', 'd', 'e'].map(base);
  const oddsByEvent = new Map<string, Partial<Record<Quota20MarketKey, Quota20OddsQuote>>>([
    ['a', { home_win: { decimalOdds: 1.8, bookmakerName: 'Book A' } }],
    ['b', { home_win: { decimalOdds: 1.8, bookmakerName: 'Book A' } }],
    ['c', { home_win: { decimalOdds: 1.8, bookmakerName: 'Book A' } }],
    ['d', { home_win: { decimalOdds: 1.8, bookmakerName: 'Book A' } }],
    ['e', { home_win: { decimalOdds: 1.9, bookmakerName: 'Book B' } }],
  ]);
  const report = buildQuota20Report({
    date: '2026-12-06',
    candidates,
    oddsByEvent,
    oddsFetchedAt: '2026-12-06T12:00:00Z',
  });
  assert.equal(report.selectionCount, 5);
  assert.ok(Math.abs(report.totalOdds - 19.94) < 0.02);
  assert.equal(report.targetReached, true);
  assert.equal(report.selections.length, 5);
  assert.equal(report.availableSelections.length, 5);
});

test('available picks stay visible even when their combined odds are far below 20', () => {
  const candidates = ['a', 'b', 'c'].map((eventId) => ({
    eventId,
    date: '2026-12-06T18:00:00Z',
    competitionNameAr: 'الدوري الإنجليزي',
    competitionNameEn: 'Premier League',
    homeTeamNameAr: 'المحلي',
    homeTeamNameEn: 'Home FC',
    homeLogo: null,
    awayTeamNameAr: 'الضيف',
    awayTeamNameEn: 'Away FC',
    awayLogo: null,
    marketKey: 'home_win' as const,
    marketLabelAr: 'فوز المحلي',
    poissonProbPct: 82,
    lambdaHome: 3.2,
    lambdaAway: 0.4,
  }));
  const oddsByEvent = new Map<string, Partial<Record<Quota20MarketKey, Quota20OddsQuote>>>(
    candidates.map((candidate) => [
      candidate.eventId,
      { home_win: { decimalOdds: 1.5, bookmakerName: 'Book A' } },
    ])
  );
  const report = buildQuota20Report({
    date: '2026-12-06',
    candidates,
    oddsByEvent,
    oddsFetchedAt: '2026-12-06T12:00:00Z',
  });
  assert.equal(report.availableSelections.length, 3);
  assert.ok(report.availableSelections.every((pick) => pick.poissonProbPct === 82));
  assert.ok(report.availableSelections.every((pick) => pick.decimalOdds === 1.5));
  assert.ok(report.totalOdds < 20);
});

test('quota 20 skips missing odds rather than inventing a price or adding a weak pick', () => {
  const candidate = {
    eventId: '300',
    date: '2026-12-06T18:00:00Z',
    competitionNameAr: 'الدوري الإنجليزي',
    competitionNameEn: 'Premier League',
    homeTeamNameAr: 'المحلي',
    homeTeamNameEn: 'Home FC',
    homeLogo: null,
    awayTeamNameAr: 'الضيف',
    awayTeamNameEn: 'Away FC',
    awayLogo: null,
    marketKey: 'home_win' as const,
    marketLabelAr: 'فوز المحلي',
    poissonProbPct: 79,
    lambdaHome: 2.8,
    lambdaAway: 0.6,
  };
  const report = buildQuota20Report({
    date: '2026-12-06',
    candidates: [candidate],
    oddsByEvent: new Map(),
    oddsFetchedAt: null,
    oddsUnavailableReason: 'لا توجد كوطات',
  });
  assert.equal(report.selectionCount, 0);
  assert.equal(report.totalOdds, 0);
  assert.equal(report.skippedWithoutOddsCount, 1);
  assert.equal(report.availableSelections.length, 0);
});
