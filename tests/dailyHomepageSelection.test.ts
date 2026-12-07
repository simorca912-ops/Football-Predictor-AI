import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
    qualityScore: index === 18 ? 0 : 95 - index,
    chosenMarket: market('home_win', 99 - index),
  }));
  const ranked = rankDailyHomepageCandidates(candidates);
  const visible = ranked.slice(0, 15);
  assert.equal(visible.length, 15);
  assert.equal(visible[0].id, 0);
  assert.ok(visible.some((candidate) => candidate.qualityScore === 0));
  assert.ok(visible.every((candidate, index) => index === 0 || visible[index - 1].chosenMarket!.poissonProbPct >= candidate.chosenMarket!.poissonProbPct));
});
