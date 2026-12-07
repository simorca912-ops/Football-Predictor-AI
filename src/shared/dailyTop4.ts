import { buildSeasonHomeRecordNote, buildUnifiedPoissonMatrix, poissonPmf } from './poisson.ts';
import type {
  BestBetMarketCandidate,
  BestBetMarketKey,
  DailyMatchItem,
  DailyTop4ExcludedMatch,
  DailyTop4PoissonAuditSummary,
  DailyTop4QualityTier,
  DailyTop4Report,
  DailyTop4ScoreBreakdown,
  DailyTop4SelectedMatch,
  DailyTop4TeamAbsenceSummary,
  PredictionResponse,
  TeamDetailedAnalysis,
} from './types.ts';

export function chooseDailyHomepageMarkets(markets: BestBetMarketCandidate[]): {
  primary: BestBetMarketCandidate | null;
  alternative: BestBetMarketCandidate | null;
} {
  const available = markets.filter((m) => m.available && Number.isFinite(m.poissonProbPct)).slice().sort((a,b) => b.poissonProbPct-a.poissonProbPct);
  const primary = available[0] ?? null;
  const second = available[1] ?? null;
  return { primary, alternative: primary && second && primary.poissonProbPct-second.poissonProbPct<=3 ? second : null };
}
export function rankDailyHomepageCandidates<T extends { chosenMarket: BestBetMarketCandidate | null; qualityScore: number }>(items:T[]):T[] {
  return items.slice().sort((a,b)=>{
    const gap=(b.chosenMarket?.poissonProbPct ?? -1)-(a.chosenMarket?.poissonProbPct ?? -1);
    if(gap!==0)return gap;
    if(b.qualityScore!==a.qualityScore)return b.qualityScore-a.qualityScore;
    return (b.chosenMarket?.compositeScore ?? 0)-(a.chosenMarket?.compositeScore ?? 0);
  });
}
export const MIN_DAILY_TOP4_QUALITY_SCORE = 65;
export const MIN_POISSON_PROB_FOR_TOP4 = 54;
export const MIN_ALIGNMENT_FOR_TOP4 = 60;
export const MAX_DAILY_SELECTED_MATCHES = 15;

export interface DailyTop4EvaluatedInput {
  match: DailyMatchItem;
  prediction: PredictionResponse;
}

export interface DailyTop4QualifiedCandidate {
  match: DailyMatchItem;
  prediction: PredictionResponse;
  qualityScore: number;
  qualityTier: DailyTop4QualityTier;
  scoreBreakdown: DailyTop4ScoreBreakdown;
  fatigueNote: string;
  motivationNote: string;
  injuryNewsStatus: string;
  lineupStatus: string;
  hasReliableInjurySource: boolean;
  hasOfficialLineups: boolean;
  articlesRetrievedCount: number;
  independentInjurySourcesCount: number;
  independentInjurySourceNames: string[];
  homeAbsences: DailyTop4TeamAbsenceSummary;
  awayAbsences: DailyTop4TeamAbsenceSummary;
  poissonAudit: DailyTop4PoissonAuditSummary;
  risksAndWeaknesses: string[];
  selectionReasons: string[];
  chosenMarket: BestBetMarketCandidate | null;
  alternativeMarket: BestBetMarketCandidate | null;
  homeVenueSampleSize: number | null;
  awayVenueSampleSize: number | null;
}

function getMarketFamily(key: BestBetMarketKey): string {
  if (key === 'home_win' || key === 'away_win') return '1x2';
  if (key === 'btts_yes' || key === 'btts_no') return 'btts';
  if (key.startsWith('fh_') || key.endsWith('_either_half')) return 'half_time';
  if (key === 'home_score_1plus' || key.startsWith('home_over_') || key.startsWith('home_under_')) {
    return 'home_goals';
  }
  if (key === 'away_score_1plus' || key.startsWith('away_over_') || key.startsWith('away_under_')) {
    return 'away_goals';
  }
  return 'total_goals';
}

function getIndependentInjurySourceNames(team: TeamDetailedAnalysis): string[] {
  const names = new Set<string>();
  for (const s of team.verificationSourcesChecked ?? []) {
    if (!s.hasActualResults) continue;
    // Exclude roster-only and lineup-only checks — only count actual injury feeds or team news sources
    if (
      s.name === 'ESPN Current Season Roster' ||
      s.name === 'التشكيلة الرسمية للمباراة القادمة'
    ) {
      continue;
    }
    names.add(s.name);
  }
  return Array.from(names);
}

export function buildTeamAbsenceSummary(team: TeamDetailedAnalysis): {
  summary: DailyTop4TeamAbsenceSummary;
  consistencyErrors: string[];
} {
  const verified = team.verifiedPlayers ?? [];
  const confirmedOutNames = verified
    .filter((p) => p.finalStatus === 'confirmed_injury')
    .map((p) => p.playerName);
  const suspendedNames = verified
    .filter((p) => p.finalStatus === 'suspended')
    .map((p) => p.playerName);

  const doubtfulSeen = new Set<string>();
  const doubtfulOrConflictNames: string[] = [];
  for (const p of verified) {
    if (p.finalStatus === 'doubtful' || p.hasConflict) {
      const k = p.playerName.toLowerCase();
      if (!doubtfulSeen.has(k)) {
        doubtfulSeen.add(k);
        doubtfulOrConflictNames.push(p.playerName);
      }
    }
  }

  const consistencyErrors: string[] = [];
  if (confirmedOutNames.length !== team.absenceImpact.confirmedOutCount) {
    consistencyErrors.push(
      `عدم تطابق عدد المصابين (${team.absenceImpact.confirmedOutCount}) مع قائمة الأسماء (${confirmedOutNames.length}) لفريق ${team.team.nameAr}`
    );
  }
  if (suspendedNames.length !== team.absenceImpact.suspendedCount) {
    consistencyErrors.push(
      `عدم تطابق عدد الموقوفين (${team.absenceImpact.suspendedCount}) مع قائمة الأسماء (${suspendedNames.length}) لفريق ${team.team.nameAr}`
    );
  }

  const independentInjurySourceNames = getIndependentInjurySourceNames(team);
  const officialConfirmed =
    team.officialLineupVerification.officialConfirmed &&
    team.officialLineupVerification.starters.length >= 11;

  const missedLastMatchNotInjuredCount =
    (team.lineupChangesReport?.tacticallyOmittedCount ?? 0) +
    (team.lineupChangesReport?.noInfoCount ?? 0);

  return {
    summary: {
      teamNameAr: team.team.nameAr,
      confirmedOutCount: confirmedOutNames.length,
      confirmedOutNames,
      suspendedCount: suspendedNames.length,
      suspendedNames,
      doubtfulOrConflictCount: doubtfulOrConflictNames.length,
      doubtfulOrConflictNames,
      missedLastMatchNotInjuredCount,
      attackMultiplier: team.absenceImpact.attackMultiplier,
      defenseMultiplier: team.absenceImpact.defenseMultiplier,
      officialLineupConfirmed: officialConfirmed,
      startersCount: officialConfirmed ? team.officialLineupVerification.starters.length : 0,
      lineupSource: officialConfirmed ? team.officialLineupVerification.source : null,
      fetchedNewsArticlesCount: team.fetchedNewsCount,
      independentInjurySourcesCount: independentInjurySourceNames.length,
      independentInjurySourceNames,
    },
    consistencyErrors,
  };
}

