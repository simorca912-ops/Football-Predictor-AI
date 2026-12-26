/**
 * Independent market-engine catalogue.
 *
 * This is metadata only: it does not calculate probabilities, import the
 * production Poisson engine, read odds, or enable live recommendations.
 * Event-stat markets remain unavailable until complete, identity-matched
 * pre-kickoff/historical statistics are supplied by an approved source.
 */

export type MarketInputFamily = 'full_time_score' | 'period_score' | 'event_statistics';
export type MarketAvailability = 'score_derived' | 'period_data_required' | 'event_stats_required';

export interface IndependentMarketDefinition {
  key: string;
  labelAr: string;
  family: MarketInputFamily;
  availability: MarketAvailability;
  legacyUiMarket: boolean;
  researchCandidate: boolean;
  outcome: string;
  complementOf?: string;
}

const legacyMarkets = [
  { key: 'home', labelAr: 'فوز الفريق المحلي', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals > away_goals' },
  { key: 'draw', labelAr: 'التعادل', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals = away_goals' },
  { key: 'away', labelAr: 'فوز الفريق الزائر', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals < away_goals' },
  { key: 'o15', labelAr: 'أكثر من 1.5 هدف', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals >= 2' },
  { key: 'u15', labelAr: 'أقل من 1.5 هدف', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals <= 1', complementOf: 'o15' },
  { key: 'o25', labelAr: 'أكثر من 2.5 هدف', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals >= 3' },
  { key: 'u25', labelAr: 'أقل من 2.5 هدف', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals <= 2', complementOf: 'o25' },
  { key: 'o35', labelAr: 'أكثر من 3.5 هدف', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals >= 4' },
  { key: 'u35', labelAr: 'أقل من 3.5 هدف', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals <= 3', complementOf: 'o35' },
  { key: 'btts', labelAr: 'الفريقان يسجلان', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals >= 1 and away_goals >= 1' },
  { key: 'nobtts', labelAr: 'الفريقان لا يسجلان معاً', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals = 0 or away_goals = 0', complementOf: 'btts' },
  { key: 'hw-o25', labelAr: 'فوز المحلي وأكثر من 2.5', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals > away_goals and total_goals >= 3' },
  { key: 'hw-u25', labelAr: 'فوز المحلي وأقل من 2.5', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals > away_goals and total_goals <= 2' },
  { key: 'hw-u35', labelAr: 'فوز المحلي وأقل من 3.5', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals > away_goals and total_goals <= 3' },
  { key: 'aw-o25', labelAr: 'فوز الزائر وأكثر من 2.5', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals > home_goals and total_goals >= 3' },
  { key: 'aw-u25', labelAr: 'فوز الزائر وأقل من 2.5', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals > home_goals and total_goals <= 2' },
  { key: 'aw-u35', labelAr: 'فوز الزائر وأقل من 3.5', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals > home_goals and total_goals <= 3' },
  { key: 'fh-o05', labelAr: 'أكثر من 0.5 هدف في الفترة الأولى', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals >= 1' },
  { key: 'fh-u05', labelAr: 'أقل من 0.5 هدف في الفترة الأولى', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals = 0', complementOf: 'fh-o05' },
  { key: 'fh-o15', labelAr: 'أكثر من 1.5 هدف في الفترة الأولى', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals >= 2' },
  { key: 'fh-u15', labelAr: 'أقل من 1.5 هدف في الفترة الأولى', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals <= 1', complementOf: 'fh-o15' },
  { key: 'fh-either-score', labelAr: 'أي فريق يسجل في الفترة الأولى', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals >= 1' },
  { key: 'sh-o05', labelAr: 'أكثر من 0.5 هدف في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_total_goals >= 1' },
  { key: 'sh-u05', labelAr: 'أقل من 0.5 هدف في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_total_goals = 0', complementOf: 'sh-o05' },
  { key: 'sh-o15', labelAr: 'أكثر من 1.5 هدف في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_total_goals >= 2' },
  { key: 'sh-u15', labelAr: 'أقل من 1.5 هدف في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_total_goals <= 1', complementOf: 'sh-o15' },
  { key: 'sh-either-score', labelAr: 'أي فريق يسجل في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_total_goals >= 1' },
  { key: 'fh-home-score', labelAr: 'المحلي يسجل في الفترة الأولى', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals >= 1' },
  { key: 'fh-away-score', labelAr: 'الزائر يسجل في الفترة الأولى', family: 'period_score', availability: 'period_data_required', outcome: 'period1_away_goals >= 1' },
  { key: 'home-both-halves-yes', labelAr: 'المحلي يسجل في الفترتين', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals >= 1 and period2_home_goals >= 1' },
  { key: 'home-both-halves-no', labelAr: 'المحلي لا يسجل في الفترتين معاً', family: 'period_score', availability: 'period_data_required', outcome: 'not (period1_home_goals >= 1 and period2_home_goals >= 1)', complementOf: 'home-both-halves-yes' },
  { key: 'away-both-halves-yes', labelAr: 'الزائر يسجل في الفترتين', family: 'period_score', availability: 'period_data_required', outcome: 'period1_away_goals >= 1 and period2_away_goals >= 1' },
  { key: 'away-both-halves-no', labelAr: 'الزائر لا يسجل في الفترتين معاً', family: 'period_score', availability: 'period_data_required', outcome: 'not (period1_away_goals >= 1 and period2_away_goals >= 1)', complementOf: 'away-both-halves-yes' },
  { key: 'home-win-either-half-yes', labelAr: 'المحلي يفوز بإحدى الفترتين على الأقل', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals > period1_away_goals or period2_home_goals > period2_away_goals' },
  { key: 'home-win-either-half-no', labelAr: 'المحلي لا يفوز في أي فترة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals <= period1_away_goals and period2_home_goals <= period2_away_goals', complementOf: 'home-win-either-half-yes' },
  { key: 'away-win-either-half-yes', labelAr: 'الزائر يفوز بإحدى الفترتين على الأقل', family: 'period_score', availability: 'period_data_required', outcome: 'period1_away_goals > period1_home_goals or period2_away_goals > period2_home_goals' },
  { key: 'away-win-either-half-no', labelAr: 'الزائر لا يفوز في أي فترة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_away_goals <= period1_home_goals and period2_away_goals <= period2_home_goals', complementOf: 'away-win-either-half-yes' },
  { key: 'home-second-score-yes', labelAr: 'المحلي يسجل في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_home_goals >= 1' },
  { key: 'home-second-score-no', labelAr: 'المحلي لا يسجل في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_home_goals = 0', complementOf: 'home-second-score-yes' },
  { key: 'away-second-score-yes', labelAr: 'الزائر يسجل في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_away_goals >= 1' },
  { key: 'away-second-score-no', labelAr: 'الزائر لا يسجل في الفترة الثانية', family: 'period_score', availability: 'period_data_required', outcome: 'period2_away_goals = 0', complementOf: 'away-second-score-yes' },
] as const;

const researchMarkets = [
  { key: 'ft_over_1_5', labelAr: 'أكثر من 1.5 هدف (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals >= 2' },
  { key: 'ft_over_2_5', labelAr: 'أكثر من 2.5 هدف (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals >= 3' },
  { key: 'btts_yes', labelAr: 'الفريقان يسجلان (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals >= 1 and away_goals >= 1' },
  { key: 'btts_no', labelAr: 'الفريقان لا يسجلان (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals = 0 or away_goals = 0' },
  { key: 'ft_over_3_5', labelAr: 'أكثر من 3.5 هدف (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'total_goals >= 4' },
  { key: 'home_team_over_0_5', labelAr: 'المحلي يسجل هدفاً على الأقل', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals >= 1' },
  { key: 'home_team_over_1_5', labelAr: 'المحلي يسجل هدفين على الأقل', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals >= 2' },
  { key: 'away_team_over_0_5', labelAr: 'الزائر يسجل هدفاً على الأقل', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals >= 1' },
  { key: 'away_team_over_1_5', labelAr: 'الزائر يسجل هدفين على الأقل', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals >= 2' },
  { key: 'home_clean_sheet', labelAr: 'المحلي يحافظ على نظافة شباكه', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals = 0' },
  { key: 'away_clean_sheet', labelAr: 'الزائر يحافظ على نظافة شباكه', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals = 0' },
  { key: 'home_win_to_nil', labelAr: 'فوز المحلي دون استقبال أهداف', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals > away_goals and away_goals = 0' },
  { key: 'away_win_to_nil', labelAr: 'فوز الزائر دون استقبال أهداف', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals > home_goals and home_goals = 0' },
  { key: 'ft_home_win', labelAr: 'فوز المحلي (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals > away_goals' },
  { key: 'ft_draw', labelAr: 'التعادل (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'home_goals = away_goals' },
  { key: 'ft_away_win', labelAr: 'فوز الزائر (سوق البحث)', family: 'full_time_score', availability: 'score_derived', outcome: 'away_goals > home_goals' },
  { key: 'ht_over_0_5', labelAr: 'أكثر من 0.5 هدف في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals >= 1' },
  { key: 'ht_over_1_5', labelAr: 'أكثر من 1.5 هدف في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals >= 2' },
  { key: 'ht_over_2_5', labelAr: 'أكثر من 2.5 هدف في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_total_goals >= 3' },
  { key: 'ht_home_score', labelAr: 'المحلي يسجل في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals >= 1' },
  { key: 'ht_away_score', labelAr: 'الزائر يسجل في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_away_goals >= 1' },
  { key: 'ht_home_win', labelAr: 'فوز المحلي في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals > period1_away_goals' },
  { key: 'ht_draw', labelAr: 'التعادل في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals = period1_away_goals' },
  { key: 'ht_away_win', labelAr: 'فوز الزائر في الفترة الأولى المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period1_away_goals > period1_home_goals' },
  { key: 'sh_over_0_5', labelAr: 'أكثر من 0.5 هدف في الفترة الثانية المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period2_total_goals >= 1' },
  { key: 'sh_over_1_5', labelAr: 'أكثر من 1.5 هدف في الفترة الثانية المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period2_total_goals >= 2' },
  { key: 'sh_home_score', labelAr: 'المحلي يسجل في الفترة الثانية المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period2_home_goals >= 1' },
  { key: 'sh_away_score', labelAr: 'الزائر يسجل في الفترة الثانية المؤكدة', family: 'period_score', availability: 'period_data_required', outcome: 'period2_away_goals >= 1' },
  { key: 'home_both_halves', labelAr: 'المحلي يسجل في الفترتين المؤكدتين', family: 'period_score', availability: 'period_data_required', outcome: 'period1_home_goals >= 1 and period2_home_goals >= 1' },
  { key: 'away_both_halves', labelAr: 'الزائر يسجل في الفترتين المؤكدتين', family: 'period_score', availability: 'period_data_required', outcome: 'period1_away_goals >= 1 and period2_away_goals >= 1' },
] as const;

const eventStatMarkets = [
  ...[7.5, 8.5, 9.5, 10.5, 11.5, 12.5].flatMap((line) => [
    { key: `corners_over_${String(line).replace('.', '_')}`, labelAr: `أكثر من ${line} ركنية`, outcome: `total_corners > ${line}` },
    { key: `corners_under_${String(line).replace('.', '_')}`, labelAr: `أقل من ${line} ركنية`, outcome: `total_corners < ${line}` },
  ]),
  ...[1.5, 2.5, 3.5, 4.5, 5.5, 6.5].flatMap((line) => [
    { key: `yellow_cards_over_${String(line).replace('.', '_')}`, labelAr: `أكثر من ${line} بطاقة صفراء`, outcome: `total_yellow_cards > ${line}` },
    { key: `yellow_cards_under_${String(line).replace('.', '_')}`, labelAr: `أقل من ${line} بطاقة صفراء`, outcome: `total_yellow_cards < ${line}` },
  ]),
].map((market) => ({
  ...market,
  family: 'event_statistics' as const,
  availability: 'event_stats_required' as const,
  legacyUiMarket: false,
}));

export const INDEPENDENT_MARKET_CATALOG: readonly IndependentMarketDefinition[] = [
  ...legacyMarkets.map((market) => ({ ...market, legacyUiMarket: true, researchCandidate: false })),
  ...researchMarkets.map((market) => ({ ...market, legacyUiMarket: false, researchCandidate: true })),
  ...eventStatMarkets.map((market) => ({ ...market, researchCandidate: true })),
];

export const LEGACY_MARKET_CATALOG = INDEPENDENT_MARKET_CATALOG.filter((market) => market.legacyUiMarket);
export const RESEARCH_MARKET_CATALOG = INDEPENDENT_MARKET_CATALOG.filter((market) => market.researchCandidate);
export const EVENT_STAT_MARKET_CATALOG = INDEPENDENT_MARKET_CATALOG.filter((market) => market.family === 'event_statistics');

export function getMarketsByFamily(family: MarketInputFamily): readonly IndependentMarketDefinition[] {
  return INDEPENDENT_MARKET_CATALOG.filter((market) => market.family === family);
}

export function isMarketInputAvailable(
  market: IndependentMarketDefinition,
  inputAvailability: { fullTimeScore: boolean; verifiedPeriodScore: boolean; completeEventStatistics: boolean },
): boolean {
  if (market.availability === 'score_derived') return inputAvailability.fullTimeScore;
  if (market.availability === 'period_data_required') return inputAvailability.verifiedPeriodScore;
  return inputAvailability.completeEventStatistics;
}
