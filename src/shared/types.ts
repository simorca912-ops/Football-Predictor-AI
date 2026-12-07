export type CompetitionCategory =
  | 'all'
  | 'domestic_league'
  | 'domestic_cup'
  | 'continental'
  | 'national_team'
  | 'friendly';

export interface LeagueInfo {
  slug: string;
  nameAr: StringOr<string>;
  nameEn: string;
  countryAr: string;
  category?: Exclude<CompetitionCategory, 'all'>;
  categoryLabelAr?: string;
}

export interface DiscoveredCompetition {
  slug: string;
  nameEn: string;
  nameAr: string;
  countryAr: string;
  category: Exclude<CompetitionCategory, 'all'>;
  categoryLabelAr: string;
  matchesCount: number;
}

export interface DailyMatchItem {
  eventId: string;
  date: string;
  competitionSlug: string;
  competitionNameEn: string;
  competitionNameAr: string;
  category: Exclude<CompetitionCategory, 'all'>;
  categoryLabelAr: string;
  homeTeamId: string;
  homeTeamNameEn: string;
  homeTeamNameAr: string;
  homeLogo: string | null;
  homeScore: string | null;
  awayTeamId: string;
  awayTeamNameEn: string;
  awayTeamNameAr: string;
  awayLogo: string | null;
  awayScore: string | null;
  statusState: 'pre' | 'in' | 'post';
  statusText: string;
  verifiedTeamsData: boolean;
}

export interface DailyMatchesResponse {
  date: string;
  totalMatchesFetched: number;
  discoveredCompetitionsCount: number;
  totalCatalogLeaguesCount: number;
  catalogPagesFetched: number;
  sourceName: string;
  sourceNote: string;
  lastUpdatedAt: string;
  unverifiedItems: Array<{
    eventId: string;
    matchName: string;
    reason: string;
    match?: DailyMatchItem;
  }>;
  competitions: DiscoveredCompetition[];
  matches: DailyMatchItem[];
}

type StringOr<T> = T;

export interface TeamSummary {
  id: string;
  nameEn: string;
  nameAr: string;
  shortName: string;
  abbreviation: string;
  logo: string | null;
  color: string | null;
}

export interface UpcomingFixture {
  id: string;
  date: string;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  homeLogo: string | null;
  awayLogo: string | null;
}

export interface MatchRecord {
  id: string;
  date: string;
  isHome: boolean;
  opponentId: string;
  opponentNameEn: string;
  opponentNameAr: string;
  opponentLogo: string | null;
  opponentRank: number | null;
  opponentPPG: number | null;
  goalsFor: number;
  goalsAgainst: number;
  result: 'W' | 'D' | 'L';
  xG: number | null;
  xGA: number | null;
  shots: number | null;
  shotsOnTarget: number | null;
  possession: number | null;
  redCards: number | null;
  firstHalfGoalsFor?: number | null;
  firstHalfGoalsAgainst?: number | null;
  secondHalfGoalsFor?: number | null;
  secondHalfGoalsAgainst?: number | null;
}

export interface SplitStats {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  avgGoalsFor: number | null;
  avgGoalsAgainst: number | null;
  cleanSheets: number;
}

export interface InjuryOrSuspension {
  playerName: string;
  position: string | null;
  status: string;
  type: 'injury' | 'suspension';
  reason: string | null;
  source: string;
}

export type PlayerAvailabilityStatus =
  | 'confirmed_injury'
  | 'suspended'
  | 'old_injury_unknown'
  | 'returned_to_play'
  | 'available'
  | 'doubtful'
  | 'insufficient_data';

export interface PlayerSourceReport {
  source: string;
  sourceGroup: string;
  sourcePriority: 1 | 2 | 3;
  sourceTierLabel: string;
  sourceTeam: string;
  status: PlayerAvailabilityStatus;
  statusLabel: string;
  reason: string | null;
  publishedAt: string | null;
  updatedAt: string;
  ageInDays: number | null;
  isRecentForMatch: boolean;
  playedAfterReport: boolean;
  evidenceNote: string;
  link?: string | null;
}

export type RecheckOutcome =
  | 'returned_to_match'
  | 'returned_to_training'
  | 'still_unconfirmed'
  | 'not_needed';

export interface VerifiedPlayerStatus {
  playerName: string;
  verifiedTeamName: string;
  position: string | null;
  finalStatus: PlayerAvailabilityStatus;
  finalStatusLabel: string;
  reason: string | null;
  rosterVerified: boolean;
  rosterVerificationNote: string;
  isRecentForMatch: boolean;
  recencyNote: string;
  independentSourceCount: number;
  corroboratedByMultipleSources: boolean;
  recheckOutcome: RecheckOutcome;
  recheckNote: string | null;
  lastAppearanceDate: string | null;
  lastAppearanceRole: 'أساسي' | 'بديل' | null;
  lastLineupDate: string | null;
  lastLineupRole: 'أساسي' | 'بديل مشارك' | 'على الدكة' | null;
  isKeyPlayer: boolean;
  importanceNote: string | null;
  impactRole: 'attack' | 'defense' | 'both' | 'none';
  seasonMinutes: number | null;
  seasonAttackShare: number | null;
  seasonDefenseMinuteShare: number | null;
  recentStartsInLast5: number;
  recentMatchesAnalyzed: number;
  attackDeltaPct: number;
  defenseDeltaPct: number;
  impactFormulaNote: string | null;
  hasConflict: boolean;
  conflictNote: string | null;
  publishedAt: string | null;
  lastUpdated: string;
  sourceReports: PlayerSourceReport[];
}

export interface TeamNewsSnippet {
  headline: string;
  publishedAt: string;
  source: string;
  sourcePriority: 1 | 2 | 3;
  sourceTierLabel: string;
  isWithin7Days: boolean;
  relatedPlayers: string[];
  isInjuryOrAvailabilityRelated: boolean;
  link: string | null;
}

export interface NewlyDiscoveredAbsence {
  playerName: string;
  position: string | null;
  statusLabel: string;
  discoveryOrigin: 'news_7d' | 'multi_source_confirmed' | 'match_suspension';
  reason: string | null;
  source: string;
  sourceTierLabel: string;
  publishedAt: string | null;
  corroboratedBySecondSource: boolean;
  link: string | null;
}

export interface LineupPlayer {
  name: string;
  jersey: string | null;
  position: string | null;
  starter: boolean;
}

export interface TeamLineupInfo {
  formation: string | null;
  starters: LineupPlayer[];
  isOfficialUpcoming: boolean;
  matchDate: string | null;
  source: string;
}

export interface LineupVerification {
  officialConfirmed: boolean;
  verificationLabel: string;
  formation: string | null;
  starters: LineupPlayer[];
  missingPreviousStarters: string[];
  source: string | null;
  publishedAt: string | null;
  previousMatchLineup: TeamLineupInfo | null;
}