export function verifyMatchPoissonAudit(prediction: PredictionResponse): {
  audit: DailyTop4PoissonAuditSummary;
  errors: string[];
} {
  const { poisson, bestBet, probabilityValidation } = prediction;
  const ft =
    poisson.unifiedMarkets ??
    buildUnifiedPoissonMatrix(poisson.lambdaHome, poisson.lambdaAway, 14).markets;

  const errors: string[] = [];

  // 1. 1X2 sum == 100 (±0.3)
  const sum1X2 = Number((ft.homeWinProb + ft.drawProb + ft.awayWinProb).toFixed(1));
  if (Math.abs(sum1X2 - 100) > 0.3) {
    errors.push(`مجموع 1X2 = ${sum1X2}% لا يساوي 100%`);
  }

  // 2. BTTS sum == 100 (±0.3)
  const sumBtts = Number((ft.bttsYesProb + ft.bttsNoProb).toFixed(1));
  if (Math.abs(sumBtts - 100) > 0.3) {
    errors.push(`مجموع BTTS = ${sumBtts}% لا يساوي 100%`);
  }

  // 3. Over/Under complements & monotonicity
  const sum15 = Number((ft.over15Prob + ft.under15Prob).toFixed(1));
  const sum25 = Number((ft.over25Prob + ft.under25Prob).toFixed(1));
  const sum35 = Number((ft.over35Prob + ft.under35Prob).toFixed(1));
  if (
    Math.abs(sum15 - 100) > 0.3 ||
    Math.abs(sum25 - 100) > 0.3 ||
    Math.abs(sum35 - 100) > 0.3 ||
    ft.over15Prob < ft.over25Prob ||
    ft.over25Prob < ft.over35Prob
  ) {
    errors.push('اختلال تكامل أو تدرج خطوط Over/Under');
  }

  // 4. Team 1+ === 1 - P(0)
  const homeZero =
    ft.homeZeroGoalsProb ?? Number((poissonPmf(0, poisson.lambdaHome) * 100).toFixed(1));
  const awayZero =
    ft.awayZeroGoalsProb ?? Number((poissonPmf(0, poisson.lambdaAway) * 100).toFixed(1));
  if (
    Math.abs(ft.homeScore1PlusProb - (100 - homeZero)) > 0.3 ||
    Math.abs(ft.awayScore1PlusProb - (100 - awayZero)) > 0.3
  ) {
    errors.push('تعارض احتمال تسجيل الفريق 1+ مع مكمل P(0)');
  }

  // 5. Matrix expected total goals === lambdaHome + lambdaAway
  const lambdaSum = Number((poisson.lambdaHome + poisson.lambdaAway).toFixed(2));
  const matrixExp = ft.expectedTotalGoals ?? lambdaSum;
  if (!ft.winCeilingApplied && Math.abs(matrixExp - lambdaSum) > 0.05) {
    errors.push(`فارق بين متوسط أهداف المصفوفة (${matrixExp}) ومجموع λ (${lambdaSum})`);
  }

  // 6. Selected BestBet market probability matches Poisson & BestBet candidate strictly
  if (bestBet.hasClearBet && bestBet.selectedMarketKey && bestBet.poissonProbPct !== null) {
    const matchedCand = bestBet.allAnalyzedMarkets.find(
      (c) => c.marketKey === bestBet.selectedMarketKey
    );
    if (!matchedCand || Math.abs(matchedCand.poissonProbPct - bestBet.poissonProbPct) > 0.05) {
      errors.push('عدم تطابق احتمال السوق المختار بين Best Bet AI وقائمة الأسواق');
    }

    const ftLookup: Partial<Record<BestBetMarketKey, number>> = {
      home_win: ft.homeWinProb,
      away_win: ft.awayWinProb,
      over_15: ft.over15Prob,
      under_15: ft.under15Prob,
      over_25: ft.over25Prob,
      under_25: ft.under25Prob,
      over_35: ft.over35Prob,
      under_35: ft.under35Prob,
      home_score_1plus: ft.homeScore1PlusProb,
      away_score_1plus: ft.awayScore1PlusProb,
      btts_yes: ft.bttsYesProb,
      btts_no: ft.bttsNoProb,
      home_over_15: ft.homeOver15Prob,
      home_under_15: ft.homeUnder15Prob,
      away_over_15: ft.awayOver15Prob,
      away_under_15: ft.awayUnder15Prob,
    };
    const ftProb = ftLookup[bestBet.selectedMarketKey];
    if (ftProb !== undefined && Math.abs(ftProb - bestBet.poissonProbPct) > 0.05) {
      errors.push(
        `تضارب احتمال ${bestBet.selectedMarketKey}: المصفوفة=${ftProb}% مقابل BestBet=${bestBet.poissonProbPct}%`
      );
    }
  }

  if (probabilityValidation.haltBestBet || probabilityValidation.overallStatus === 'failed') {
    errors.push(
      probabilityValidation.haltReason || 'فشل اختبار التحقق الرياضي الشامل في النموذج'
    );
  }

  return {
    audit: {
      homeWinProb: ft.homeWinProb,
      drawProb: ft.drawProb,
      awayWinProb: ft.awayWinProb,
      over15Prob: ft.over15Prob,
      over25Prob: ft.over25Prob,
      under25Prob: ft.under25Prob,
      under35Prob: ft.under35Prob,
      bttsYesProb: ft.bttsYesProb,
      bttsNoProb: ft.bttsNoProb,
      homeScore1PlusProb: ft.homeScore1PlusProb,
      awayScore1PlusProb: ft.awayScore1PlusProb,
      expectedTotalGoalsMatrix: matrixExp,
      expectedTotalGoalsLambdaSum: lambdaSum,
      allConsistencyChecksPassed: errors.length === 0,
    },
    errors,
  };
}

