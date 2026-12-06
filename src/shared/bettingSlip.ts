import { buildCompetitionMeta } from './arabicNames.ts';
import { verifyMatchPoissonAudit } from './dailyTop4.ts';
import { buildSeasonHomeRecordNote, buildUnifiedPoissonMatrix } from './poisson.ts';
import { getPredictionGuardReason } from './predictionGuards.ts';
import type {
  BettingSlipAiReviewTeamFacts,
  BettingSlipMarketKey,
  BettingSlipMatchDiagnostic,
  BettingSlipReport,
  BettingSlipSelection,
  DailyMatchItem,
  PredictionResponse,
} from './types.ts';

export interface BettingSlipEvaluatedInput {
  match: DailyMatchItem;
  prediction: PredictionResponse;
}

const SLIP_TARGET_COUNT = 6;
const MIN_MATCHES_PER_TEAM = 4;
const MIN_DATA_QUALITY_SCORE = 55;
const MIN_SLIP_POISSON_PROB_PCT = 55;
const NEAR_TIE_PROB_DELTA_PCT = 0.5;

function formatMarketLabelAr(
  marketKey: BettingSlipMarketKey,
  homeNameAr: string,
  awayNameAr: string
): string {
  switch (marketKey) {
    case 'home_win':
      return `فوز ${homeNameAr}`;
    case 'away_win':
      return `فوز ${awayNameAr}`;
    case 'over_25':
      return 'أكثر من 2.5 هدف (Over 2.5 Goals)';
    case 'btts_yes':
      return 'كلا الفريقين يسجل (BTTS - YES)';
    default:
      return marketKey;
  }
}

function buildShortSlipExplanationAr(
  marketKey: BettingSlipMarketKey,
  prediction: PredictionResponse
): string {
  const { home, away } = prediction;
  const seasonHomeNote =
    buildSeasonHomeRecordNote(
      home.team.nameAr,
      home.seasonHome,
      home.last10Home ? home.last10Matches?.filter((match) => match.isHome) ?? [] : home.last5Matches.filter((match) => match.isHome)
    ) ?? 'سجل المضيف المنزلي لهذا الموسم غير متاح، لذلك لم يُفترض أي تفوق إضافي.';
  const withHomeRecord = (explanation: string) => `${explanation} ${seasonHomeNote}`;

  if (marketKey === 'home_win') {
    const homeWins = home.last5Overall.wins;
    const homePlayed = home.last5Overall.played;
    if (home.last5Home.played >= 2 && home.last5Home.wins >= 2) {
      return withHomeRecord(`تفوق واضح لفريق ${home.team.nameAr} على أرضه مع أفضلية هجومية ودفاعية في آخر ${homePlayed} مباريات.`);
    }
    return withHomeRecord(`أفضلية إجمالية لفريق ${home.team.nameAr} (${homeWins} انتصارات في آخر ${homePlayed}) مع تفوق واضح على مستوى القوة والخصوم.`);
  }

  if (marketKey === 'away_win') {
    const awayWins = away.last5Overall.wins;
    const awayPlayed = away.last5Overall.played;
    if (away.last5Away.played >= 2 && away.last5Away.wins >= 2) {
      return withHomeRecord(`أداء قوي لفريق ${away.team.nameAr} خارج أرضه مع أفضلية هجومية ودفاعية واضحة في آخر ${awayPlayed} مباريات.`);
    }
    return withHomeRecord(`تفوق واضح لفريق ${away.team.nameAr} (${awayWins} انتصارات في آخر ${awayPlayed}) وتوازن أفضل من المضيف في الفورمة والغيابات.`);
  }

  if (marketKey === 'over_25') {
    const totalHomeGoals = home.last5Overall.goalsFor + home.last5Overall.goalsAgainst;
    const totalAwayGoals = away.last5Overall.goalsFor + away.last5Overall.goalsAgainst;
    return withHomeRecord(`إيقاع تهديفي مرتفع في مباريات الطرفين الأخيرة (${totalHomeGoals} هدفاً بمباريات ${home.team.nameAr} و${totalAwayGoals} بمباريات ${away.team.nameAr}).`);
  }

  const candidate = prediction.bestBet.allAnalyzedMarkets.find((item) => item.marketKey === marketKey);
  return withHomeRecord(
    candidate?.rationale ??
      `الاختيار مبني على احتمال Poisson وبيانات الأداء المتاحة، دون استخدام الأود.`
  );
}