export interface AbsenceImpactSummary {
  verified: boolean;
  verificationStatusText: string;
  confirmedOutCount: number;
  suspendedCount: number;
  doubtfulCount: number;
  insufficientDataCount: number;
  oldInjuryUnknownCount: number;
  returnedToPlayCount: number;
  conflictCount: number;
  attackMultiplier: number;
  defenseMultiplier: number;
  summaryText: string;
  calculationMethodTitle: string;
  calculationMethodology: string[];
  keyAbsencesImpactNotes: string[];
}

export interface VerificationSourceCheck {
  name: string;
  status: 'بيانات مسترجعة' | 'متصل بلا نتائج للفريق' | 'غير متوفر' | 'غير مهيأ';
  hasActualResults: boolean;
  articlesFetchedCount: number;
  playerMatchesCount: number;
  updatedAt: string;
  note: string;
}

export type PlayerReadinessCategory =
  | 'injured'
  | 'suspended'
  | 'tactically_omitted'
  | 'substitute'
  | 'available_starter'
  | 'returned_after_absence'
  | 'doubtful'
  | 'no_info';

export type PlayerConfidenceLevel = 'عالٍ' | 'متوسط' | 'منخفض' | 'غير متاح';

export interface PlayerReadinessRow {
  playerName: string;
  position: string | null;
  lastAppearanceDate: string | null;
  lastAppearanceRole: 'أساسي' | 'بديل' | null;
  totalMinutesLast5: number | null;
  minutesMatchesCount: number;
  avgMinutesPerMatch: number | null;
  recentMinutesDeltaNote: string | null;
  startsInLast5: number;
  subAppearancesInLast5: number;
  unusedBenchInLast5: number;
  matchesAnalyzed: number;
  missedLastMatch: boolean;
  returnedAfterAbsence: boolean;
  minutesDroppedNoticeably: boolean;
  inExpectedLineup: boolean;
  expectedLineupBasis: 'official_upcoming' | 'recent_3_lineups' | 'unavailable';
  readinessCategory: PlayerReadinessCategory;
  readinessStatusLabel: string;
  source: string;
  sourceLink: string | null;
  sourceDate: string | null;
  sourceUpdatedAt: string;
  confidenceLevel: PlayerConfidenceLevel;
  confidenceNote: string;
  isKeyPlayer: boolean;
  attackShare: number | null;
  defenseMinuteShare: number | null;
  impactRole: 'attack' | 'defense' | 'both' | 'none';
}

export interface LineupChangesReport {
  expectedLineupIsOfficial: boolean;
  expectedLineupLabel: string;
  expectedLineupUpdatedAt: string;
  actualRecentLineupsCount: number;
  expectedStarters: string[];
  expectedFormation: string | null;
  consistentStarters: Array<{
    playerName: string;
    position: string | null;
    startsInLast3: number;
    totalMinutesLast5: number | null;
    note: string;
    updatedAt: string;
  }>;
  missedLastMatchPlayers: Array<{
    playerName: string;
    position: string | null;
    classification: 'injured' | 'suspended' | 'tactically_omitted' | 'no_info';
    classificationLabel: string;
    note: string;
    updatedAt: string;
  }>;
  minutesDropPlayers: Array<{
    playerName: string;
    position: string | null;
    recentAvgMinutes: number;
    priorAvgMinutes: number;
    totalMinutesLast5: number;
    note: string;
    updatedAt: string;
  }>;
  returnedAfterAbsencePlayers: Array<{
    playerName: string;
    position: string | null;
    lastMatchDate: string;
    lastMatchRole: 'أساسي' | 'بديل';
    missedPriorMatchesCount: number;
    note: string;
    updatedAt: string;
  }>;
  tacticallyOmittedCount: number;
  substituteRoleCount: number;
  injuredCount: number;
  noInfoCount: number;
}

export interface UncertainKeyPlayerScenario {
  playerName: string;
  teamSide: 'home' | 'away';
  teamNameAr: string;
  position: string | null;
  uncertaintyReason: string;
  impactNote: string;
  source: string;
  updatedAt: string;
  withPlayerPoisson: PoissonPrediction;
  withoutPlayerPoisson: PoissonPrediction;
  canMergeScenarios: boolean;
  mergeDecisionNote: string;
}

export interface CongestionMetrics {
  daysSinceLastMatch: number | null;
  restDaysBetweenLastTwo: number | null;
  matchesInLast14Days: number;
  daysToNextMatch: number | null;
  nextMatchDate: string | null;
  level: 'منخفض' | 'متوسط' | 'مرتفع' | 'غير متاح';
  fatigueLabel: string;
}

export interface TeamDetailedAnalysis {
  team: TeamSummary;
  leagueRank: number | null;
  leaguePoints: number | null;
  last5Matches: MatchRecord[];
  last5Overall: SplitStats;
  last5Home: SplitStats;
  last5Away: SplitStats;
  seasonHome: SplitStats | null;
  seasonAway: SplitStats | null;
  seasonOverall: SplitStats | null;
  avgXG: number | null;
  avgXGA: number | null;
  avgShots: number | null;
  avgShotsOnTarget: number | null;
  avgPossession: number | null;
  attackStrength: number;
  defenseStrength: number;
  rawAttackStrength?: number;
  rawDefenseStrength?: number;
  opponentQualityScore: number | null;
  opponentQualityLabel: string;
  recentFormSequence: ('W' | 'D' | 'L')[];
  recentFormPoints: number;
  congestion: CongestionMetrics;
  injuriesAndSuspensions: InjuryOrSuspension[];
  injuriesFeedAvailable: boolean;
  lineup: TeamLineupInfo | null;
  verifiedPlayers: VerifiedPlayerStatus[];
  historicalAndReturnedPlayers: VerifiedPlayerStatus[];
  newlyDiscoveredAbsences: NewlyDiscoveredAbsence[];
  officialLineupVerification: LineupVerification;
  absenceImpact: AbsenceImpactSummary;
  relevantNews: TeamNewsSnippet[];
  fetchedTeamNews: TeamNewsSnippet[];
  fetchedNewsCount: number;
  verificationSourcesChecked: VerificationSourceCheck[];
  playerReadinessTable: PlayerReadinessRow[];
  lineupChangesReport: LineupChangesReport;
  halfTimeStats?: HalfTimeTeamStats | null;
  last10Matches?: MatchRecord[];
  last10Overall?: SplitStats;
  last10Home?: SplitStats;
  last10Away?: SplitStats;
}

export interface HalfTimeTeamStats {
  available: boolean;
  matchesWithHalfData: number;
  totalMatchesChecked: number;
  avg1HGoalsFor: number | null;
  avg1HGoalsAgainst: number | null;
  avg2HGoalsFor: number | null;
  avg2HGoalsAgainst: number | null;
  firstHalfScoringShare: number | null;
  firstHalfScoredInCount: number;
  firstHalfWonCount: number;
  eitherHalfWonCount: number;
  note: string;
}