function buildMotivationNote(
  match: DailyMatchItem,
  home: TeamDetailedAnalysis,
  away: TeamDetailedAnalysis
): string {
  if (match.category === 'friendly') {
    return 'مباراة ودية — الدافع التنافسي أقل استقراراً وقد تشهد تدوير تشكيلات واسعاً.';
  }
  if (match.category === 'domestic_cup') {
    return 'مباراة كأس إقصائية — حساسية الإقصاء قد تؤثر على الحذر التكتيكي أو تدوير التشكيلة.';
  }
  if (match.category === 'continental') {
    return 'منافسة قارية — دافع تنافسي مرتفع وأهمية مباشرة لنتيجة الذهاب/التأهل.';
  }
  if (match.category === 'national_team') {
    return 'مواجهة منتخبات دولية — تعتمد على الجاهزية اللحظية وفترة التوقف الدولي.';
  }

  const hRank = home.leagueRank;
  const aRank = away.leagueRank;
  if (hRank !== null && aRank !== null) {
    const bothTop = hRank <= 5 && aRank <= 5;
    const relegation = hRank >= 15 || aRank >= 15;
    if (bothTop) {
      return `مواجهة قمة في جدول الترتيب (${home.team.nameAr} #${hRank} ضد ${away.team.nameAr} #${aRank}) بدافع نقاط مباشر.`;
    }
    if (relegation) {
      return `مباراة ذات حسابات ترتيب حساسة (${home.team.nameAr} #${hRank} · ${away.team.nameAr} #${aRank}) في صراع المراكز المتأخرة أو الوسط.`;
    }
    return `منافسة دوري منتظمة (${home.team.nameAr} المركز #${hRank} · ${away.team.nameAr} المركز #${aRank}).`;
  }
  return 'مباراة دوري رسمية — جدول الترتيب غير مكتمل لتحديد حساسية المراكز بدقة.';
}

function buildFatigueNote(home: TeamDetailedAnalysis, away: TeamDetailedAnalysis): string {
  const hRest = home.congestion.daysSinceLastMatch;
  const aRest = away.congestion.daysSinceLastMatch;
  const h14 = home.congestion.matchesInLast14Days;
  const a14 = away.congestion.matchesInLast14Days;

  const hText =
    hRest !== null
      ? `${home.team.nameAr}: راحة ${hRest} يوم (${h14} مباريات في 14 يوماً · ضغط ${home.congestion.level})`
      : `${home.team.nameAr}: فترة الراحة غير مكتملة`;
  const aText =
    aRest !== null
      ? `${away.team.nameAr}: راحة ${aRest} يوم (${a14} مباريات في 14 يوماً · ضغط ${away.congestion.level})`
      : `${away.team.nameAr}: فترة الراحة غير مكتملة`;

  return `${hText} | ${aText}`;
}