interface EvaluatedMarketOption {
  marketKey: BettingSlipMarketKey;
  poissonProbPct: number;
  modelFormAlignmentPct: number;
  empiricalProbPct: number | null;
  keyPlayerSensitivityPct: number;
  eligible: boolean;
  ineligibleReason: string | null;
}

export function buildBettingSlipReport(params: {
  date: string;
  totalMatchesFound: number;
  finishedOrLiveSkipped: number;
  failedFetchCount: number;
  evaluatedMatches: BettingSlipEvaluatedInput[];
  unverifiedCount: number;
  requireAi?: boolean;
}): BettingSlipReport {
  const {
    date,
    totalMatchesFound,
    finishedOrLiveSkipped,
    failedFetchCount,
    evaluatedMatches,
    unverifiedCount,
    requireAi = false,
  } = params;

  const reasonCounts = new Map<string, number>();
  const recordExclusion = (reason: string) => {
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  };

  if (unverifiedCount > 0) {
    reasonCounts.set('بيانات الفريقين أو البطولة غير مكتملة قبل الانطلاق', unverifiedCount);
  }
  if (failedFetchCount > 0) {
    reasonCounts.set('تعذر جلب البيانات التفصيلية من المصدر', failedFetchCount);
  }

  const seenEventIds = new Set<string>();
  const qualified: Array<Omit<BettingSlipSelection, 'rank'>> = [];
  const diagnosticMap = new Map<string, BettingSlipMatchDiagnostic>();
  const internalDiagnostics: BettingSlipMatchDiagnostic[] = [];
  const hasAnyAiAnalyzedMatch = evaluatedMatches.some((e) => Boolean(e.prediction.aiAnalysis));

  for (const { match, prediction } of evaluatedMatches) {
    if (seenEventIds.has(match.eventId)) continue;
    seenEventIds.add(match.eventId);

    const { home, away, bestBet, probabilityValidation, dataQuality, aiAnalysis } = prediction;
    const poisson = aiAnalysis?.aiPoisson ?? prediction.poisson;
    const matchLabel = `${match.homeTeamNameEn} vs ${match.awayTeamNameEn}`;

    // Always calculate the 3 independent probabilities directly from the unified Poisson matrix
    const ft =
      poisson.unifiedMarkets ??
      buildUnifiedPoissonMatrix(poisson.lambdaHome, poisson.lambdaAway, 14).markets;

    const homeWinProbPct = ft.homeWinProb;
    const awayWinProbPct = ft.awayWinProb;
    const drawProbPct = ft.drawProb;
    const bestWinnerMarketKey: 'home_win' | 'away_win' =
      homeWinProbPct > awayWinProbPct
        ? 'home_win'
        : awayWinProbPct > homeWinProbPct
          ? 'away_win'
          : poisson.lambdaHome >= poisson.lambdaAway
            ? 'home_win'
            : 'away_win';
    const bestWinnerProbPct =
      bestWinnerMarketKey === 'home_win' ? homeWinProbPct : awayWinProbPct;
    const over25ProbPct = ft.over25Prob;
    const bttsYesProbPct = ft.bttsYesProb;

    // Helper to build and store internal diagnostic entry
    const summarizeAiReviewTeamFacts = (team: typeof home): BettingSlipAiReviewTeamFacts => ({
      teamNameAr: team.team.nameAr,
      leagueRank: team.leagueRank,
      leaguePoints: team.leaguePoints,
      recentFormSequence: team.recentFormSequence,
      recentFormPoints: team.recentFormPoints,
      seasonOverall: team.seasonOverall,
      seasonHome: team.seasonHome,
      seasonAway: team.seasonAway,
      last5: team.last5Matches.slice(0, 5).map((item) => ({
        date: item.date,
        opponentNameEn: item.opponentNameEn,
        opponentRank: item.opponentRank,
        isHome: item.isHome,
        goalsFor: item.goalsFor,
        goalsAgainst: item.goalsAgainst,
        result: item.result,
        xG: item.xG,
        xGA: item.xGA,
      })),
      confirmedAbsences: team.verifiedPlayers
        .filter((player) => player.finalStatus === 'confirmed_injury' || player.finalStatus === 'suspended')
        .map((player) => ({
          playerName: player.playerName,
          position: player.position,
          status: player.finalStatus as 'confirmed_injury' | 'suspended',
          isKeyPlayer: player.isKeyPlayer,
        })),
      officialLineupConfirmed: team.officialLineupVerification.officialConfirmed,
    });

    const pushDiagnostic = (entry: BettingSlipMatchDiagnostic) => {
      const enriched = {
        ...entry,
        aiReviewFacts: {
          home: summarizeAiReviewTeamFacts(home),
          away: summarizeAiReviewTeamFacts(away),
          dataQualityScore: dataQuality.score,
        },
      };
      diagnosticMap.set(enriched.eventId, enriched);
      internalDiagnostics.push(enriched);
    };

    // 1. Exclude insufficient recent matches
    if (
      home.last5Matches.length < MIN_MATCHES_PER_TEAM ||
      away.last5Matches.length < MIN_MATCHES_PER_TEAM
    ) {
      const reason = `أقل من ${MIN_MATCHES_PER_TEAM} مباريات مكتملة لأحد الفريقين`;
      recordExclusion(reason);
      pushDiagnostic({
        eventId: match.eventId,
        matchLabel,
        competitionSlug: match.competitionSlug,
        status: 'excluded',
        lambdaHome: poisson.lambdaHome,
        lambdaAway: poisson.lambdaAway,
        allThreeMarketsEvaluated: false,
        homeWinProbPct,
        awayWinProbPct,
        drawProbPct,
        bestWinnerMarketKey,
        bestWinnerProbPct,
        over25ProbPct,
        bttsYesProbPct,
        selectedMarketKey: null,
        selectedMarketLabelAr: null,
        selectedProbPct: null,
        selectionReason: `Excluded: ${reason}`,
      });
      continue;
    }

    // 2. Exclude mathematical / consistency failures
    const poissonCheck = verifyMatchPoissonAudit({ ...prediction, poisson });
    if (
      probabilityValidation.haltBestBet ||
      probabilityValidation.overallStatus === 'failed' ||
      !poissonCheck.audit.allConsistencyChecksPassed
    ) {
      const reason = 'عدم اتساق أو توقف اختبار صلاحية الاحتمالات';
      recordExclusion(reason);
      pushDiagnostic({
        eventId: match.eventId,
        matchLabel,
        competitionSlug: match.competitionSlug,
        status: 'excluded',
        lambdaHome: poisson.lambdaHome,
        lambdaAway: poisson.lambdaAway,
        allThreeMarketsEvaluated: true,
        homeWinProbPct,
        awayWinProbPct,
        drawProbPct,
        bestWinnerMarketKey,
        bestWinnerProbPct,
        over25ProbPct,
        bttsYesProbPct,
        selectedMarketKey: null,
        selectedMarketLabelAr: null,
        selectedProbPct: null,
        selectionReason: `Excluded: ${reason}`,
      });
      continue;
    }

    // 3. Exclude low data quality
    if (dataQuality.score < MIN_DATA_QUALITY_SCORE) {
      const reason = 'بيانات المباراة غير كافية للترشيح الموثوق';
      recordExclusion(reason);
      pushDiagnostic({
        eventId: match.eventId,
        matchLabel,
        competitionSlug: match.competitionSlug,
        status: 'excluded',
        lambdaHome: poisson.lambdaHome,
        lambdaAway: poisson.lambdaAway,
        allThreeMarketsEvaluated: true,
        homeWinProbPct,
        awayWinProbPct,
        drawProbPct,
        bestWinnerMarketKey,
        bestWinnerProbPct,
        over25ProbPct,
        bttsYesProbPct,
        selectedMarketKey: null,
        selectedMarketLabelAr: null,
        selectedProbPct: null,
        selectionReason: `Excluded: ${reason} (DQ=${dataQuality.score})`,
      });
      continue;
    }

    // 4. Exclude unconfirmed friendlies
    if (
      match.category === 'friendly' &&
      (!home.officialLineupVerification.officialConfirmed ||
        !away.officialLineupVerification.officialConfirmed)
    ) {
      const reason = 'مباراة ودية دون تشكيلات رسمية مؤكدة';
      recordExclusion(reason);
      pushDiagnostic({
        eventId: match.eventId,
        matchLabel,
        competitionSlug: match.competitionSlug,
        status: 'excluded',
        lambdaHome: poisson.lambdaHome,
        lambdaAway: poisson.lambdaAway,
        allThreeMarketsEvaluated: true,
        homeWinProbPct,
        awayWinProbPct,
        drawProbPct,
        bestWinnerMarketKey,
        bestWinnerProbPct,
        over25ProbPct,
        bttsYesProbPct,
        selectedMarketKey: null,
        selectedMarketLabelAr: null,
        selectedProbPct: null,
        selectionReason: `Excluded: ${reason}`,
      });
      continue;
    }

    // 5. Exclude unresolved severe player availability conflicts
    const hasSeverePlayerConflict =
      prediction.uncertainKeyPlayerScenarios.some((s) => !s.canMergeScenarios) ||
      home.absenceImpact.conflictCount + away.absenceImpact.conflictCount >= 2;
    if (hasSeverePlayerConflict) {
      const reason = 'تضارب مؤثر في أخبار الغيابات والإصابات';
      recordExclusion(reason);
      pushDiagnostic({
        eventId: match.eventId,
        matchLabel,
        competitionSlug: match.competitionSlug,
        status: 'excluded',
        lambdaHome: poisson.lambdaHome,
        lambdaAway: poisson.lambdaAway,
        allThreeMarketsEvaluated: true,
        homeWinProbPct,
        awayWinProbPct,
        drawProbPct,
        bestWinnerMarketKey,
        bestWinnerProbPct,
        over25ProbPct,
        bttsYesProbPct,
        selectedMarketKey: null,
        selectedMarketLabelAr: null,
        selectedProbPct: null,
        selectionReason: `Excluded: ${reason}`,
      });
      continue;
    }

    // Matches outside the small AI batch remain eligible for a transparent Poisson-only pick.
    // This allows the second slip to use distinct fixtures without pretending they received AI analysis.

    // Evaluate every supported, available market produced by the football-data/Poisson model.
    // Odds are deliberately not read or used anywhere in this selection path.
    const marketCandidates = bestBet.allAnalyzedMarkets.filter((candidate) => candidate.available);
    const evaluatedOptions: EvaluatedMarketOption[] = marketCandidates.map((cand) => {
      const marketKey = cand.marketKey;
      const unifiedProb = cand.poissonProbPct;
      if (!Number.isFinite(unifiedProb) || unifiedProb < 0 || unifiedProb > 100) {
        return {
          marketKey,
          poissonProbPct: unifiedProb,
          modelFormAlignmentPct: cand.modelFormAlignmentPct,
          empiricalProbPct: cand.empiricalProbPct,
          keyPlayerSensitivityPct: cand.keyPlayerSensitivityPct,
          eligible: false,
          ineligibleReason: 'invalid Poisson probability',
        };
      }
      if (unifiedProb < MIN_SLIP_POISSON_PROB_PCT) {
        return {
          marketKey,
          poissonProbPct: unifiedProb,
          modelFormAlignmentPct: cand.modelFormAlignmentPct,
          empiricalProbPct: cand.empiricalProbPct,
          keyPlayerSensitivityPct: cand.keyPlayerSensitivityPct,
          eligible: false,
          ineligibleReason: `prob ${unifiedProb}% < ${MIN_SLIP_POISSON_PROB_PCT}%`,
        };
      }
      const guardReason = getPredictionGuardReason({
        marketKey,
        probabilityPct: unifiedProb,
        drawProbabilityPct: drawProbPct,
        modelFormAlignmentPct: cand.modelFormAlignmentPct,
        empiricalProbabilityPct: cand.empiricalProbPct,
        lambdaHome: poisson.lambdaHome,
        lambdaAway: poisson.lambdaAway,
      });
      if (guardReason) {
        return {
          marketKey,
          poissonProbPct: unifiedProb,
          modelFormAlignmentPct: cand.modelFormAlignmentPct,
          empiricalProbPct: cand.empiricalProbPct,
          keyPlayerSensitivityPct: cand.keyPlayerSensitivityPct,
          eligible: false,
          ineligibleReason: guardReason,
        };
      }
      if (marketKey === 'home_win' && poisson.lambdaHome <= poisson.lambdaAway) {
        return {
          marketKey,
          poissonProbPct: unifiedProb,
          modelFormAlignmentPct: cand.modelFormAlignmentPct,
          empiricalProbPct: cand.empiricalProbPct,
          keyPlayerSensitivityPct: cand.keyPlayerSensitivityPct,
          eligible: false,
          ineligibleReason: 'lambdaHome <= lambdaAway',
        };
      }
      if (marketKey === 'away_win' && poisson.lambdaAway <= poisson.lambdaHome) {
        return {
          marketKey,
          poissonProbPct: unifiedProb,
          modelFormAlignmentPct: cand.modelFormAlignmentPct,
          empiricalProbPct: cand.empiricalProbPct,
          keyPlayerSensitivityPct: cand.keyPlayerSensitivityPct,
          eligible: false,
          ineligibleReason: 'lambdaAway <= lambdaHome',
        };
      }
      return {
        marketKey,
        poissonProbPct: unifiedProb,
        modelFormAlignmentPct: cand.modelFormAlignmentPct,
        empiricalProbPct: cand.empiricalProbPct,
        keyPlayerSensitivityPct: cand.keyPlayerSensitivityPct,
        eligible: true,
        ineligibleReason: null,
      };
    });

    // If AI returned a decision, honor its recommendation (or explicit refusal if data/support weak)
    let chosen: EvaluatedMarketOption | null = null;
    if (aiAnalysis) {
      const { stage1RawAnalysis, stage2Decision } = aiAnalysis;
      if (
        !stage1RawAnalysis.sufficientData ||
        !stage2Decision.hasRecommendation ||
        !stage2Decision.selectedMarketKey
      ) {
        const reason =
          stage2Decision.noBetReasonAr ||
          'رفض الذكاء الاصطناعي ترشيح رهان لعدم كفاية الدعم أو البيانات';
        recordExclusion(reason);
        pushDiagnostic({
          eventId: match.eventId,
          matchLabel,
          competitionSlug: match.competitionSlug,
          status: 'excluded',
          lambdaHome: poisson.lambdaHome,
          lambdaAway: poisson.lambdaAway,
          allThreeMarketsEvaluated: evaluatedOptions.length === 3,
          homeWinProbPct,
          awayWinProbPct,
          drawProbPct,
          bestWinnerMarketKey,
          bestWinnerProbPct,
          over25ProbPct,
          bttsYesProbPct,
          selectedMarketKey: null,
          selectedMarketLabelAr: null,
          selectedProbPct: null,
          selectionReason: `AI Declined Recommendation: ${reason}`,
        });
        continue;
      }

      const aiOpt = evaluatedOptions.find(
        (opt) => opt.marketKey === stage2Decision.selectedMarketKey && opt.eligible
      );
      if (!aiOpt) {
        const rawOpt = evaluatedOptions.find(
          (opt) => opt.marketKey === stage2Decision.selectedMarketKey
        );
        const reason =
          rawOpt?.ineligibleReason ||
          'احتمال السوق المختار من الذكاء الاصطناعي دون الحد الأدنى للورقة (55%)';
        recordExclusion('سوق الذكاء الاصطناعي دون الحد الأدنى الاحتمالي الآمن (55%)');
        pushDiagnostic({
          eventId: match.eventId,
          matchLabel,
          competitionSlug: match.competitionSlug,
          status: 'excluded',
          lambdaHome: poisson.lambdaHome,
          lambdaAway: poisson.lambdaAway,
          allThreeMarketsEvaluated: evaluatedOptions.length === 3,
          homeWinProbPct,
          awayWinProbPct,
          drawProbPct,
          bestWinnerMarketKey,
          bestWinnerProbPct,
          over25ProbPct,
          bttsYesProbPct,
          selectedMarketKey: null,
          selectedMarketLabelAr: null,
          selectedProbPct: null,
          selectionReason: `Excluded AI pick (${stage2Decision.selectedMarketKey}): ${reason}`,
        });
        continue;
      }
      chosen = aiOpt;
    } else {
      const eligibleOptions = evaluatedOptions.filter((opt) => opt.eligible);

      if (eligibleOptions.length === 0) {
        const reason =
          'لم يحقق أي سوق متاح ومدعوم من نموذج Poisson شروط الجودة والحد الأدنى المطلوب';
        recordExclusion(reason);
        pushDiagnostic({
          eventId: match.eventId,
          matchLabel,
          competitionSlug: match.competitionSlug,
          status: 'excluded',
          lambdaHome: poisson.lambdaHome,
          lambdaAway: poisson.lambdaAway,
          allThreeMarketsEvaluated: evaluatedOptions.length === 3,
          homeWinProbPct,
          awayWinProbPct,
          drawProbPct,
          bestWinnerMarketKey,
          bestWinnerProbPct,
          over25ProbPct,
          bttsYesProbPct,
          selectedMarketKey: null,
          selectedMarketLabelAr: null,
          selectedProbPct: null,
          selectionReason: `Excluded after comparing all 3 markets [Win(${bestWinnerMarketKey})=${bestWinnerProbPct}%, Over2.5=${over25ProbPct}%, BTTS=${bttsYesProbPct}%]: none met min prob >=${MIN_SLIP_POISSON_PROB_PCT}% and shared confidence/draw-risk guards must pass.`,
        });
        continue;
      }

      // Fair, symmetric comparison across the eligible markets among the 3:
      // Highest Poisson probability wins directly; near-ties (< 0.5%) break by form alignment.
      eligibleOptions.sort((a, b) => {
        const probDiff = b.poissonProbPct - a.poissonProbPct;
        if (Math.abs(probDiff) >= NEAR_TIE_PROB_DELTA_PCT) {
          return probDiff;
        }
        if (b.modelFormAlignmentPct !== a.modelFormAlignmentPct) {
          return b.modelFormAlignmentPct - a.modelFormAlignmentPct;
        }
        return b.poissonProbPct - a.poissonProbPct;
      });

      chosen = eligibleOptions[0];
    }

    const effectiveConfidenceScore =
      aiAnalysis?.stage1RawAnalysis.dataConfidenceScore ?? dataQuality.score;
    const effectiveConfidenceLabel = aiAnalysis?.stage1RawAnalysis.dataConfidenceLabel;

    // Cross-match statistical support score (zero bookmaker odds, balanced probability + data confidence + alignment)
    const xgBonus =
      home.avgXG !== null && away.avgXG !== null
        ? 4
        : home.avgXG !== null || away.avgXG !== null
          ? 2
          : 0;
    const venueClarityBonus =
      home.last5Home.played >= 2 && away.last5Away.played >= 2 ? 3 : 0;
    const oppClarityBonus =
      home.opponentQualityScore !== null && away.opponentQualityScore !== null ? 3 : 0;
    const sensitivityPenalty = Math.min(8, chosen.keyPlayerSensitivityPct * 0.4);

    const supportScore = Number(
      (
        chosen.poissonProbPct * 0.55 +
        chosen.modelFormAlignmentPct * 0.1 +
        effectiveConfidenceScore * 0.25 +
        xgBonus +
        venueClarityBonus +
        oppClarityBonus -
        sensitivityPenalty
      ).toFixed(1)
    );

    const marketLabelAr = formatMarketLabelAr(
      chosen.marketKey,
      match.homeTeamNameAr,
      match.awayTeamNameAr
    );

    pushDiagnostic({
      eventId: match.eventId,
      matchLabel,
      competitionSlug: match.competitionSlug,
      status: 'qualified_not_top6',
      lambdaHome: poisson.lambdaHome,
      lambdaAway: poisson.lambdaAway,
      allThreeMarketsEvaluated: evaluatedOptions.length === 3,
      homeWinProbPct,
      awayWinProbPct,
      drawProbPct,
      bestWinnerMarketKey,
      bestWinnerProbPct,
      over25ProbPct,
      bttsYesProbPct,
      selectedMarketKey: chosen.marketKey,
      selectedMarketLabelAr: marketLabelAr,
      selectedProbPct: chosen.poissonProbPct,
      selectionReason: aiAnalysis
        ? `AI (${aiAnalysis.modelName}) selected from all available Poisson markets -> Selected ${chosen.marketKey} (${chosen.poissonProbPct}%, confidence ${effectiveConfidenceScore}%, support score ${supportScore}).`
        : `Compared all available Poisson markets -> Selected ${chosen.marketKey} (${chosen.poissonProbPct}%, form alignment ${chosen.modelFormAlignmentPct}%, support score ${supportScore}).`,
    });

    const compMeta = buildCompetitionMeta(match.competitionSlug, match.competitionNameEn);

    qualified.push({
      eventId: match.eventId,
      date: match.date,
      competitionSlug: match.competitionSlug,
      competitionNameAr: match.competitionNameAr,
      competitionNameEn: match.competitionNameEn,
      countryAr: compMeta.countryAr,
      homeTeamId: match.homeTeamId,
      homeTeamNameAr: match.homeTeamNameAr,
      homeTeamNameEn: match.homeTeamNameEn,
      homeLogo: match.homeLogo,
      awayTeamId: match.awayTeamId,
      awayTeamNameAr: match.awayTeamNameAr,
      awayTeamNameEn: match.awayTeamNameEn,
      awayLogo: match.awayLogo,
      marketKey: chosen.marketKey,
      marketLabelAr,
      poissonProbPct: chosen.poissonProbPct,
      statisticalSupportScore: supportScore,
      dataQualityScore: dataQuality.score,
      dataConfidenceScore: effectiveConfidenceScore,
      dataConfidenceLabel: effectiveConfidenceLabel,
      aiPowered: Boolean(aiAnalysis),
      aiProvider: aiAnalysis ? (aiAnalysis.provider ?? 'gemini') : 'poisson',
      aiModelName: aiAnalysis ? aiAnalysis.modelName : null,
      shortExplanationAr:
        aiAnalysis?.stage2Decision.shortExplanationAr ||
        buildShortSlipExplanationAr(chosen.marketKey, prediction),
      rawDailyMatch: match,
    });
  }

  // Rank strictly by statistical support (never bookmaker odds), breaking ties with Poisson prob & data confidence
  qualified.sort((a, b) => {
    if (b.statisticalSupportScore !== a.statisticalSupportScore) {
      return b.statisticalSupportScore - a.statisticalSupportScore;
    }
    if (b.poissonProbPct !== a.poissonProbPct) {
      return b.poissonProbPct - a.poissonProbPct;
    }
    return (b.dataConfidenceScore ?? b.dataQualityScore) - (a.dataConfidenceScore ?? a.dataQualityScore);
  });

  const selections: BettingSlipSelection[] = qualified
    .slice(0, SLIP_TARGET_COUNT)
    .map((item, idx) => {
      const diag = diagnosticMap.get(item.eventId);
      if (diag) {
        diag.status = 'selected';
      }
      return {
        ...item,
        rank: idx + 1,
      };
    });

  // Build a second independent slip from the next-best qualified fixtures.
  // A fixture can appear in only one slip, so no exact match/market bet is repeated.
  const selections2: BettingSlipSelection[] = qualified
    .slice(SLIP_TARGET_COUNT, SLIP_TARGET_COUNT * 2)
    .map((item, idx) => {
      const diag = diagnosticMap.get(item.eventId);
      if (diag) {
        diag.status = 'selected';
      }
      return {
        ...item,
        rank: idx + 1,
      };
    });

  const excludedCount = evaluatedMatches.length - qualified.length;

  const hasGeminiUsed = [...selections, ...selections2].some((s) => s.aiPowered && s.aiProvider !== 'groq');
  const hasGroqUsed = [...selections, ...selections2].some((s) => s.aiPowered && s.aiProvider === 'groq');
  const slipAiLabel =
    hasGeminiUsed && hasGroqUsed
      ? 'Gemini / Groq AI + Poisson'
      : hasGroqUsed
        ? 'Groq AI الاحتياطي + Poisson'
        : 'Gemini AI + Poisson';

  let statusMessage: string;
  if (selections.length === SLIP_TARGET_COUNT && selections2.length === SLIP_TARGET_COUNT) {
    statusMessage = hasAnyAiAnalyzedMatch
      ? `اكتملت ورقتان مستقلتان (${slipAiLabel})، كل واحدة تضم 6 مباريات مختلفة، من أصل ${qualified.length} مباراة مؤهلة بتاريخ ${date}.`
      : `اكتملت ورقتان مستقلتان بنموذج Poisson، كل واحدة تضم 6 مباريات مختلفة، من أصل ${qualified.length} مباراة مؤهلة بتاريخ ${date}.`;
  } else if (selections.length > 0) {
    statusMessage = `توفرت ${selections.length} اختيارات في الورقة 1 و${selections2.length} في الورقة 2 من أصل ${evaluatedMatches.length} مباراة مفحوصة. لم يتم فرض اختيارات ضعيفة لإكمال العدد.`;
  } else {
    statusMessage = `لا توجد اختيارات مؤهلة بتاريخ ${date}: لم تحقق المباريات المفحوصة (${evaluatedMatches.length}) المعايير المطلوبة لأي من الأسواق الثلاثة.`;
  }

  const exclusionReasonsSummary = Array.from(reasonCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  return {
    date,
    totalMatchesFound,
    finishedOrLiveSkipped,
    upcomingAnalyzedCount: evaluatedMatches.length,
    failedFetchCount,
    qualifiedCount: qualified.length,
    excludedCount,
    selectedCount: selections.length,
    selections,
    selectedCount2: selections2.length,
    selections2,
    statusMessage,
    exclusionReasonsSummary,
    methodologyNote: hasAnyAiAnalyzedMatch
      ? 'تم تحليل المباريات المرشحة عبر الذكاء الاصطناعي عند توفره، بينما بقيت المباريات خارج دفعة AI على تقييم Poisson فقط وبشكل معلن. تم تقييم الأسواق الثلاثة المسموحة لكل مباراة واختيار السوق الأنسب إحصائياً دون استخدام الكوط.'
      : 'تم تقييم الأسواق الثلاثة المسموحة لكل مباراة (الفائز دون التعادل، أكثر من 2.5 هدف، BTTS Yes) واختيار الرهان الأعلى دعماً إحصائياً عبر نموذج بواسون دون أي كوط مراهنات.',
    generatedAt: new Date().toISOString(),
    internalDiagnostics,
  };
}