export type BestBetMarketKey =
  | 'home_win'
  | 'away_win'
  | 'over_15'
  | 'under_15'
  | 'over_25'
  | 'under_25'
  | 'over_35'
  | 'under_35'
  | 'home_score_1plus'
  | 'away_score_1plus'
  | 'btts_yes'
  | 'btts_no'
  | 'home_over_15'
  | 'home_under_15'
  | 'away_over_15'
  | 'away_under_15'
  | 'fh_over_05'
  | 'fh_over_15'
  | 'fh_under_15'
  | 'fh_home_score_1plus'
  | 'fh_away_score_1plus'
  | 'fh_home_more_goals'
  | 'fh_away_more_goals'
  | 'home_win_either_half'
  | 'away_win_either_half';

export type BestBetSupportTier =
  | 'دعم إحصائي قوي'
  | 'دعم إحصائي متوسط'
  | 'دعم إحصائي ضعيف'
  | 'لا يوجد اختيار مناسب';

export interface BestBetMarketCandidate {
  marketKey: BestBetMarketKey;
  marketLabel: string;
  categoryLabel: string;
  modelSourceLabel: string;
  available: boolean;
  unavailableReason: string | null;
  poissonProbPct: number;
  empiricalProbPct: number | null;
  historicalHitRatePct: number | null;
  historicalSampleSize: number;
  historicalSampleNote: string;
  modelFormAlignmentPct: number;
  compositeScore: number;
  keyPlayerSensitivityPct: number;
  rationale: string;
  whyLowerThanTop: string | null;
}

export interface BestBetAlternativePick {
  rank: 2 | 3;
  marketKey: BestBetMarketKey;
  marketLabel: string;
  categoryLabel: string;
  modelSourceLabel: string;
  poissonProbPct: number;
  empiricalProbPct: number | null;
  historicalHitRatePct: number | null;
  historicalSampleSize: number;
  modelFormAlignmentPct: number;
  compositeScore: number;
  whyRankedLower: string;
}

export interface BestBetAnalysis {
  matchTitle: string;
  leagueNameAr: string;
  hasClearBet: boolean;
  haltedByValidation: boolean;
  haltReason: string | null;
  headline: string;
  supportTier: BestBetSupportTier;
  selectedMarketKey: BestBetMarketKey | null;
  selectedMarketLabel: string | null;
  selectedCategoryLabel: string | null;
  modelSourceLabel: string | null;
  poissonProbPct: number | null;
  empiricalProbPct: number | null;
  historicalHitRatePct: number | null;
  historicalSampleSize: number;
  historicalSampleNote: string;
  modelFormAlignmentPct: number | null;
  compositeScore: number | null;
  keyPlayerSensitivityPct: number | null;
  analysisBasisNote: string;
  reasons: string[];
  whyOtherMarketsLower: string[];
  risks: string[];
  noBetReasons: string[];
  unavailableMarketsNote: string[];
  alternatives: BestBetAlternativePick[];
  allAnalyzedMarkets: BestBetMarketCandidate[];
  halfTimeModelInfo: {
    available: boolean;
    lambdaHome1H: number | null;
    lambdaAway1H: number | null;
    lambdaHome2H: number | null;
    lambdaAway2H: number | null;
    note: string;
  };
  generatedAt: string;
}

export interface FullTimeMatrixProbs {
  maxGoalsGrid: number;
  rawMatrixMassPct: number;
  truncationResidualPct: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over15Prob: number;
  under15Prob: number;
  over25Prob: number;
  under25Prob: number;
  over35Prob: number;
  under35Prob: number;
  bttsYesProb: number;
  bttsNoProb: number;
  homeScore1PlusProb: number;
  awayScore1PlusProb: number;
  homeOver15Prob: number;
  homeUnder15Prob: number;
  awayOver15Prob: number;
  awayUnder15Prob: number;
  top5CorrectScoresSumPct: number;
  expectedTotalGoals?: number;
  homeZeroGoalsProb?: number;
  awayZeroGoalsProb?: number;
  winCeilingApplied?: boolean;
  maxWinProbabilityPct?: number;
}

export interface CorrectScorePrediction {
  homeGoals: number;
  awayGoals: number;
  probability: number;
}

export interface PoissonPrediction {
  lambdaHome: number;
  lambdaAway: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over15Prob: number;
  over25Prob: number;
  under35Prob: number;
  bttsYesProb: number;
  bttsNoProb: number;
  topCorrectScores: CorrectScorePrediction[];
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  usedLeagueBaselineFallback: boolean;
  unifiedMarkets?: FullTimeMatrixProbs;
}

export interface RecalculationComparison {
  recalculated: boolean;
  reason: string;
  baselinePoisson: PoissonPrediction;
  adjustedPoisson: PoissonPrediction;
  lambdaHomeDelta: number;
  lambdaAwayDelta: number;
}

export interface OddsComparisonRow {
  marketKey: 'home' | 'draw' | 'away' | 'over25' | 'under25' | 'bttsYes';
  label: string;
  modelProb: number;
  fairOdds?: number | null;
  decimalOdds: number | null;
  impliedProb: number | null;
  edgePct: number | null;
  expectedValuePct: number | null;
  discrepancyWarning?: string | null;
}