export function evaluateMatchQuality100(
  match: DailyMatchItem,
  prediction: PredictionResponse
): {
  qualityScore: number;
  qualityTier: DailyTop4QualityTier;
  scoreBreakdown: DailyTop4ScoreBreakdown;
  fatigueNote: string;
  motivationNote: string;
  injuryNewsStatus: string;
  lineupStatus: string;
  hasReliableInjurySource: boolean;
  hasOfficialLineups: boolean;
  articlesRetrievedCount: number;
  independentInjurySourcesCount: number;
  independentInjurySourceNames: string[];
  homeAbsences: DailyTop4TeamAbsenceSummary;
  awayAbsences: DailyTop4TeamAbsenceSummary;
  poissonAudit: DailyTop4PoissonAuditSummary;
  risksAndWeaknesses: string[];
  exclusionReasons: string[];
} {
  const { home, away, bestBet, probabilityValidation } = prediction;

  // Build strict per-team absence summaries & check count-vs-names invariants
  const homeAbsRes = buildTeamAbsenceSummary(home);
  const awayAbsRes = buildTeamAbsenceSummary(away);
  const homeAbsences = homeAbsRes.summary;
  const awayAbsences = awayAbsRes.summary;

  // Build strict Poisson audit
  const poissonCheck = verifyMatchPoissonAudit(prediction);
  const poissonAudit = poissonCheck.audit;

  // True independent injury/news verification sources across the match (NEVER count roster/lineup checks as injury sources!)
  const matchIndepSourceSet = new Set<string>([
    ...homeAbsences.independentInjurySourceNames,
    ...awayAbsences.independentInjurySourceNames,
  ]);
  const independentInjurySourceNames = Array.from(matchIndepSourceSet);
  const independentInjurySourcesCount = independentInjurySourceNames.length;
  const articlesRetrievedCount =
    homeAbsences.fetchedNewsArticlesCount + awayAbsences.fetchedNewsArticlesCount;

  // 1. جودة الإحصائيات وتوفرها (25 نقطة)
  const matchesCount = Math.min(10, home.last5Matches.length + away.last5Matches.length);
  const matchesScore = Math.round((matchesCount / 10) * 10); // 0..10

  const homeWithShots = home.last5Matches.filter((m) => m.shots !== null).length;
  const awayWithShots = away.last5Matches.filter((m) => m.shots !== null).length;
  const shotsRatio = Math.min(1, (homeWithShots + awayWithShots) / 10);
  const shotsScore = Math.round(shotsRatio * 6); // 0..6

  const hasStandings = home.leagueRank !== null && away.leagueRank !== null;
  const hasSeasonSplits = Boolean(home.seasonHome && away.seasonAway);
  const standingsSplitScore =
    (hasStandings ? 3 : 0) +
    (hasSeasonSplits ? 2 : home.last5Home.played > 0 && away.last5Away.played > 0 ? 1 : 0); // 0..5

  const hasHomeXG = home.avgXG !== null;
  const hasAwayXG = away.avgXG !== null;
  const xgScore = hasHomeXG && hasAwayXG ? 4 : hasHomeXG || hasAwayXG ? 2 : 0; // 0..4

  const statsAvailability25 = Math.min(25, matchesScore + shotsScore + standingsSplitScore + xgScore);

  // 2. وضوح آخر 5 مباريات وقوة الخصوم (15 نقطة)
  const formCountPts =
    home.last5Matches.length === 5 && away.last5Matches.length === 5
      ? 8
      : Math.round((matchesCount / 10) * 7);
  const bothOppQual = home.opponentQualityScore !== null && away.opponentQualityScore !== null;
  const someOppQual = home.opponentQualityScore !== null || away.opponentQualityScore !== null;
  const oppPts = bothOppQual ? 7 : someOppQual ? 3 : 0;
  const recentFormAndOpponents15 = Math.min(15, formCountPts + oppPts);

  // 3. وضوح الأداء الهجومي والدفاعي (15 نقطة)
  const hasAttackDiff = Math.abs(home.attackStrength - away.attackStrength) >= 0.12;
  const hasDefenseDiff = Math.abs(home.defenseStrength - away.defenseStrength) >= 0.12;
  const hasShotsClarity = home.avgShotsOnTarget !== null && away.avgShotsOnTarget !== null;
  const hasBothTeamsScoringHistory =
    home.last5Matches.length >= 4 && away.last5Matches.length >= 4;
  let attackDefenseClarity15 = 0;
  if (hasBothTeamsScoringHistory) attackDefenseClarity15 += 7;
  else if (matchesCount >= 4) attackDefenseClarity15 += 3;
  if (hasShotsClarity) attackDefenseClarity15 += 4;
  else if (home.avgShots !== null || away.avgShots !== null) attackDefenseClarity15 += 2;
  if (hasAttackDiff || hasDefenseDiff) attackDefenseClarity15 += 4;
  else if (hasBothTeamsScoringHistory) attackDefenseClarity15 += 2;
  attackDefenseClarity15 = Math.min(15, attackDefenseClarity15);

  // 4. جودة معلومات الغيابات والتشكيلات (15 نقطة) — NO fake points for reference lineups or roster-only sources
  const bothNews = homeAbsences.fetchedNewsArticlesCount > 0 && awayAbsences.fetchedNewsArticlesCount > 0;
  const anyNews = articlesRetrievedCount > 0;
  const bothTeamsHaveIndepSources =
    homeAbsences.independentInjurySourcesCount > 0 && awayAbsences.independentInjurySourcesCount > 0;

  const newsPts = bothNews ? 5 : anyNews ? 2 : 0;
  const multiSourcePts =
    independentInjurySourcesCount >= 2 && bothTeamsHaveIndepSources
      ? 5
      : independentInjurySourcesCount >= 2
        ? 4
        : independentInjurySourcesCount === 1
          ? 2
          : 0;

  const homeOfficial = homeAbsences.officialLineupConfirmed;
  const awayOfficial = awayAbsences.officialLineupConfirmed;
  const hasOfficialLineups = homeOfficial && awayOfficial;
  const hasPartialLineup = homeOfficial || awayOfficial;
  const lineupPts = hasOfficialLineups ? 5 : hasPartialLineup ? 2 : 0;

  const injuriesAndLineups15 = Math.min(15, newsPts + multiSourcePts + lineupPts);

  // 5. وضوح الأداء داخل وخارج الأرض (10 نقطة)
  const seasonSplitPts = hasSeasonSplits ? 6 : home.seasonHome || away.seasonAway ? 3 : 0;
  const recentVenuePts =
    home.last5Home.played >= 2 && away.last5Away.played >= 2
      ? 4
      : home.last5Home.played >= 1 && away.last5Away.played >= 1
        ? 2
        : 0;
  const homeAwayClarity10 = Math.min(10, seasonSplitPts + recentVenuePts);

  // 6. استقرار النموذج وتوافق احتمالات Poisson (10 نقطة)
  // NEVER award 10/10 when contradictions exist OR lineups/injuries aren't both confirmed!
  const uniqueConflictCount =
    homeAbsences.doubtfulOrConflictCount + awayAbsences.doubtfulOrConflictCount;
  const uncertainScenariosCount = prediction.uncertainKeyPlayerScenarios?.length ?? 0;

  let modelStabilityAndPoisson10 = 0;
  if (probabilityValidation.overallStatus === 'passed' && poissonAudit.allConsistencyChecksPassed) {
    modelStabilityAndPoisson10 += 4;
  } else if (probabilityValidation.overallStatus === 'passed_with_warnings') {
    modelStabilityAndPoisson10 += 2;
  }
  if (!probabilityValidation.haltBestBet && poissonAudit.allConsistencyChecksPassed) {
    modelStabilityAndPoisson10 += 2;
  }

  const alignment = bestBet.modelFormAlignmentPct ?? 0;
  if (alignment >= 75) modelStabilityAndPoisson10 += 3;
  else if (alignment >= 65) modelStabilityAndPoisson10 += 2;
  else if (alignment >= 55) modelStabilityAndPoisson10 += 1;

  // 10th point strictly requires confirmed official lineups AND >= 2 independent injury/news sources
  if (hasOfficialLineups && independentInjurySourcesCount >= 2 && uniqueConflictCount === 0) {
    modelStabilityAndPoisson10 += 1;
  }

  if (uniqueConflictCount > 0 || uncertainScenariosCount > 0) {
    modelStabilityAndPoisson10 = Math.max(
      0,
      modelStabilityAndPoisson10 - Math.min(4, uniqueConflictCount + (uncertainScenariosCount > 0 ? 1 : 0))
    );
  }
  if (match.category === 'friendly' && !hasOfficialLineups) {
    modelStabilityAndPoisson10 = Math.max(0, modelStabilityAndPoisson10 - 3);
  }
  // Honest caps: cannot score 10/10 without full lineup & absence confirmation
  if (independentInjurySourcesCount === 0 && !hasOfficialLineups) {
    modelStabilityAndPoisson10 = Math.min(6, modelStabilityAndPoisson10);
  } else if (independentInjurySourcesCount === 0) {
    modelStabilityAndPoisson10 = Math.min(7, modelStabilityAndPoisson10);
  } else if (!hasOfficialLineups || independentInjurySourcesCount < 2) {
    modelStabilityAndPoisson10 = Math.min(8, modelStabilityAndPoisson10);
  }
  modelStabilityAndPoisson10 = Math.max(0, Math.min(10, modelStabilityAndPoisson10));

  // 7. تقييم المصادر وعدم التناقض (10 نقطة)
  // Absence of conflicts WITHOUT independent injury sources is NOT 10/10!
  let sourceConsistency10 = 0;
  if (independentInjurySourcesCount === 0) {
    sourceConsistency10 = hasOfficialLineups ? 3 : 2;
  } else if (independentInjurySourcesCount === 1) {
    sourceConsistency10 = bothTeamsHaveIndepSources ? 6 : 4;
  } else {
    sourceConsistency10 = bothTeamsHaveIndepSources && bothNews ? 10 : 7;
  }

  if (uniqueConflictCount > 0) {
    sourceConsistency10 = Math.max(0, sourceConsistency10 - Math.min(6, uniqueConflictCount * 2));
  }
  if (probabilityValidation.overallStatus === 'failed' || !poissonAudit.allConsistencyChecksPassed) {
    sourceConsistency10 = Math.max(0, sourceConsistency10 - 5);
  } else if (probabilityValidation.overallStatus === 'passed_with_warnings') {
    sourceConsistency10 = Math.max(2, sourceConsistency10 - 2);
  }

  const scoreBreakdown: DailyTop4ScoreBreakdown = {
    statsAvailability25,
    recentFormAndOpponents15,
    attackDefenseClarity15,
    injuriesAndLineups15,
    homeAwayClarity10,
    modelStabilityAndPoisson10,
    sourceConsistency10,
  };

  let qualityScore = Math.max(
    0,
    Math.min(
      100,
      statsAvailability25 +
        recentFormAndOpponents15 +
        attackDefenseClarity15 +
        injuriesAndLineups15 +
        homeAwayClarity10 +
        modelStabilityAndPoisson10 +
        sourceConsistency10
    )
  );

  // Enforce ceiling when independent injury/news verification or lineups are missing
  if (independentInjurySourcesCount === 0 && !hasOfficialLineups) {
    qualityScore = Math.min(qualityScore, 64);
  } else if (independentInjurySourcesCount === 0) {
    qualityScore = Math.min(qualityScore, 72);
  } else if (!hasOfficialLineups && !bothNews) {
    qualityScore = Math.min(qualityScore, 76);
  }

  const missingCoreInfo =
    !bothNews ||
    independentInjurySourcesCount < 2 ||
    !hasOfficialLineups ||
    !hasStandings ||
    home.last5Matches.length < 5 ||
    away.last5Matches.length < 5;

  let qualityTier: DailyTop4QualityTier;
  if (qualityScore >= 85 && !missingCoreInfo && uniqueConflictCount === 0) {
    qualityTier = 'ممتاز';
  } else if (qualityScore >= 75) {
    qualityTier = 'جيد جداً';
  } else if (qualityScore >= 65) {
    qualityTier = 'جيد';
  } else if (qualityScore >= 50) {
    qualityTier = 'متوسط';
  } else {
    qualityTier = 'ضعيف';
  }

  // Explicit injury & lineup transparency labels
  const hasReliableInjurySource = independentInjurySourcesCount >= 1;
  const injuryNewsStatus =
    independentInjurySourcesCount === 0
      ? 'لا توجد مصادر إصابات أو أخبار مستقلة لهذه المباراة (0 مقالات · 0 مصادر إصابات) — غياب الأخبار لا يعني جاهزية كاملة'
      : bothTeamsHaveIndepSources && independentInjurySourcesCount >= 2
        ? `مصادر مستقلة للطرفين (${articlesRetrievedCount} مقال · ${independentInjurySourcesCount} مصادر إصابات/أخبار فعلية)`
        : `تغطية جزئية للغيابات (${articlesRetrievedCount} مقال · ${independentInjurySourcesCount} مصدر إصابات فعلي — ${bothTeamsHaveIndepSources ? 'كلا الفريقين' : 'فريق واحد فقط'})`;

  const lineupStatus = hasOfficialLineups
    ? 'التشكيلة الرسمية مؤكدة (11 أساسياً لكل فريق)'
    : hasPartialLineup
      ? `تشكيلة رسمية مؤكدة لـ ${homeOfficial ? home.team.nameAr : away.team.nameAr} فقط (الطرف الآخر غير مؤكد بعد)`
      : 'التشكيلة الرسمية غير متاحة بعد (الاعتماد على آخر 3–5 تشكيلات فعلية فقط)';

  const fatigueNote = buildFatigueNote(home, away);
  const motivationNote = buildMotivationNote(match, home, away);

  // Risks & Weaknesses
  const risksAndWeaknesses: string[] = [];
  if (independentInjurySourcesCount === 0) {
    risksAndWeaknesses.push(
      'لم يتم العثور على أي مصدر إصابات أو أخبار مستقل (0 مقالات) — عدم وجود تناقض هنا ناتج عن نقص التغطية وليس تأكيد سلامة اللاعبين.'
    );
  } else if (!bothTeamsHaveIndepSources) {
    risksAndWeaknesses.push(
      `تغطية الإصابات والأخبار متوفرة لفريق واحد فقط (${homeAbsences.independentInjurySourcesCount > 0 ? home.team.nameAr : away.team.nameAr}) وتغيب عن الطرف الآخر.`
    );
  }
  if (!hasOfficialLineups) {
    risksAndWeaknesses.push(
      'التشكيلة الرسمية للمباراة غير صادرة بعد — لم تُمنح نقاط استقرار كاملة للنموذج.'
    );
  }
  if (!hasHomeXG && !hasAwayXG) {
    risksAndWeaknesses.push(
      'قيم xG / xGA غير متوفرة من المصدر المجاني (تم الاعتماد على الأهداف الفعلية والتسديدات فقط).'
    );
  }
  if (uniqueConflictCount > 0) {
    risksAndWeaknesses.push(
      `رُصدت ${uniqueConflictCount} حالة شك أو تعارض في حالة لاعبين؛ لم تُعدّل λ لها وخُفّضت نقاط التناسق والاستقرار.`
    );
  }
  if (!hasStandings) {
    risksAndWeaknesses.push('جدول ترتيب البطولة غير متاح لتقييم قوة الخصوم بدقة كاملة.');
  }
  if (match.category === 'friendly') {
    risksAndWeaknesses.push('مباراة ودية تحمل مخاطرة أعلى في التدوير والدافع التنافسي.');
  }
  if (bestBet.risks.length > 0) {
    for (const r of bestBet.risks.slice(0, 2)) {
      if (!risksAndWeaknesses.includes(r)) {
        risksAndWeaknesses.push(r);
      }
    }
  }

  // Strict qualification gates
  const exclusionReasons: string[] = [];
  if (match.statusState !== 'pre') {
    exclusionReasons.push(
      match.statusState === 'post'
        ? 'المباراة منتهية بالفعل — خارج نطاق تحليل ما قبل المباراة'
        : 'المباراة جارية حالياً — التحليل مخصص للمباريات المجدولة القادمة'
    );
  }
  if (homeAbsRes.consistencyErrors.length > 0 || awayAbsRes.consistencyErrors.length > 0) {
    exclusionReasons.push(...homeAbsRes.consistencyErrors, ...awayAbsRes.consistencyErrors);
  }
  if (!poissonAudit.allConsistencyChecksPassed) {
    exclusionReasons.push(
      `فشل اختبار اتساق احتمالات Poisson: ${poissonCheck.errors.join(' · ')}`
    );
  }
  if (home.last5Matches.length < 4 || away.last5Matches.length < 4) {
    exclusionReasons.push(
      `نقص بيانات آخر 5 مباريات (${home.last5Matches.length}/5 للمضيف، ${away.last5Matches.length}/5 للضيف — الحد الأدنى 4 مباريات)`
    );
  }
  if (independentInjurySourcesCount === 0 && !hasOfficialLineups) {
    exclusionReasons.push(
      'عدم توفر أي مصدر إصابات/أخبار مستقل ولا تشكيلة رسمية مؤكدة — البيانات غير كافية للترشيح'
    );
  }
  if (!bestBet.hasClearBet || !bestBet.selectedMarketKey) {
    exclusionReasons.push(
      bestBet.noBetReasons[0] || 'لا يوجد سوق مدعوم إحصائياً بفارق واضح (البيانات غير حاسمة)'
    );
  } else {
    if ((bestBet.poissonProbPct ?? 0) < MIN_POISSON_PROB_FOR_TOP4) {
      exclusionReasons.push(
        `احتمال Poisson لأفضل سوق (${bestBet.poissonProbPct}%) أقل من حد الثقة (${MIN_POISSON_PROB_FOR_TOP4}%)`
      );
    }
    if ((bestBet.modelFormAlignmentPct ?? 0) < MIN_ALIGNMENT_FOR_TOP4) {
      exclusionReasons.push(
        `توافق النموذج مع النتائج الفعلية (${bestBet.modelFormAlignmentPct}%) أقل من الحد المطلوب (${MIN_ALIGNMENT_FOR_TOP4}%)`
      );
    }
  }
  if (qualityScore < MIN_DAILY_TOP4_QUALITY_SCORE) {
    exclusionReasons.push(
      `درجة جودة التحليل (${qualityScore}/100) أقل من الحد الأدنى المطلوب (${MIN_DAILY_TOP4_QUALITY_SCORE}/100)`
    );
  }
  if (uniqueConflictCount >= 3 || (sourceConsistency10 < 4 && !hasOfficialLineups)) {
    exclusionReasons.push('وجود تعارضات مؤثرة أو ضعف شديد في التحقق المستقل من المصادر');
  }
  if (match.category === 'friendly' && !hasOfficialLineups) {
    exclusionReasons.push('مباراة ودية دون تشكيلة رسمية مؤكدة — التوقع غير مستقر فنياً');
  }

  return {
    qualityScore,
    qualityTier,
    scoreBreakdown,
    fatigueNote,
    motivationNote,
    injuryNewsStatus,
    lineupStatus,
    hasReliableInjurySource,
    hasOfficialLineups,
    articlesRetrievedCount,
    independentInjurySourcesCount,
    independentInjurySourceNames,
    homeAbsences,
    awayAbsences,
    poissonAudit,
    risksAndWeaknesses,
    exclusionReasons,
  };
}

export function buildDailyTop4Report(params: {
  date: string;
  totalMatchesFound: number;
  finishedMatchesCount: number;
  liveMatchesCount: number;
  unverifiedPreMatchCount: number;
  upcomingMatchesCount: number;
  evaluatedMatches: DailyTop4EvaluatedInput[];
  unavailableMatches?: DailyMatchItem[];
  failedFetchMatches: DailyTop4ExcludedMatch[];
  finishedOrLiveMatches: DailyTop4ExcludedMatch[];
  unverifiedPreMatchMatches: DailyTop4ExcludedMatch[];
  generatedAt?: string;
}): DailyTop4Report {
  const {
    date,
    totalMatchesFound,
    finishedMatchesCount,
    liveMatchesCount,
    unverifiedPreMatchCount,
    upcomingMatchesCount,
    evaluatedMatches,
    unavailableMatches = [],
    failedFetchMatches,
    finishedOrLiveMatches,
    unverifiedPreMatchMatches,
    generatedAt = new Date().toISOString(),
  } = params;

  const qualifiedPool: DailyTop4QualifiedCandidate[] = [];
  const failedInspectionMatches: DailyTop4ExcludedMatch[] = [];

  for (const item of evaluatedMatches) {
    const evalRes = evaluateMatchQuality100(item.match, item.prediction);
    const { bestBet, home, away } = item.prediction;
    const { primary: chosenMarket, alternative: alternativeMarket } = chooseDailyHomepageMarkets(bestBet.allAnalyzedMarkets);
    const seasonHomeRecordNote = buildSeasonHomeRecordNote(
      home.team.nameAr,
      home.seasonHome,
      home.last10Home ? home.last10Matches?.filter((match) => match.isHome) ?? [] : home.last5Matches.filter((match) => match.isHome)
    );
    const selectionReasons: string[] = [
      `جودة البيانات: ${evalRes.qualityScore}/100 (${evalRes.qualityTier})، للعرض فقط وليست شرط إقصاء.`,
      ...(chosenMarket ? [`أعلى احتمال Poisson متاح: ${chosenMarket.marketLabel} (${chosenMarket.poissonProbPct}%).`] : ['لا تتوفر بيانات كافية لحساب احتمال Poisson موثوق؛ لم تُخترع أي نسبة.']),
      ...(seasonHomeRecordNote ? [seasonHomeRecordNote] : ['سجل الفريق المضيف داخل ميدانه هذا الموسم غير متاح، ولم يتم افتراضه.']),
      ...bestBet.reasons.slice(0, 3),
      ...evalRes.exclusionReasons,
      evalRes.injuryNewsStatus,
    ];
    qualifiedPool.push({
      match: item.match, prediction: item.prediction,
      qualityScore: evalRes.qualityScore, qualityTier: evalRes.qualityTier,
      scoreBreakdown: evalRes.scoreBreakdown, fatigueNote: evalRes.fatigueNote,
      motivationNote: evalRes.motivationNote, injuryNewsStatus: evalRes.injuryNewsStatus,
      lineupStatus: evalRes.lineupStatus, hasReliableInjurySource: evalRes.hasReliableInjurySource,
      hasOfficialLineups: evalRes.hasOfficialLineups, articlesRetrievedCount: evalRes.articlesRetrievedCount,
      independentInjurySourcesCount: evalRes.independentInjurySourcesCount,
      independentInjurySourceNames: evalRes.independentInjurySourceNames,
      homeAbsences: evalRes.homeAbsences, awayAbsences: evalRes.awayAbsences,
      poissonAudit: evalRes.poissonAudit, risksAndWeaknesses: evalRes.risksAndWeaknesses,
      selectionReasons, chosenMarket, alternativeMarket,
      homeVenueSampleSize: home.seasonHome?.played ?? home.last5Home.played,
      awayVenueSampleSize: away.seasonAway?.played ?? away.last5Away.played,
    });
  }

  // Rank every inspected fixture by its highest available Poisson probability. Quality is never an exclusion gate.
  const rankedPool = rankDailyHomepageCandidates(qualifiedPool);
  const picked = rankedPool.slice(0, MAX_DAILY_SELECTED_MATCHES);
  const remaining = rankedPool.slice(MAX_DAILY_SELECTED_MATCHES);
  const cutoffProbability = picked[picked.length - 1]?.chosenMarket?.poissonProbPct ?? null;

  // Runners-up are QUALIFIED matches outside Top 15 — tracked separately so they are NEVER double-counted in excludedCount
  const cutoffProbability = picked[picked.length - 1]?.chosenMarket.poissonProbPct ?? 0;
  const runnersUpMatches: DailyTop4ExcludedMatch[] = remaining.map((runnerUp) => ({
    eventId: runnerUp.match.eventId,
    date: runnerUp.match.date,
    matchTitleAr: `${runnerUp.prediction.home.team.nameAr} ضد ${runnerUp.prediction.away.team.nameAr}`,
    competitionSlug: runnerUp.match.competitionSlug,
    competitionNameAr: runnerUp.match.competitionNameAr,
    statusState: runnerUp.match.statusState,
    exclusionCategory: 'outside_top4',
    inspectedDeeply: true,
    qualityScore: runnerUp.qualityScore,
    qualityTier: runnerUp.qualityTier,
    bestMarketAttempted: runnerUp.chosenMarket?.marketLabel ?? null,
    poissonProbPct: runnerUp.chosenMarket?.poissonProbPct ?? null,
    exclusionReasons: [
      runnerUp.chosenMarket ? `خارج أفضل 15 حسب ترتيب احتمال Poisson (${runnerUp.chosenMarket.poissonProbPct}%).` : 'لا يتوفر احتمال Poisson رقمي لهذه المباراة، لذلك تأتي بعد المباريات ذات الاحتمالات المحسوبة.',
    ],
  }));

  const analyzedSelectedMatches: DailyTop4SelectedMatch[] = picked.map((p, idx) => {
    const { home, away, poisson, sourcesUsed } = p.prediction;
    const starterCountHome = home.playerReadinessTable.filter(
      (r) =>
        r.readinessCategory === 'available_starter' ||
        r.readinessCategory === 'returned_after_absence'
    ).length;
    const starterCountAway = away.playerReadinessTable.filter(
      (r) =>
        r.readinessCategory === 'available_starter' ||
        r.readinessCategory === 'returned_after_absence'
    ).length;

    const totalConfirmedOut =
      p.homeAbsences.confirmedOutCount +
      p.homeAbsences.suspendedCount +
      p.awayAbsences.confirmedOutCount +
      p.awayAbsences.suspendedCount;
    const totalDoubtfulOrConflict =
      p.homeAbsences.doubtfulOrConflictCount + p.awayAbsences.doubtfulOrConflictCount;

    return {
      rank: idx + 1,
      eventId: p.match.eventId,
      date: p.match.date,
      competitionSlug: p.match.competitionSlug,
      competitionNameAr: p.match.competitionNameAr,
      competitionNameEn: p.match.competitionNameEn,
      category: p.match.category,
      categoryLabelAr: p.match.categoryLabelAr,
      homeTeamId: p.match.homeTeamId,
      homeTeamNameAr: home.team.nameAr,
      homeTeamNameEn: home.team.nameEn,
      homeLogo: home.team.logo,
      awayTeamId: p.match.awayTeamId,
      awayTeamNameAr: away.team.nameAr,
      awayTeamNameEn: away.team.nameEn,
      awayLogo: away.team.logo,
      matchTitleAr: `${home.team.nameAr} ضد ${away.team.nameAr}`,
      qualityScore: p.qualityScore,
      qualityTier: p.qualityTier,
      scoreBreakdown: p.scoreBreakdown,
      selectedMarketKey: p.chosenMarket?.marketKey ?? null,
      selectedMarketLabel: p.chosenMarket?.marketLabel ?? null,
      selectedCategoryLabel: p.chosenMarket?.categoryLabel ?? null,
      alternativeMarket: p.alternativeMarket ? { marketKey: p.alternativeMarket.marketKey, marketLabel: p.alternativeMarket.marketLabel, poissonProbPct: p.alternativeMarket.poissonProbPct } : null,
      homeVenueSampleSize: p.homeVenueSampleSize,
      awayVenueSampleSize: p.awayVenueSampleSize,
      canOpenDetailedAnalysis: p.match.verifiedTeamsData && p.match.competitionSlug !== 'unknown',
      supportTier: p.prediction.bestBet.supportTier,
      poissonProbPct: p.chosenMarket?.poissonProbPct ?? null,
      aiPowered: Boolean(p.prediction.aiAnalysis),
      aiProvider: p.prediction.aiAnalysis?.provider ?? p.prediction.aiStatus?.provider ?? 'poisson',
      aiModelName: p.prediction.aiAnalysis?.modelName ?? p.prediction.aiStatus?.modelName ?? null,
      aiShortExplanationAr: p.prediction.aiAnalysis?.stage2Decision.shortExplanationAr ?? null,
      aiDetailedReasoningAr: p.prediction.aiAnalysis?.stage2Decision.detailedReasoningAr ?? null,
      aiDataConfidenceScore: p.prediction.aiAnalysis?.stage1RawAnalysis.dataConfidenceScore ?? null,
      empiricalProbPct: p.chosenMarket?.empiricalProbPct ?? null,
      modelFormAlignmentPct: p.chosenMarket?.modelFormAlignmentPct ?? 0,
      historicalHitRatePct: (p.chosenMarket?.historicalSampleSize ?? 0) >= 10 ? p.chosenMarket!.historicalHitRatePct : null,
      historicalSampleSize: p.chosenMarket?.historicalSampleSize ?? 0,
      historicalSampleNote: p.chosenMarket?.historicalSampleNote ?? 'لا توجد عينة تاريخية لهذا السوق.',
      lambdaHome: poisson.lambdaHome,
      lambdaAway: poisson.lambdaAway,
      poissonAudit: p.poissonAudit,
      selectionReasons: p.selectionReasons,
      marketDiversityNote: null,
      supportingStats: {
        homeLast5GoalsFor: home.last5Overall.goalsFor,
        homeLast5GoalsAgainst: home.last5Overall.goalsAgainst,
        awayLast5GoalsFor: away.last5Overall.goalsFor,
        awayLast5GoalsAgainst: away.last5Overall.goalsAgainst,
        homeAttackStrength: home.attackStrength,
        homeDefenseStrength: home.defenseStrength,
        awayAttackStrength: away.attackStrength,
        awayDefenseStrength: away.defenseStrength,
        homeOpponentQuality: home.opponentQualityLabel,
        awayOpponentQuality: away.opponentQualityLabel,
        homeXG: home.avgXG,
        awayXG: away.avgXG,
        homeRank: home.leagueRank,
        awayRank: away.leagueRank,
        fatigueNote: p.fatigueNote,
        motivationNote: p.motivationNote,
      },
      injuryAndLineupSummary: {
        injuryNewsStatus: p.injuryNewsStatus,
        lineupStatus: p.lineupStatus,
        hasReliableInjurySource: p.hasReliableInjurySource,
        hasOfficialLineups: p.hasOfficialLineups,
        articlesRetrievedCount: p.articlesRetrievedCount,
        independentInjurySourcesCount: p.independentInjurySourcesCount,
        independentInjurySourceNames: p.independentInjurySourceNames,
        confirmedOutCount: totalConfirmedOut,
        doubtfulOrConflictCount: totalDoubtfulOrConflict,
        homeAbsences: p.homeAbsences,
        awayAbsences: p.awayAbsences,
        keyAbsencesNotes: [
          ...home.absenceImpact.keyAbsencesImpactNotes,
          ...away.absenceImpact.keyAbsencesImpactNotes,
        ],
        starterReadinessNote: `أساسيو آخر 5 مباريات الجاهزون: ${starterCountHome} للمضيف · ${starterCountAway} للضيف.`,
      },
      risksAndWeaknesses: p.risksAndWeaknesses,
      sourcesUsed,
      lastUpdatedAt: p.prediction.generatedAt,
    };
  });

  const unavailableSelectedMatches: DailyTop4SelectedMatch[] = unavailableMatches.map((match) => {
    const emptyAbsences = (teamNameAr: string): DailyTop4TeamAbsenceSummary => ({
      teamNameAr, confirmedOutCount: 0, confirmedOutNames: [], suspendedCount: 0, suspendedNames: [],
      doubtfulOrConflictCount: 0, doubtfulOrConflictNames: [], missedLastMatchNotInjuredCount: 0,
      attackMultiplier: 1, defenseMultiplier: 1, officialLineupConfirmed: false, startersCount: 0,
      lineupSource: null, fetchedNewsArticlesCount: 0, independentInjurySourcesCount: 0, independentInjurySourceNames: [],
    });
    const homeName = match.homeTeamNameAr || 'فريق غير محدد';
    const awayName = match.awayTeamNameAr || 'فريق غير محدد';
    const reason = 'بيانات المباراة أو معرّف المسابقة غير كافٍ لحساب Poisson؛ الاحتمال غير متاح ولم يتم اختلاقه.';
    return {
      rank: 0, eventId: match.eventId, date: match.date, competitionSlug: match.competitionSlug || 'unknown',
      competitionNameAr: match.competitionNameAr || 'مسابقة غير محددة',
      competitionNameEn: match.competitionNameEn || 'Unknown competition', category: match.category,
      categoryLabelAr: match.categoryLabelAr || 'غير محدد', homeTeamId: match.homeTeamId || '',
      homeTeamNameAr: homeName, homeTeamNameEn: match.homeTeamNameEn || homeName, homeLogo: match.homeLogo,
      awayTeamId: match.awayTeamId || '', awayTeamNameAr: awayName, awayTeamNameEn: match.awayTeamNameEn || awayName,
      awayLogo: match.awayLogo, matchTitleAr: `${homeName} ضد ${awayName}`,
      qualityScore: 0, qualityTier: 'ضعيف',
      scoreBreakdown: { statsAvailability25: 0, recentFormAndOpponents15: 0, attackDefenseClarity15: 0, injuriesAndLineups15: 0, homeAwayClarity10: 0, modelStabilityAndPoisson10: 0, sourceConsistency10: 0 },
      selectedMarketKey: null, selectedMarketLabel: null, selectedCategoryLabel: null, alternativeMarket: null,
      homeVenueSampleSize: null, awayVenueSampleSize: null, canOpenDetailedAnalysis: false,
      supportTier: 'لا يوجد اختيار مناسب', poissonProbPct: null, aiPowered: false, aiProvider: 'poisson',
      aiModelName: null, aiShortExplanationAr: null, aiDetailedReasoningAr: null, aiDataConfidenceScore: null,
      empiricalProbPct: null, modelFormAlignmentPct: 0, historicalHitRatePct: null, historicalSampleSize: 0,
      historicalSampleNote: 'لا تتوفر عينة تاريخية كافية.', lambdaHome: 0, lambdaAway: 0,
      poissonAudit: { homeWinProb: 0, drawProb: 0, awayWinProb: 0, over15Prob: 0, over25Prob: 0, under25Prob: 0, under35Prob: 0, bttsYesProb: 0, bttsNoProb: 0, homeScore1PlusProb: 0, awayScore1PlusProb: 0, expectedTotalGoalsMatrix: 0, expectedTotalGoalsLambdaSum: 0, allConsistencyChecksPassed: false },
      selectionReasons: [reason], marketDiversityNote: null,
      supportingStats: { homeLast5GoalsFor: 0, homeLast5GoalsAgainst: 0, awayLast5GoalsFor: 0, awayLast5GoalsAgainst: 0, homeAttackStrength: 0, homeDefenseStrength: 0, awayAttackStrength: 0, awayDefenseStrength: 0, homeOpponentQuality: 'غير متوفر', awayOpponentQuality: 'غير متوفر', homeXG: null, awayXG: null, homeRank: null, awayRank: null, fatigueNote: 'غير متوفر', motivationNote: reason },
      injuryAndLineupSummary: { injuryNewsStatus: 'غير متوفر', lineupStatus: 'غير متوفر', hasReliableInjurySource: false, hasOfficialLineups: false, articlesRetrievedCount: 0, independentInjurySourcesCount: 0, independentInjurySourceNames: [], confirmedOutCount: 0, doubtfulOrConflictCount: 0, homeAbsences: emptyAbsences(homeName), awayAbsences: emptyAbsences(awayName), keyAbsencesNotes: [], starterReadinessNote: 'غير متوفر' },
      risksAndWeaknesses: [reason], sourcesUsed: [], lastUpdatedAt: generatedAt,
    };
  });
  const selectedMatches: DailyTop4SelectedMatch[] = [...analyzedSelectedMatches, ...unavailableSelectedMatches].slice(0, MAX_DAILY_SELECTED_MATCHES);
  selectedMatches.forEach((match, index) => { match.rank = index + 1; });

  failedInspectionMatches.sort((a, b) => (b.qualityScore ?? -1) - (a.qualityScore ?? -1));

  // Reason counts ONLY for excluded matches (no mixing with finished/live or runners-up)
  const reasonCounts = new Map<string, number>();
  for (const ex of failedInspectionMatches) {
    const primaryReason = ex.exclusionReasons[0] || 'سبب غير محدد';
    reasonCounts.set(primaryReason, (reasonCounts.get(primaryReason) ?? 0) + 1);
  }
  const excludedSummaryByReason = Array.from(reasonCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  const closestExcludedRunnersUp =
    runnersUpMatches.length > 0
      ? runnersUpMatches.slice(0, 8)
      : failedInspectionMatches.slice(0, 8);

  return {
    date,
    totalMatchesFound,
    finishedMatchesCount,
    liveMatchesCount,
    unverifiedPreMatchCount,
    upcomingMatchesCount,
    failedFetchCount: failedFetchMatches.length,
    deeplyInspectedCount: evaluatedMatches.length,
    qualifiedCount: qualifiedPool.length,
    excludedCount: failedInspectionMatches.length,
    runnersUpOutOfTop4Count: runnersUpMatches.length,
    selectedCount: selectedMatches.length,
    noQualifiedMessage:
      selectedMatches.length === 0 ? 'لا توجد مباريات قادمة متاحة من مصدر البيانات لهذا اليوم.' : null,
    selectedMatches,
    closestExcludedRunnersUp,
    excludedSummaryByReason,
    allExcludedMatches: [...failedInspectionMatches, ...runnersUpMatches, ...unverifiedPreMatchMatches],
    failedFetchMatches,
    finishedOrLiveMatches,
    methodologyNote:
      'تُعرض حتى 15 مباراة قادمة، وتُرتب حسب أعلى احتمال Poisson متاح. جودة البيانات علامة توضيحية وليست شرط إقصاء. عند غياب البيانات يظهر الاحتمال غير متاح دون اختلاق نسبة، ولا تدخل الأودز في الاختيار أو الترتيب.',
    generatedAt,
  };
}