export interface OddsVerificationCheck {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface OddsVerificationReport {
  rawOddsDetected: boolean;
  verified: boolean;
  status: 'verified' | 'unverified_mismatch' | 'stale' | 'unavailable';
  statusLabelAr: string;
  bookmakerName: string | null;
  fetchedAt: string | null;
  expectedMatchLabel: string;
  oddsMatchLabel: string | null;
  expectedLeagueSlug: string;
  oddsLeagueLabel: string | null;
  expectedMatchDate: string | null;
  oddsEventDate: string | null;
  overround1X2Pct: number | null;
  overroundOUPct: number | null;
  checks: OddsVerificationCheck[];
  issues: string[];
}

export interface MarketOddsData {
  available: boolean;
  rawOddsDetected?: boolean;
  provider: string | null;
  fetchedAt: string | null;
  upcomingEventId: string | null;
  upcomingEventDate: string | null;
  homeDecimal: number | null;
  drawDecimal: number | null;
  awayDecimal: number | null;
  overUnderLine: number | null;
  overDecimal: number | null;
  underDecimal: number | null;
  comparisons: OddsComparisonRow[];
  verification?: OddsVerificationReport;
}

export interface DataSourceRecord {
  name: string;
  scope: string;
  status: 'بيانات مسترجعة' | 'متصل بلا نتائج' | 'متصل' | 'جزئي' | 'غير متاح';
  articlesCount?: number;
  updatedAt: string;
}

export interface DataQualityCheck {
  key: string;
  label: string;
  available: boolean;
  detail: string;
}

export interface DataQualityReport {
  score: number;
  reliabilityLabel: 'موثوقية عالية' | 'موثوقية متوسطة' | 'موثوقية محدودة';
  cappedByMissingInjuryOrLineup?: boolean;
  capReason?: string | null;
  checks: DataQualityCheck[];
}

export interface ConfidenceDimension {
  score: number;
  label: string;
  detail: string;
}

export interface SeparatedConfidenceReport {
  matchDataQuality: ConfidenceDimension;
  injuryDataQuality: ConfidenceDimension;
  lineupDataQuality: ConfidenceDimension;
  footballMetricsQuality: ConfidenceDimension;
  finalPredictionReliability: ConfidenceDimension;
  explicitDisclaimer: string;
}

export interface ProbabilityValidationCheck {
  key:
    | 'sum_1x2'
    | 'btts_complement'
    | 'over_under_relation'
    | 'team_score_complement'
    | 'expected_goals_sum'
    | 'correct_scores_sum'
    | 'cross_section_consistency'
    | 'odds_independence';
  label: string;
  status: 'passed' | 'warning' | 'failed';
  measuredValue: string;
  expectedRule: string;
  detail: string;
}

export interface ProbabilityValidationReport {
  overallStatus: 'passed' | 'passed_with_warnings' | 'failed';
  haltBestBet: boolean;
  haltReason: string | null;
  tests: ProbabilityValidationCheck[];
  detectedErrors: string[];
  originalVsAdjustedAudit: {
    baselinePoisson: PoissonPrediction;
    adjustedPoisson: PoissonPrediction;
    rawMatrixMassPct: number;
    truncationResidualPct: number;
    absenceAdjustmentApplied: boolean;
  };
  validatedAt: string;
}

export interface InjuryDataQualityFactor {
  key: string;
  label: string;
  met: boolean;
  detail: string;
}

export interface InjuryDataQualityReport {
  score: number;
  levelLabel: 'جودة عالية' | 'جودة متوسطة' | 'جودة منخفضة';
  sourcesWithActualDataCount: number;
  connectedHttpSourcesCount: number;
  news7dChecked: boolean;
  news7dArticlesCount: number;
  freshNews7dCount: number;
  officialLineupsAvailable: boolean;
  confirmedMultiSourceCount: number;
  conflictOrDoubtCount: number;
  oldOrReturnedExcludedCount: number;
  recheckedUnconfirmedCount: number;
  returnedToTrainingOrMatchCount: number;
  summary: string;
  factors: InjuryDataQualityFactor[];
}

export interface MissingDataWarning {
  code: string;
  title: StringOr<string>;
  message: string;
  severity: 'warning' | 'info';
}

export interface BacktestSavedNotice {
  saved: boolean;
  alreadyTracked: boolean;
  eventId: string | null;
  matchDate: string | null;
  note: string;
}

export type BacktestRecordOrigin = 'pre_kickoff_saved' | 'historical_walk_forward';
export type BacktestMatchStatus = 'pending' | 'incomplete' | 'completed';

export interface BacktestActualResult {
  homeGoals: number;
  awayGoals: number;
  totalGoals: number;
  outcome: '1' | 'X' | '2';
  btts: boolean;
  homeFirstHalfGoals?: number | null;
  awayFirstHalfGoals?: number | null;
  homeSecondHalfGoals?: number | null;
  awaySecondHalfGoals?: number | null;
  fetchedAt: string;
  source: string;
}

export interface BacktestBestBetSnapshot {
  hasClearBet: boolean;
  marketKey: BestBetMarketKey | null;
  marketLabel: string;
  supportTier: BestBetSupportTier;
  poissonProbPct: number | null;
  empiricalProbPct: number | null;
  fairOdds: number | null;
  realOdds: number | null;
  expectedValuePct: number | null;
  predictedAt: string;
}

export interface BacktestBestBetEval {
  evaluated: boolean;
  hit: boolean | null;
  brierScore: number | null;
  logLoss: number | null;
  profitUnits: number | null;
  note: string;
}

export interface BacktestSingleModelEval {
  predictedOutcome: '1' | 'X' | '2';
  hit1X2: boolean;
  hitHomeWin: boolean | null;
  hitDraw: boolean | null;
  hitAwayWin: boolean | null;
  hitOver15: boolean;
  hitOver25: boolean;
  hitUnder35: boolean;
  hitBtts: boolean;
  hitTop5Score: boolean;
  brierScore1X2: number;
  logLoss1X2: number;
  brierOver25: number;
  brierBtts: number;
  absErrorHomeGoals: number;
  absErrorAwayGoals: number;
}

export interface BacktestStrengthSnapshot {
  homeAttackStrength: number;
  homeDefenseStrength: number;
  awayAttackStrength: number;
  awayDefenseStrength: number;
  homeSampleMatches: number;
  awaySampleMatches: number;
  homeRank: number | null;
  awayRank: number | null;
  leagueSize: number;
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  usedLeagueBaselineFallback: boolean;
}

export interface BacktestPredictionRecord {
  id: string;
  recordOrigin: BacktestRecordOrigin;
  leagueSlug: string;
  leagueNameAr: string;
  leagueNameEn: string;
  eventId: string;
  matchDate: string;
  predictedAt: string;
  homeTeamId: string;
  homeTeamNameAr: string;
  homeTeamNameEn: string;
  homeLogo: string | null;
  awayTeamId: string;
  awayTeamNameAr: string;
  awayTeamNameEn: string;
  awayLogo: string | null;
  strengthSnapshot?: BacktestStrengthSnapshot | null;
  /** Complete pre-kickoff-only presentation snapshot for rendering the standard analysis UI. */
  historicalSnapshot?: {
    league: LeagueInfo;
    home: TeamDetailedAnalysis;
    away: TeamDetailedAnalysis;
    bestBet: BestBetAnalysis;
    dataQualityScore: number;
  } | null;
  baselinePoisson: PoissonPrediction;
  adjustedPoisson: PoissonPrediction;
  /** Uncalibrated post-absence Poisson snapshot used as the learning baseline. */
  rawAdjustedPoisson?: PoissonPrediction;
  learningCalibration?: { version: 1; homeFactor: number; awayFactor: number; sampleSize: number; appliedAt: string } | null;
  hasAbsenceAdjustment: boolean;
  attackUnreplacedFactor: number;
  defenseUnreplacedFactor: number;
  absenceSummaryNote: string;
  bestBet?: BacktestBestBetSnapshot | null;
  status: BacktestMatchStatus;
  actualResult: BacktestActualResult | null;
  evaluation: {
    baseline: BacktestSingleModelEval;
    adjusted: BacktestSingleModelEval;
    bestBet?: BacktestBestBetEval | null;
  } | null;
}

export interface BacktestLeagueBreakdown {
  leagueSlug: string;
  leagueNameAr: string;
  completedCount: number;
  pendingOrIncompleteCount: number;
  accuracy1X2Pct: number | null;
  over25AccuracyPct: number | null;
  bttsAccuracyPct: number | null;
  avgBrier1X2: number | null;
  avgLogLoss1X2: number | null;
}

export interface BacktestTeamVenueBreakdown {
  teamId: string;
  teamNameAr: string;
  leagueNameAr: string;
  totalCompleted: number;
  homeMatches: number;
  awayMatches: number;
  homeAccuracy1X2Pct: number | null;
  awayAccuracy1X2Pct: number | null;
  homeGoalsMAE: number | null;
  awayGoalsMAE: number | null;
  avgBrierOverall: number | null;
}

export interface BacktestBestBetMarketBreakdown {
  marketKey: BestBetMarketKey;
  marketLabel: string;
  totalSelected: number;
  evaluatedCount: number;
  hits: number;
  misses: number;
  accuracyPct: number | null;
  avgBrier: number | null;
  avgLogLoss: number | null;
  settledWithOddsCount: number;
  roiPct: number | null;
}

export interface BacktestBestBetLeagueBreakdown {
  leagueSlug: string;
  leagueNameAr: string;
  totalSelected: number;
  evaluatedCount: number;
  hits: number;
  misses: number;
  accuracyPct: number | null;
  avgBrier: number | null;
  avgLogLoss: number | null;
  settledWithOddsCount: number;
  roiPct: number | null;
}

export interface BacktestBestBetSummary {
  totalWithBestBet: number;
  clearBetSelectedCount: number;
  noClearBetCount: number;
  evaluatedCount: number;
  hits: number;
  misses: number;
  accuracyPct: number | null;
  avgBrierScore: number | null;
  avgLogLoss: number | null;
  settledWithOddsCount: number;
  roiPct: number | null;
  roiNote: string;
  byMarket: BacktestBestBetMarketBreakdown[];
  byLeague: BacktestBestBetLeagueBreakdown[];
}

export interface BacktestBeforeAfterComparison {
  adjustedCompletedCount: number;
  minSampleRequired: number;
  baselineAccuracy1X2Pct: number | null;
  adjustedAccuracy1X2Pct: number | null;
  baselineAvgBrier: number | null;
  adjustedAvgBrier: number | null;
  brierDelta: number | null;
  baselineAvgLogLoss: number | null;
  adjustedAvgLogLoss: number | null;
  logLossDelta: number | null;
  improvedCount: number;
  worsenedCount: number;
  tiedCount: number;
  pairedTStat: number | null;
  pValue: number | null;
  statisticallySignificant: boolean;
  autoTuneAllowed: boolean;
  currentAttackFactor: number;
  currentDefenseFactor: number;
  governanceMessage: string;
}

export interface BacktestCalibrationBucket {
  lowerBoundPct: number;
  upperBoundPct: number;
  sampleCount: number;
  averagePredictedPct: number | null;
  observedHitPct: number | null;
}

export interface BacktestCalibrationMarket {
  marketKey: 'home_win' | 'draw' | 'away_win' | 'over25' | 'btts';
  labelAr: string;
  buckets: BacktestCalibrationBucket[];
}

export interface BacktestSummaryMetrics {
  totalRecords: number;
  completedCount: number;
  pendingCount: number;
  incompleteCount: number;
  preKickoffCount: number;
  walkForwardCount: number;
  accuracy1X2Pct: number | null;
  winPredictionAccuracyPct: number | null;
  drawPredictionAccuracyPct: number | null;
  homeWinHitPct: number | null;
  awayWinHitPct: number | null;
  over15AccuracyPct: number | null;
  over25AccuracyPct: number | null;
  under35AccuracyPct: number | null;
  bttsAccuracyPct: number | null;
  top5ScoreAccuracyPct: number | null;
  avgBrierScore1X2: number | null;
  avgLogLoss1X2: number | null;
  avgBrierOver25: number | null;
  avgBrierBtts: number | null;
  calibrationByMarket: BacktestCalibrationMarket[];
  homeLambdaMAE: number | null;
  awayLambdaMAE: number | null;
  byLeague: BacktestLeagueBreakdown[];
  byTeam: BacktestTeamVenueBreakdown[];
  beforeVsAfterAbsences: BacktestBeforeAfterComparison;
  bestBetSummary: BacktestBestBetSummary;
  records: BacktestPredictionRecord[];
  lastSyncedAt: string | null;
}

export interface HeadToHeadMatch {
  id: string;
  date: string;
  homeTeamId: string;
  homeTeamNameAr: string;
  awayTeamId: string;
  awayTeamNameAr: string;
  homeGoals: number;
  awayGoals: number;
  totalGoals: number;
  btts: boolean;
}

export interface HeadToHeadSummary {
  matchesCount: number;
  homeWins: number;
  draws: number;
  awayWins: number;
  avgTotalGoals: number | null;
  bttsCount: number;
  matches: HeadToHeadMatch[];
  note: string;
}

export interface AiMarketEvaluation {
  marketKey: BettingSlipMarketKey;
  marketLabelAr: string;
  poissonProbPct: number;
  aiSupportNote: string;
}

export type AiProvider = 'gemini' | 'groq' | 'cloudflare' | 'openrouter';

export interface AiBettingAnalysisReport {
  provider?: AiProvider;
  modelName: string;
  fallbackReason?: string | null;
  generatedAt: string;
  stage1RawAnalysis: {
    homeAttackEvaluation: string;
    homeDefenseEvaluation: string;
    awayAttackEvaluation: string;
    awayDefenseEvaluation: string;
    formAndOpponentQualityAnalysis: string;
    scoringAndConcedingPatterns: string;
    absenceImpactAssessment: string;
    misleadingResultsAndGaps: string;
    teamComparison?: {
      strongerAttackAr: string;
      strongerDefenseAr: string;
      venuePerformanceEdgeAr: string;
      opponentStrengthComparisonAr: string;
      moreLikelyWinnerAr: string;
      expectedGoalsOutlookAr: string;
    };
    estimatedLambdaHome: number;
    estimatedLambdaAway: number;
    dataConfidenceScore: number;
    dataConfidenceLabel: 'عالية' | 'متوسطة' | 'ضعيفة';
    sufficientData: boolean;
  };
  aiPoisson: PoissonPrediction;
  stage2Decision: {
    hasRecommendation: boolean;
    selectedMarketKey: BettingSlipMarketKey | null;
    selectedMarketLabelAr: string | null;
    aiEstimatedProbPct: number | null;
    shortExplanationAr: string;
    detailedReasoningAr: string;
    noBetReasonAr: string | null;
    evaluatedThreeMarkets: AiMarketEvaluation[];
  };
}

export interface PredictionAuditMetadata {
  /** The displayed 1X2 and goal probabilities are calculated by the mathematical Poisson engine. */
  probabilityEngine: 'Poisson';
  /** Describes whether this response was restored or calculated during this request. */
  cacheStatus: 'persistent' | 'saved' | 'refreshed';
  fixtureClassification?: 'official' | 'unofficial';
  officialRecordEligible?: boolean;
  fixtureLabelAr?: string;
}

export interface DixonColesMarketProbabilities {
  home: number; draw: number; away: number;
  o15: number; u15: number; o25: number; u25: number; o35: number; u35: number;
  btts: number; noBtts: number; homeScore: number; awayScore: number;
  homeOver15: number; homeUnder15: number; awayOver15: number; awayUnder15: number;
  hwO25: number; hwU25: number; hwU35: number; awO25: number; awU25: number; awU35: number;
}

export interface DixonColesMarketModel {
  available: boolean;
  rho: number | null;
  sampleSize: number;
  lowScoreSampleSize: number;
  note: string;
  markets: DixonColesMarketProbabilities | null;
  topCorrectScores?: CorrectScorePrediction[] | null;
}

export interface PredictionResponse {
  enhancedMarketModel?: DixonColesMarketModel;
  league: LeagueInfo;
  home: TeamDetailedAnalysis;
  away: TeamDetailedAnalysis;
  poisson: PoissonPrediction;
  recalculation: RecalculationComparison;
  uncertainKeyPlayerScenarios: UncertainKeyPlayerScenario[];
  bestBet: BestBetAnalysis;
  probabilityValidation: ProbabilityValidationReport;
  confidenceBreakdown: SeparatedConfidenceReport;
  dataQuality: DataQualityReport;
  injuryDataQuality: InjuryDataQualityReport;
  warnings: MissingDataWarning[];
  generatedAt: string;
  sourcesUsed: string[];
  sourceRecords: DataSourceRecord[];
  backtestSaved?: BacktestSavedNotice;
  poissonLearning?: { active: boolean; sampleSize: number; homeFactor: number; awayFactor: number; baselineValidationMae: number | null; calibratedValidationMae: number | null; note: string };
  headToHead?: HeadToHeadSummary;
  aiAnalysis?: AiBettingAnalysisReport;
  aiStatus?: HtFtAiStatus;
  analysisAudit?: PredictionAuditMetadata;
}

export interface DailyTop4ScoreBreakdown {
  statsAvailability25: number;
  recentFormAndOpponents15: number;
  attackDefenseClarity15: number;
  injuriesAndLineups15: number;
  homeAwayClarity10: number;
  modelStabilityAndPoisson10: number;
  sourceConsistency10: number;
}

export type DailyTop4QualityTier = 'ممتاز' | 'جيد جداً' | 'جيد' | 'متوسط' | 'ضعيف';

export interface DailyTop4TeamAbsenceSummary {
  teamNameAr: string;
  confirmedOutCount: number;
  confirmedOutNames: string[];
  suspendedCount: number;
  suspendedNames: string[];
  doubtfulOrConflictCount: number;
  doubtfulOrConflictNames: string[];
  missedLastMatchNotInjuredCount: number;
  attackMultiplier: number;
  defenseMultiplier: number;
  officialLineupConfirmed: boolean;
  startersCount: number;
  lineupSource: string | null;
  fetchedNewsArticlesCount: number;
  independentInjurySourcesCount: number;
  independentInjurySourceNames: string[];
}

export interface DailyTop4PoissonAuditSummary {
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  over15Prob: number;
  over25Prob: number;
  under25Prob: number;
  under35Prob: number;
  bttsYesProb: number;
  bttsNoProb: number;
  homeScore1PlusProb: number;
  awayScore1PlusProb: number;
  expectedTotalGoalsMatrix: number;
  expectedTotalGoalsLambdaSum: number;
  allConsistencyChecksPassed: boolean;
}

export interface DailyTop4SelectedMatch {
  rank: number;
  eventId: string;
  date: string;
  competitionSlug: string;
  competitionNameAr: string;
  competitionNameEn: string;
  category: Exclude<CompetitionCategory, 'all'>;
  categoryLabelAr: string;
  homeTeamId: string;
  homeTeamNameAr: string;
  homeTeamNameEn: string;
  homeLogo: string | null;
  awayTeamId: string;
  awayTeamNameAr: string;
  awayTeamNameEn: string;
  awayLogo: string | null;
  matchTitleAr: string;
  qualityScore: number;
  qualityTier: DailyTop4QualityTier;
  scoreBreakdown: DailyTop4ScoreBreakdown;
  selectedMarketKey: BestBetMarketKey | null;
  selectedMarketLabel: string | null;
  selectedCategoryLabel: string | null;
  alternativeMarket: { marketKey: BestBetMarketKey; marketLabel: string; poissonProbPct: number } | null;
  homeVenueSampleSize: number | null;
  awayVenueSampleSize: number | null;
  canOpenDetailedAnalysis: boolean;
  supportTier: BestBetSupportTier;
  poissonProbPct: number | null;
  aiPowered: boolean;
  aiProvider: AiProvider | 'poisson';
  aiModelName: string | null;
  aiShortExplanationAr: string | null;
  aiDetailedReasoningAr: string | null;
  aiDataConfidenceScore: number | null;
  empiricalProbPct: number | null;
  modelFormAlignmentPct: number;
  historicalHitRatePct: number | null;
  historicalSampleSize: number;
  historicalSampleNote: string;
  lambdaHome: number | null;
  lambdaAway: number | null;
  poissonAudit: DailyTop4PoissonAuditSummary | null;
  selectionReasons: string[];
  marketDiversityNote: string | null;
  supportingStats: {
    homeLast5GoalsFor: number;
    homeLast5GoalsAgainst: number;
    awayLast5GoalsFor: number;
    awayLast5GoalsAgainst: number;
    homeAttackStrength: number;
    homeDefenseStrength: number;
    awayAttackStrength: number;
    awayDefenseStrength: number;
    homeOpponentQuality: string;
    awayOpponentQuality: string;
    homeXG: number | null;
    awayXG: number | null;
    homeRank: number | null;
    awayRank: number | null;
    fatigueNote: string;
    motivationNote: string;
  };
  injuryAndLineupSummary: {
    injuryNewsStatus: string;
    lineupStatus: string;
    hasReliableInjurySource: boolean;
    hasOfficialLineups: boolean;
    articlesRetrievedCount: number;
    independentInjurySourcesCount: number;
    independentInjurySourceNames: string[];
    confirmedOutCount: number;
    doubtfulOrConflictCount: number;
    homeAbsences: DailyTop4TeamAbsenceSummary;
    awayAbsences: DailyTop4TeamAbsenceSummary;
    keyAbsencesNotes: string[];
    starterReadinessNote: string;
  };
  risksAndWeaknesses: string[];
  sourcesUsed: string[];
  lastUpdatedAt: string;
  /** Full prediction generated during the daily background pass, reused when the user opens this match. */
  preparedPrediction?: PredictionResponse;
}

export interface DailyTop4ExcludedMatch {
  eventId: string;
  date: string;
  matchTitleAr: string;
  competitionSlug: string;
  competitionNameAr: string;
  statusState: 'pre' | 'in' | 'post';
  exclusionCategory: 'failed_inspection' | 'outside_top4' | 'failed_fetch' | 'finished_or_live' | 'unverified';
  inspectedDeeply: boolean;
  qualityScore: number | null;
  qualityTier: DailyTop4QualityTier | null;
  bestMarketAttempted: string | null;
  poissonProbPct: number | null;
  exclusionReasons: string[];
}

export interface DailyTop4RefreshSummary {
  checkedAt: string;
  firstRefresh: boolean;
  changedMatches: Array<{
    eventId: string;
    matchTitleAr: string;
    changes: string[];
  }>;
  /** Previous best pick details for compact highlighting on the 15-match cards. */
  recommendationChanges?: Array<{
    eventId: string;
    previousMarketLabel: string;
    previousPoissonProbPct: number | null;
    marketChanged: boolean;
    probabilityChanged: boolean;
  }>;
  unchangedCount: number;
  enteredTop15Count: number;
  leftTop15Count: number;
}

export interface DailyTop4Report {
  date: string;
  totalMatchesFound: number;
  finishedMatchesCount: number;
  liveMatchesCount: number;
  unverifiedPreMatchCount: number;
  upcomingMatchesCount: number;
  failedFetchCount: number;
  deeplyInspectedCount: number;
  qualifiedCount: number;
  excludedCount: number;
  runnersUpOutOfTop4Count: number;
  selectedCount: number;
  noQualifiedMessage: string | null;
  selectedMatches: DailyTop4SelectedMatch[];
  closestExcludedRunnersUp: DailyTop4ExcludedMatch[];
  excludedSummaryByReason: Array<{ reason: string; count: number }>;
  allExcludedMatches: DailyTop4ExcludedMatch[];
  failedFetchMatches: DailyTop4ExcludedMatch[];
  finishedOrLiveMatches: DailyTop4ExcludedMatch[];
  methodologyNote: string;
  generatedAt: string;
  refreshSummary?: DailyTop4RefreshSummary;
}

export type BettingSlipMarketKey = BestBetMarketKey;

export interface BettingSlipSelection {
  rank: number;
  eventId: string;
  date: string;
  competitionSlug: string;
  competitionNameAr: string;
  competitionNameEn: string;
  countryAr: string;
  homeTeamId: string;
  homeTeamNameAr: string;
  homeTeamNameEn: string;
  homeLogo: string | null;
  awayTeamId: string;
  awayTeamNameAr: string;
  awayTeamNameEn: string;
  awayLogo: string | null;
  marketKey: BettingSlipMarketKey;
  marketLabelAr: string;
  poissonProbPct: number;
  statisticalSupportScore: number;
  dataQualityScore: number;
  dataConfidenceScore?: number;
  dataConfidenceLabel?: 'عالية' | 'متوسطة' | 'ضعيفة';
  aiPowered?: boolean;
  aiProvider?: AiProvider | 'poisson';
  aiModelName?: string | null;
  shortExplanationAr: string;
  rawDailyMatch: DailyMatchItem;
}

export interface BettingSlipAiReviewTeamFacts {
  teamNameAr: string;
  leagueRank: number | null;
  leaguePoints: number | null;
  recentFormSequence: ('W' | 'D' | 'L')[];
  recentFormPoints: number;
  seasonOverall: SplitStats | null;
  seasonHome: SplitStats | null;
  seasonAway: SplitStats | null;
  last5: Array<{
    date: string;
    opponentNameEn: string;
    opponentRank: number | null;
    isHome: boolean;
    goalsFor: number;
    goalsAgainst: number;
    result: 'W' | 'D' | 'L';
    xG: number | null;
    xGA: number | null;
  }>;
  confirmedAbsences: Array<{
    playerName: string;
    position: string | null;
    status: 'confirmed_injury' | 'suspended';
    isKeyPlayer: boolean;
  }>;
  officialLineupConfirmed: boolean;
}

export interface BettingSlipAiReviewFacts {
  home: BettingSlipAiReviewTeamFacts;
  away: BettingSlipAiReviewTeamFacts;
  dataQualityScore: number;
}

export interface BettingSlipMatchDiagnostic {
  eventId: string;
  matchLabel: string;
  competitionSlug: string;
  status: 'selected' | 'qualified_not_top6' | 'excluded';
  lambdaHome: number;
  lambdaAway: number;
  allThreeMarketsEvaluated: boolean;
  homeWinProbPct: number;
  awayWinProbPct: number;
  drawProbPct: number;
  bestWinnerMarketKey: 'home_win' | 'away_win';
  bestWinnerProbPct: number;
  over25ProbPct: number;
  bttsYesProbPct: number;
  selectedMarketKey: BettingSlipMarketKey | null;
  selectedMarketLabelAr: string | null;
  selectedProbPct: number | null;
  selectionReason: string;
  aiReviewFacts?: BettingSlipAiReviewFacts;
}

export interface BettingSlipGeminiUsage {
  totalCandidateMatches: number;
  cacheHitsCount: number;
  sentInBatchCount: number;
  geminiApiCallsMade: number;
  groqApiCallsMade?: number;
  cloudflareApiCallsMade?: number;
  openrouterApiCallsMade?: number;
  aiProviderUsed?: 'gemini' | 'groq' | 'cloudflare' | 'openrouter' | 'mixed' | 'cache' | 'poisson';
  modelUsed?: string | null;
  fallbackOccurred?: boolean;
  fallbackReason?: string | null;
  callOutcome: 'success' | 'cached_only' | 'failed' | 'skipped_daily_quota' | 'not_needed';
  callMessage: string;
  sessionStats: GeminiUsageSnapshot;
}

export interface BettingSlipReport {
  date: string;
  totalMatchesFound: number;
  finishedOrLiveSkipped: number;
  upcomingAnalyzedCount: number;
  failedFetchCount: number;
  qualifiedCount: number;
  excludedCount: number;
  selectedCount: number;
  selections: BettingSlipSelection[];
  /** Theoretical product of the six selected market probabilities; null for incomplete slips. */
  combinedProbabilityPct?: number | null;
  selectedCount2: number;
  selections2: BettingSlipSelection[];
  /** Theoretical product of the six selected market probabilities; null for incomplete slips. */
  combinedProbabilityPct2?: number | null;
  statusMessage: string;
  exclusionReasonsSummary: Array<{ reason: string; count: number }>;
  methodologyNote: string;
  aiStatus?: HtFtAiStatus;
  geminiUsage?: BettingSlipGeminiUsage;
  generatedAt: string;
  internalDiagnostics: BettingSlipMatchDiagnostic[];
}

export type HtFtOutcomeSymbol = '1' | 'X' | '2';

export type HtFtCode =
  | '1/1'
  | '1/X'
  | '1/2'
  | 'X/1'
  | 'X/X'
  | 'X/2'
  | '2/1'
  | '2/X'
  | '2/2';

export interface HtFtCombinationProb {
  code: HtFtCode;
  htResult: HtFtOutcomeSymbol;
  ftResult: HtFtOutcomeSymbol;
  labelAr: string;
  descriptionAr: string;
  probabilityPct: number;
}

export interface HtFtMatrixSummary {
  lambdaHome1H: number;
  lambdaAway1H: number;
  lambdaHome2H: number;
  lambdaAway2H: number;
  lambdaHomeTotal: number;
  lambdaAwayTotal: number;
  htProbs: {
    homeWin: number;
    draw: number;
    awayWin: number;
  };
  ftProbs: {
    homeWin: number;
    draw: number;
    awayWin: number;
  };
  combinations: HtFtCombinationProb[];
}

export interface HtFtAiAnalysis {
  provider?: AiProvider;
  modelName: string;
  fallbackReason?: string | null;
  generatedAt: string;
  stage1HalfAnalysis: {
    teamStrengthEvaluationAr?: string;
    firstHalfTempoAnalysisAr: string;
    secondHalfDynamicsAnalysisAr: string;
    homeHalfProfileAr: string;
    awayHalfProfileAr: string;
    combinationsAnalysisAr?: string;
    absenceAndCongestionNoteAr: string;
    dataGapsAr: string;
    estimatedLambdaHome1H: number;
    estimatedLambdaAway1H: number;
    estimatedLambdaHome2H: number;
    estimatedLambdaAway2H: number;
    dataConfidenceScore: number;
    dataConfidenceLabel: 'عالية' | 'متوسطة' | 'ضعيفة';
    sufficientData: boolean;
  };
  stage2Decision: {
    hasStrongRecommendation: boolean;
    strongestCode: HtFtCode | null;
    strongestLabelAr: string | null;
    strongestProbPct: number | null;
    shortSummaryAr: string;
    reasoningAr: string;
    noPickReasonAr: string | null;
  };
}

export interface HtFtTeamHalfRecordSummary {
  date: string;
  opponentNameAr: string;
  isHome: boolean;
  goalsFor: number;
  goalsAgainst: number;
  firstHalfGoalsFor: number | null;
  firstHalfGoalsAgainst: number | null;
  secondHalfGoalsFor: number | null;
  secondHalfGoalsAgainst: number | null;
}

export interface HtFtTeamSnapshot {
  team: TeamSummary;
  leagueRank: number | null;
  leaguePoints: number | null;
  last5Overall: SplitStats;
  last10Overall: SplitStats;
  halfTimeStats: HalfTimeTeamStats | null;
  congestion: CongestionMetrics;
  recentHalfRecords: HtFtTeamHalfRecordSummary[];
}

export interface HtFtAiStatus {
  available: boolean;
  provider?: AiProvider | 'poisson';
  modelName?: string | null;
  fallbackOccurred?: boolean;
  fallbackReason?: string | null;
  errorCode?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
  errorMessage: string | null;
}

export type GeminiCallKind =
  | 'batch_slip'
  | 'single_stage1'
  | 'single_stage2'
  | 'htft'
  | 'connection_ping';

export interface GeminiCallLogEntry {
  id: string;
  timestamp: string;
  provider?: AiProvider;
  kind: GeminiCallKind;
  context: string;
  matchCount: number;
  model: string;
  keySource: 'GEMINI_KEY' | 'GEMINI_API_KEY' | 'GROQ_API_KEY' | 'CLOUDFLARE_API_TOKEN' | 'OPENROUTER_API_KEY' | null;
  outcome: 'success' | 'failed' | 'skipped_daily_quota';
  httpStatus: number | null;
  errorCode?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
  errorMessage: string | null;
  fallbackReason?: string | null;
  latencyMs: number;
  cacheHitsSaved?: number;
}

export interface GeminiUsageSnapshot {
  totalApiCalls: number;
  successfulCalls: number;
  failedCalls: number;
  skippedDueToDailyQuota: number;
  cacheHitsSaved: number;
  dailyQuotaBlocked: boolean;
  dailyQuotaBlockedUntil: string | null;
  dailyQuotaErrorMessage: string | null;
  groqConfigured?: boolean;
  groqModel?: string;
  groqTotalApiCalls?: number;
  groqSuccessfulCalls?: number;
  groqFailedCalls?: number;
  groqSkippedDueToQuota?: number;
  groqQuotaBlocked?: boolean;
  groqQuotaBlockedUntil?: string | null;
  groqQuotaErrorMessage?: string | null;
  groqFallbackCount?: number;
  cloudflareConfigured?: boolean;
  cloudflareModel?: string;
  cloudflareTotalApiCalls?: number;
  cloudflareSuccessfulCalls?: number;
  cloudflareFailedCalls?: number;
  cloudflareSkippedDueToQuota?: number;
  cloudflareFallbackCount?: number;
  cloudflareQuotaBlocked?: boolean;
  cloudflareQuotaBlockedUntil?: string | null;
  cloudflareQuotaErrorMessage?: string | null;
  openrouterConfigured?: boolean;
  openrouterModel?: string;
  openrouterTotalApiCalls?: number;
  openrouterSuccessfulCalls?: number;
  openrouterFailedCalls?: number;
  openrouterQuotaBlocked?: boolean;
  openrouterFallbackCount?: number;
  lastFallbackReason?: string | null;
  recentCalls: GeminiCallLogEntry[];
}

export interface GeminiConnectionCheck {
  connected: boolean;
  configured: boolean;
  keySource?: 'GEMINI_KEY' | 'GEMINI_API_KEY' | null;
  model: string;
  groqConfigured?: boolean;
  groqModel?: string;
  groqQuotaBlocked?: boolean;
  cloudflareConfigured?: boolean;
  cloudflareModel?: string;
  latencyMs?: number | null;
  timeoutMs?: number;
  errorCode?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
  errorMessage: string | null;
  checkedAt: string;
  usage?: GeminiUsageSnapshot;
}

export interface GroqConnectionCheck {
  configured: boolean;
  connected: boolean;
  model: string;
  quotaBlocked: boolean;
  latencyMs: number | null;
  errorCode?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
  errorMessage: string | null;
  checkedAt: string;
}

export interface HtFtPredictionResponse {
  league: LeagueInfo;
  matchDate: string | null;
  eventId: string | null;
  home: HtFtTeamSnapshot;
  away: HtFtTeamSnapshot;
  headToHead?: HeadToHeadSummary;
  htFtMatrix: HtFtMatrixSummary;
  aiAnalysis: HtFtAiAnalysis | null;
  aiStatus?: HtFtAiStatus;
  warnings: MissingDataWarning[];
  sourcesUsed: string[];
  generatedAt: string;
}



