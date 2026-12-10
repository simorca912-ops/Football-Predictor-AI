import type {
  AbsenceImpactSummary,
  CorrectScorePrediction,
  FullTimeMatrixProbs,
  HalfTimeTeamStats,
  HtFtCode,
  HtFtCombinationProb,
  HtFtMatrixSummary,
  HtFtOutcomeSymbol,
  LineupVerification,
  MatchRecord,
  PlayerAvailabilityStatus,
  PoissonPrediction,
  SplitStats,
  VerifiedPlayerStatus,
} from './types.ts';

function factorial(n: number): number {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

export function poissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.exp(-lambda) * Math.pow(lambda, k)) / factorial(k);
}

/**
 * Finds a score-grid limit from the Poisson tail itself, rather than imposing
 * a fixed football score ceiling. The returned value leaves at most the
 * requested probability mass above the grid for this team's goal count.
 */
export function poissonTailSafeMaxGoals(lambda: number, tailTolerance = 1e-12): number {
  if (!Number.isFinite(lambda) || lambda < 0) {
    throw new Error('Poisson lambda must be finite and non-negative.');
  }
  if (!Number.isFinite(tailTolerance) || tailTolerance <= 0 || tailTolerance >= 1) {
    throw new Error('Poisson tail tolerance must be between 0 and 1.');
  }

  // Starting the recurrence at P(X=0) underflows for large lambda
  // (Math.exp(-lambda) becomes 0), which would otherwise leave the loop
  // running forever. For large rates, use a conservative Chernoff upper
  // bound for P(X >= k) and find a finite score-grid ceiling instead.
  if (lambda > 700) {
    const logTolerance = Math.log(tailTolerance);
    const logChernoffUpperBound = (k: number): number =>
      -lambda + k * (1 + Math.log(lambda) - Math.log(k));

    let low = Math.floor(lambda);
    let high = Math.ceil(lambda) + 1;
    let offset = 1;
    while (logChernoffUpperBound(high) > logTolerance) {
      offset *= 2;
      high = Math.ceil(lambda + offset);
      if (!Number.isSafeInteger(high) || high <= low) {
        throw new Error('Poisson lambda is too large to build a safe score grid.');
      }
    }

    while (high - low > 1) {
      const mid = low + Math.floor((high - low) / 2);
      if (logChernoffUpperBound(mid) <= logTolerance) {
        high = mid;
      } else {
        low = mid;
      }
    }
    return high - 1;
  }

  let probability = Math.exp(-lambda);
  let cumulative = probability;
  let goals = 0;
  while (1 - cumulative > tailTolerance) {
    const previousCumulative = cumulative;
    goals += 1;
    probability *= lambda / goals;
    cumulative += probability;
    if (cumulative === previousCumulative) {
      throw new Error('Poisson tail calculation stopped converging.');
    }
  }
  return goals;
}

export function poissonOver25ProbabilityPct(lambdaHome: number, lambdaAway: number): number {
  if (
    !Number.isFinite(lambdaHome) ||
    !Number.isFinite(lambdaAway) ||
    lambdaHome < 0 ||
    lambdaAway < 0
  ) {
    throw new Error('Expected goals must be finite non-negative values.');
  }
  // Use the same calibrated scoreline distribution as the match report and shortlist.
  return buildUnifiedPoissonMatrix(lambdaHome, lambdaAway, 14).markets.over25Prob;
}

export function statusToArabicLabel(status: PlayerAvailabilityStatus): string {
  switch (status) {
    case 'confirmed_injury':
      return 'إصابة حالية مؤكدة';
    case 'suspended':
      return 'غياب بسبب الإيقاف';
    case 'old_injury_unknown':
      return 'إصابة قديمة غير معروفة الحالة';
    case 'returned_to_play':
      return 'لاعب عاد للمشاركة';
    case 'available':
      return 'لاعب متاح';
    case 'doubtful':
      return 'شكوك';
    case 'insufficient_data':
    default:
      return 'بيانات غير كافية';
  }
}

export interface SinglePlayerImpactResult {
  attDelta: number;
  defDelta: number;
  formulaNote: string;
}

export function computePlayerHypotheticalMultipliers(p: {
  impactRole: VerifiedPlayerStatus['impactRole'];
  seasonAttackShare: number | null;
  seasonDefenseMinuteShare: number | null;
  recentMatchesAnalyzed: number;
  recentStartsInLast5: number;
}): SinglePlayerImpactResult {
  const ATTACK_UNREPLACED_RATIO = 0.5;
  const DEFENSE_UNREPLACED_RATIO = 0.35;

  let attDelta = 0;
  let defDelta = 0;
  const formulaParts: string[] = [];

  if (p.impactRole === 'attack' || p.impactRole === 'both') {
    if (p.seasonAttackShare !== null && p.seasonAttackShare > 0) {
      attDelta = p.seasonAttackShare * ATTACK_UNREPLACED_RATIO;
      formulaParts.push(
        `هجوم: حصة فعلية ${(p.seasonAttackShare * 100).toFixed(1)}% × 0.50 (فجوة البديل) = -${(attDelta * 100).toFixed(1)}%`
      );
    } else if (p.recentMatchesAnalyzed > 0 && p.recentStartsInLast5 > 0) {
      const startRate = p.recentStartsInLast5 / p.recentMatchesAnalyzed;
      const posWeight = p.impactRole === 'attack' ? 0.22 : 0.12;
      attDelta = startRate * posWeight * ATTACK_UNREPLACED_RATIO;
      formulaParts.push(
        `هجوم: مشاركة أساسية (${p.recentStartsInLast5}/${p.recentMatchesAnalyzed}) × وزن المركز (${(posWeight * 100).toFixed(0)}%) × 0.50 = -${(attDelta * 100).toFixed(1)}%`
      );
    }
  }

  if (p.impactRole === 'defense' || p.impactRole === 'both') {
    if (p.seasonDefenseMinuteShare !== null && p.seasonDefenseMinuteShare > 0) {
      const roleScale = p.impactRole === 'defense' ? 1.0 : 0.45;
      defDelta = p.seasonDefenseMinuteShare * roleScale * DEFENSE_UNREPLACED_RATIO;
      formulaParts.push(
        `دفاع: حصة دقائق ${(p.seasonDefenseMinuteShare * 100).toFixed(1)}%${roleScale < 1 ? ' × 0.45 (وسط)' : ''} × 0.35 (فجوة البديل) = +${(defDelta * 100).toFixed(1)}%`
      );
    } else if (p.recentMatchesAnalyzed > 0 && p.recentStartsInLast5 > 0) {
      const startRate = p.recentStartsInLast5 / p.recentMatchesAnalyzed;
      const posWeight = p.impactRole === 'defense' ? 0.2 : 0.1;
      defDelta = startRate * posWeight * DEFENSE_UNREPLACED_RATIO;
      formulaParts.push(
        `دفاع: مشاركة أساسية (${p.recentStartsInLast5}/${p.recentMatchesAnalyzed}) × وزن المركز (${(posWeight * 100).toFixed(0)}%) × 0.35 = +${(defDelta * 100).toFixed(1)}%`
      );
    }
  }

  // A single confirmed absence can never move an attacking/defensive input by more than 10%.
  attDelta = Math.min(0.10, attDelta);
  defDelta = Math.min(0.10, defDelta);

  return {
    attDelta,
    defDelta,
    formulaNote:
      formulaParts.join(' | ') ||
      'مساهمة اللاعب في دقائق/إحصاءات الموسم محدودة جداً أو غير متوفرة رقمياً، لذا بقي الأثر الرياضي محايداً (0%).',
  };
}

export function computeAbsenceImpact(params: {
  verified: boolean;
  verificationStatusText: string;
  verifiedPlayers: VerifiedPlayerStatus[];
  historicalAndReturnedPlayers?: VerifiedPlayerStatus[];
  officialLineup: LineupVerification;
}): AbsenceImpactSummary {
  const {
    verified,
    verificationStatusText,
    verifiedPlayers,
    historicalAndReturnedPlayers = [],
    officialLineup,
  } = params;

  const calculationMethodTitle =
    'منهجية الحساب الرياضي لتأثير الغيابات على الهجوم والدفاع';

  let oldInjuryUnknownCount = 0;
  let returnedToPlayCount = 0;
  for (const hp of historicalAndReturnedPlayers) {
    if (hp.finalStatus === 'old_injury_unknown') oldInjuryUnknownCount++;
    else if (hp.finalStatus === 'returned_to_play') returnedToPlayCount++;
  }

  if (!verified) {
    return {
      verified: false,
      verificationStatusText,
      confirmedOutCount: 0,
      suspendedCount: 0,
      doubtfulCount: 0,
      insufficientDataCount: 0,
      oldInjuryUnknownCount,
      returnedToPlayCount,
      conflictCount: 0,
      attackMultiplier: 1.0,
      defenseMultiplier: 1.0,
      summaryText:
        'بيانات غير كافية — لم تتوفر أخبار حديثة أو نتائج فعلية كافية على مستوى الفريق والموسم الحالي، لذلك لم يُعدّل نموذج Poisson.',
      calculationMethodTitle,
      calculationMethodology: [
        'لم تُطبّق أي نسب تعديل على الهجوم (×1.000) أو الدفاع (×1.000) لعدم توفر نتائج فعلية مسترجعة حديثاً.',
      ],
      keyAbsencesImpactNotes: [],
    };
  }

  let confirmedOutCount = 0;
  let suspendedCount = 0;
  let doubtfulCount = 0;
  let insufficientDataCount = 0;
  let conflictCount = 0;

  let attackFactorProduct = 1.0;
  let defenseFactorProduct = 1.0;
  const notes: string[] = [];
  const methodology: string[] = [
    'التعديل الهجومي: يساوي حصة اللاعب الفعلية من خطورة الفريق الهجومية (xG + xA أو الأهداف والتمريرات أو نسبة المشاركة أساسياً × وزن المركز الهجومي) مضروبةً في معامل عدم التعويض الكامل للبديل (0.50).',
    'التعديل الدفاعي: يساوي حصة اللاعب الفعلية من دقائق خط الدفاع وحراسة المرمى (أو نسبة مشاركته أساسياً في مركز دفاعي) مضروبةً في معامل الفجوة الدفاعية للبديل (0.35).',
    'شروط التطبيق الصارمة: لا يُعدّل نموذج Poisson إلا للاعب المؤثر (أساسي أو صاحب دقائق مؤثرة) المسجل في قائمة الموسم الحالي، وبوجود خبر حديث موثق من مصدرين مستقلين على الأقل دون أي تعارض أو عودة للتدريبات.',
  ];

  // Replacement attenuation constants (non-zero substitute coverage):
  // Attack replacement misses ~50% of absent starter's marginal threat; defense replacement covers ~65% (35% net gap).
  const ATTACK_UNREPLACED_RATIO = 0.5;
  const DEFENSE_UNREPLACED_RATIO = 0.35;


  for (const p of verifiedPlayers) {
    if (p.hasConflict) conflictCount++;
    if (p.finalStatus === 'confirmed_injury') confirmedOutCount++;
    else if (p.finalStatus === 'suspended') suspendedCount++;
    else if (p.finalStatus === 'doubtful') doubtfulCount++;
    else if (p.finalStatus === 'insufficient_data') insufficientDataCount++;
    else if (p.finalStatus === 'old_injury_unknown') oldInjuryUnknownCount++;
    else if (p.finalStatus === 'returned_to_play') returnedToPlayCount++;

    p.attackDeltaPct = 0;
    p.defenseDeltaPct = 0;
    p.impactFormulaNote = null;

    const eligibleForMath =
      !p.hasConflict &&
      p.corroboratedByMultipleSources &&
      p.isKeyPlayer &&
      p.rosterVerified &&
      p.isRecentForMatch &&
      (p.finalStatus === 'confirmed_injury' || p.finalStatus === 'suspended');

    if (!eligibleForMath) {
      if (p.finalStatus === 'old_injury_unknown') {
        p.impactFormulaNote =
          'إصابة قديمة غير معروفة الحالة — استُبعدت من الغيابات الحالية ومن حسابات نموذج بواسون.';
      } else if (p.finalStatus === 'returned_to_play') {
        p.impactFormulaNote =
          'لاعب عاد للمشاركة أو للتشكيلة بعد تاريخ الخبر — استُبعد من الغيابات الحالية.';
      } else if (p.hasConflict) {
        p.impactFormulaNote =
          'لم يُعدّل نموذج بواسون لوجود تعارض أو شكوك بين المصادر.';
      } else if (
        (p.finalStatus === 'confirmed_injury' || p.finalStatus === 'suspended') &&
        !p.corroboratedByMultipleSources
      ) {
        p.impactFormulaNote =
          'لم يُعدّل نموذج بواسون لأن الغياب مرصود من مصدر واحد فقط دون تأكيد ثانٍ مستقل.';
      } else if (
        (p.finalStatus === 'confirmed_injury' || p.finalStatus === 'suspended') &&
        !p.isKeyPlayer
      ) {
        p.impactFormulaNote =
          'اللاعب غير مؤثر إحصائياً في التشكيلة الأساسية (دقائق محدودة جداً) — بقي أثر بواسون محايداً.';
      } else if (p.finalStatus === 'doubtful' || p.finalStatus === 'insufficient_data') {
        p.impactFormulaNote =
          'لم يُحسب له أي تأثير في نموذج بواسون لعدم وجود أدلة حديثة مؤكدة من مصدرين مستقلين.';
      }
      continue;
    }

    const singleImpact = computePlayerHypotheticalMultipliers(p);

    if (singleImpact.attDelta > 0.002 || singleImpact.defDelta > 0.002) {
      p.attackDeltaPct = Number((-singleImpact.attDelta * 100).toFixed(1));
      p.defenseDeltaPct = Number((singleImpact.defDelta * 100).toFixed(1));
      p.impactFormulaNote = singleImpact.formulaNote;

      attackFactorProduct *= 1 - singleImpact.attDelta;
      defenseFactorProduct *= 1 + singleImpact.defDelta;
      notes.push(`${p.playerName} (${p.finalStatusLabel}): ${singleImpact.formulaNote}`);
    } else {
      p.impactFormulaNote =
        'مساهمة اللاعب في دقائق/إحصاءات الموسم محدودة جداً أو غير متوفرة رقمياً، لذا بقي الأثر الرياضي محايداً (0%).';
    }
  }

  // A player omitted from the starting XI is not necessarily unavailable (they may be on the bench).
  // Keep lineup changes visible, but only corroborated current injuries/suspensions may alter lambda.
  if (
    officialLineup.officialConfirmed &&
    officialLineup.missingPreviousStarters.length > 0 &&
    officialLineup.starters.length >= 11
  ) {
    notes.push(
      `التشكيلة الرسمية: ${officialLineup.missingPreviousStarters.length} لاعباً من أساسيي المباراة السابقة غير موجودين في التشكيلة الأساسية؛ لم يُخصم أثرهم من λ لأن عدم البدء لا يثبت الغياب عن قائمة المباراة.`
    );
  }

  // Aggregate player and official-lineup adjustments are capped at ±10% per team.
  // This prevents multiple absences from compounding into an implausibly large lambda shift.
  const attackMultiplier = Number(Math.max(0.90, Math.min(1.0, attackFactorProduct)).toFixed(3));
  const defenseMultiplier = Number(Math.max(1.0, Math.min(1.10, defenseFactorProduct)).toFixed(3));

  const hasMathChange = attackMultiplier !== 1.0 || defenseMultiplier !== 1.0;

  let summaryText =
    'لم تثبت غيابات حديثة مؤثرة تعدّل القوة الهجومية أو الدفاعية — لم يُعدّل نموذج Poisson.';
  if (hasMathChange) {
    summaryText = `تعديل رياضي مبرر: معامل الهجوم ×${attackMultiplier.toFixed(3)} · معامل استقبال الأهداف ×${defenseMultiplier.toFixed(3)}`;
  } else if (insufficientDataCount > 0 || conflictCount > 0 || doubtfulCount > 0) {
    summaryText =
      'لا توجد غيابات مؤكدة من مصدرين مستقلين — الحالات المرصودة إما قيد الشك أو ذات بيانات غير كافية، لذا لم يُعدّل نموذج Poisson.';
  }

  return {
    verified: true,
    verificationStatusText,
    confirmedOutCount,
    suspendedCount,
    doubtfulCount,
    insufficientDataCount,
    oldInjuryUnknownCount,
    returnedToPlayCount,
    conflictCount,
    attackMultiplier,
    defenseMultiplier,
    summaryText,
    calculationMethodTitle,
    calculationMethodology: methodology,
    keyAbsencesImpactNotes: notes,
  };
}

export function computeSplitStats(matches: MatchRecord[]): SplitStats {
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let cleanSheets = 0;

  for (const m of matches) {
    if (m.result === 'W') wins++;
    else if (m.result === 'D') draws++;
    else losses++;
    goalsFor += m.goalsFor;
    goalsAgainst += m.goalsAgainst;
    if (m.goalsAgainst === 0) cleanSheets++;
  }

  const played = matches.length;
  return {
    played,
    wins,
    draws,
    losses,
    goalsFor,
    goalsAgainst,
    avgGoalsFor: played > 0 ? Number((goalsFor / played).toFixed(2)) : null,
    avgGoalsAgainst: played > 0 ? Number((goalsAgainst / played).toFixed(2)) : null,
    cleanSheets,
  };
}

export const TEAM_STRENGTH_SHRINKAGE_PRIOR_MATCHES = 12;

/** Shrinks noisy team strength estimates toward league average (1.0) according to sample size. */
export function shrinkTeamStrength(
  strength: number,
  sampleMatches: number,
  priorMatches = TEAM_STRENGTH_SHRINKAGE_PRIOR_MATCHES
): number {
  if (!Number.isFinite(strength)) throw new Error('Team strength must be finite.');
  if (!Number.isFinite(sampleMatches) || sampleMatches < 0) {
    throw new Error('Team sample size must be a finite non-negative value.');
  }
  if (!Number.isFinite(priorMatches) || priorMatches < 0) {
    throw new Error('Shrinkage prior must be a finite non-negative value.');
  }
  if (priorMatches === 0) return Number(strength.toFixed(3));
  const reliability = sampleMatches / (sampleMatches + priorMatches);
  return Number((1 + (strength - 1) * reliability).toFixed(3));
}

export interface ShrunkPoissonInput {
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
  priorMatches?: number;
  allowExceptionalWinProbability?: boolean;
}

/**
 * Shared production/backtest prediction path. Keep shrinkage, rank adjustment,
 * and Poisson conversion in one implementation so both paths stay identical.
 */
export function calculateShrunkPoissonPrediction(input: ShrunkPoissonInput): {
  homeStrengths: ReturnType<typeof applyLeagueRankAdjustment>;
  awayStrengths: ReturnType<typeof applyLeagueRankAdjustment>;
  poisson: PoissonPrediction;
} {
  const priorMatches = input.priorMatches ?? TEAM_STRENGTH_SHRINKAGE_PRIOR_MATCHES;
  const homeStrengths = applyLeagueRankAdjustment({
    attackStrength: shrinkTeamStrength(input.homeAttackStrength, input.homeSampleMatches, priorMatches),
    defenseStrength: shrinkTeamStrength(input.homeDefenseStrength, input.homeSampleMatches, priorMatches),
    teamRank: input.homeRank,
    opponentRank: input.awayRank,
    leagueSize: input.leagueSize,
  });
  const awayStrengths = applyLeagueRankAdjustment({
    attackStrength: shrinkTeamStrength(input.awayAttackStrength, input.awaySampleMatches, priorMatches),
    defenseStrength: shrinkTeamStrength(input.awayDefenseStrength, input.awaySampleMatches, priorMatches),
    teamRank: input.awayRank,
    opponentRank: input.homeRank,
    leagueSize: input.leagueSize,
  });
  const poisson = calculatePoissonPrediction({
    homeAttackStrength: homeStrengths.attackStrength,
    homeDefenseStrength: homeStrengths.defenseStrength,
    awayAttackStrength: awayStrengths.attackStrength,
    awayDefenseStrength: awayStrengths.defenseStrength,
    leagueAvgHomeGoals: input.leagueAvgHomeGoals,
    leagueAvgAwayGoals: input.leagueAvgAwayGoals,
    usedLeagueBaselineFallback: input.usedLeagueBaselineFallback,
    allowExceptionalWinProbability: input.allowExceptionalWinProbability,
  });
  return { homeStrengths, awayStrengths, poisson };
}

export interface StrengthInput {
  last5Matches: MatchRecord[];
  last10Matches?: MatchRecord[];
  venueMatchesLast5: MatchRecord[];
  venueMatchesLast10?: MatchRecord[];
  seasonVenueSplit: SplitStats | null;
  seasonOverallSplit?: SplitStats | null;
  leagueAvgScoredForVenue: number;
  leagueAvgConcededForVenue: number;
  congestionPenaltyFactor: number;
  venue?: 'home' | 'away';
  /** Research-tunable exponential recency decay; defaults to the production value. */
  recencyDecay?: number;
  /** Research-tunable recent-form share when season-wide stats are reliable; defaults to 0.40. */
  recentOverallBlendWeight?: number;
}

export function computeTeamStrengths(input: StrengthInput): {
  attackStrength: number;
  defenseStrength: number;
  rawAttackStrength: number;
  rawDefenseStrength: number;
  opponentQualityScore: number | null;
  opponentQualityLabel: string;
} {
  const {
    last5Matches,
    last10Matches,
    venueMatchesLast5,
    venueMatchesLast10,
    seasonVenueSplit,
    seasonOverallSplit,
    leagueAvgScoredForVenue,
    leagueAvgConcededForVenue,
    congestionPenaltyFactor,
    venue = 'home',
  } = input;
  const recencyDecay = Number.isFinite(input.recencyDecay)
    ? Math.max(0.5, Math.min(1, input.recencyDecay!))
    : 0.82;
  const recentOverallBlendWeight = Number.isFinite(input.recentOverallBlendWeight)
    ? Math.max(0.2, Math.min(0.6, input.recentOverallBlendWeight!))
    : 0.40;
  const seasonOverallBlendWeight = 0.70 - recentOverallBlendWeight;

  let weightSum = 0;
  let weightedGF = 0;
  let weightedGA = 0;
  let weightedXG = 0;
  let weightedXGA = 0;
  let xgWeightSum = 0;
  let xgMatchesUsed = 0;
  let oppPpgSum = 0;
  let oppPpgCount = 0;
  let weightedFormPoints = 0;
  let formWeightSum = 0;

  // last5Matches is assembled oldest-to-newest from the schedule, so newer results receive larger weights.
  const recentMatches = (last10Matches?.length ? last10Matches : last5Matches).slice(-10);
  const n = recentMatches.length;

  // Exponential decay over up to ten matches: newest=1, each older match=recencyDecay^age (default 0.82).
  // The chronological order is oldest-to-newest in the ESPN schedule collector.
  recentMatches.forEach((m, idx) => {
    const age = n - 1 - idx;
    const recencyW = Math.pow(recencyDecay, age);
    let oppFactorAttack = 1.0;
    let oppFactorDefense = 1.0;
    if (m.opponentPPG !== null && Number.isFinite(m.opponentPPG)) {
      oppPpgSum += m.opponentPPG;
      oppPpgCount++;
      const normalized = Math.max(0.75, Math.min(1.25, m.opponentPPG / 1.35));
      oppFactorAttack = 0.85 + 0.15 * normalized;
      oppFactorDefense = 1.15 - 0.15 * normalized;
    }

    weightedGF += m.goalsFor * recencyW * oppFactorAttack;
    weightedGA += m.goalsAgainst * recencyW * oppFactorDefense;
    if (
      m.xG !== null && Number.isFinite(m.xG) && m.xG >= 0 &&
      m.xGA !== null && Number.isFinite(m.xGA) && m.xGA >= 0
    ) {
      weightedXG += m.xG * recencyW * oppFactorAttack;
      weightedXGA += m.xGA * recencyW * oppFactorDefense;
      xgWeightSum += recencyW;
      xgMatchesUsed += 1;
    }
    weightedFormPoints += (m.result === 'W' ? 3 : m.result === 'D' ? 1 : 0) * recencyW;
    formWeightSum += recencyW;
    weightSum += recencyW;
  });

  const recentAvgGF = weightSum > 0 ? weightedGF / weightSum : leagueAvgScoredForVenue;
  const recentAvgGA = weightSum > 0 ? weightedGA / weightSum : leagueAvgConcededForVenue;

  let venueAvgGF = recentAvgGF;
  let venueAvgGA = recentAvgGA;

  const recentVenueMatches = (venueMatchesLast10?.length ? venueMatchesLast10 : venueMatchesLast5).slice(-10);
  const recentVenuePlayed = recentVenueMatches.length;
  const venueWeightSum = recentVenueMatches.reduce((sum, _match, idx) =>
    sum + Math.pow(recencyDecay, recentVenuePlayed - 1 - idx), 0);
  const recentVenueGF =
    recentVenuePlayed > 0
      ? recentVenueMatches.reduce((sum, match, idx) =>
          sum + match.goalsFor * Math.pow(recencyDecay, recentVenuePlayed - 1 - idx), 0) / venueWeightSum
      : null;
  const recentVenueGA =
    recentVenuePlayed > 0
      ? recentVenueMatches.reduce((sum, match, idx) =>
          sum + match.goalsAgainst * Math.pow(recencyDecay, recentVenuePlayed - 1 - idx), 0) / venueWeightSum
      : null;

  if (
    seasonVenueSplit &&
    seasonVenueSplit.played >= 3 &&
    seasonVenueSplit.avgGoalsFor !== null &&
    seasonVenueSplit.avgGoalsAgainst !== null
  ) {
    if (recentVenueGF !== null && recentVenueGA !== null) {
      venueAvgGF = 0.65 * seasonVenueSplit.avgGoalsFor + 0.35 * recentVenueGF;
      venueAvgGA = 0.65 * seasonVenueSplit.avgGoalsAgainst + 0.35 * recentVenueGA;
    } else {
      venueAvgGF = seasonVenueSplit.avgGoalsFor;
      venueAvgGA = seasonVenueSplit.avgGoalsAgainst;
    }
  } else if (recentVenueGF !== null && recentVenueGA !== null) {
    venueAvgGF = recentVenueGF;
    venueAvgGA = recentVenueGA;
  }

  // Use full-season scoring/conceding as a stable baseline alongside recent form and venue splits.
  // When season totals are unavailable, retain the previous recent/venue blend without inventing data.
  const hasReliableSeasonOverall = Boolean(
    seasonOverallSplit &&
    seasonOverallSplit.played >= 5 &&
    seasonOverallSplit.avgGoalsFor !== null &&
    seasonOverallSplit.avgGoalsAgainst !== null
  );
  const blendedGF = hasReliableSeasonOverall
    ? recentOverallBlendWeight * recentAvgGF + 0.30 * venueAvgGF + seasonOverallBlendWeight * seasonOverallSplit!.avgGoalsFor!
    : 0.55 * recentAvgGF + 0.45 * venueAvgGF;
  const blendedGA = hasReliableSeasonOverall
    ? recentOverallBlendWeight * recentAvgGA + 0.30 * venueAvgGA + seasonOverallBlendWeight * seasonOverallSplit!.avgGoalsAgainst!
    : 0.55 * recentAvgGA + 0.45 * venueAvgGA;

  // xG is a secondary signal for exact-goal expectations, not a replacement for
  // actual scoring. Require at least 3 paired xG/xGA matches in the recent sample;
  // otherwise retain the established goals-only calculation without imputing data.
  const hasReliableRecentXg = xgMatchesUsed >= 3 && xgWeightSum > 0;
  const xgBlendWeight = hasReliableRecentXg ? 0.25 : 0;
  const recentXG = hasReliableRecentXg ? weightedXG / xgWeightSum : blendedGF;
  const recentXGA = hasReliableRecentXg ? weightedXGA / xgWeightSum : blendedGA;
  const expectedGoalsFor = (1 - xgBlendWeight) * blendedGF + xgBlendWeight * recentXG;
  const expectedGoalsAgainst = (1 - xgBlendWeight) * blendedGA + xgBlendWeight * recentXGA;

  const baseScored = Math.max(0.6, leagueAvgScoredForVenue);
  const baseConceded = Math.max(0.6, leagueAvgConcededForVenue);

  const rawAttack = (expectedGoalsFor / baseScored) * congestionPenaltyFactor;
  const rawDefense = (expectedGoalsAgainst / baseConceded) / Math.max(0.9, congestionPenaltyFactor);

  const baseAttackStrength = 0.85 * rawAttack + 0.15;
  const baseDefenseStrength = 0.85 * rawDefense + 0.15;

  // Results form is a secondary signal, not a replacement for goals/xG. Keep its influence bounded
  // so a short winning/losing streak cannot dominate the venue and scoring evidence.
  const recentFormPpg = formWeightSum > 0 ? weightedFormPoints / formWeightSum : 1.35;
  const formMultiplier = Math.max(0.92, Math.min(1.08, 1 + (recentFormPpg - 1.35) * 0.05));

  // Season venue results add a small, bounded signal on top of season goal averages.
  // A home team unbeaten across at least five home matches receives only a modest extra signal.
  const seasonVenuePpg =
    seasonVenueSplit && seasonVenueSplit.played >= 3
      ? (seasonVenueSplit.wins * 3 + seasonVenueSplit.draws) / seasonVenueSplit.played
      : null;
  const seasonVenueRecordMultiplier =
    seasonVenuePpg === null
      ? 1
      : Math.max(0.975, Math.min(1.025, 1 + (seasonVenuePpg - 1.35) * 0.012));
  const unbeatenHomeBonus =
    venue === 'home' &&
    seasonVenueSplit !== null &&
    seasonVenueSplit.played >= 5 &&
    seasonVenueSplit.losses === 0
      ? 1.01
      : 1;
  const combinedStrengthMultiplier = formMultiplier * seasonVenueRecordMultiplier * unbeatenHomeBonus;

  const rawAttackStrength = Number(
    Math.max(0.45, Math.min(2.15, baseAttackStrength * combinedStrengthMultiplier)).toFixed(3)
  );
  const rawDefenseStrength = Number(
    Math.max(0.45, Math.min(2.15, baseDefenseStrength / combinedStrengthMultiplier)).toFixed(3)
  );

  // Use the full available season sample, falling back to the actual recent sample when season data is absent.
  // The prior of 12 matches was selected on the training segment and improved the untouched chronological holdout.
  const strengthSampleMatches = Math.max(seasonOverallSplit?.played ?? 0, seasonVenueSplit?.played ?? 0, recentMatches.length);
  const attackStrength = shrinkTeamStrength(rawAttackStrength, strengthSampleMatches);
  const defenseStrength = shrinkTeamStrength(rawDefenseStrength, strengthSampleMatches);

  const opponentQualityScore = oppPpgCount > 0 ? Number((oppPpgSum / oppPpgCount).toFixed(2)) : null;
  let opponentQualityLabel = 'غير متاح';
  if (opponentQualityScore !== null) {
    if (opponentQualityScore >= 1.75) opponentQualityLabel = 'منافسون أقوياء جداً';
    else if (opponentQualityScore >= 1.35) opponentQualityLabel = 'منافسون متوسطون إلى أقوياء';
    else if (opponentQualityScore >= 1.0) opponentQualityLabel = 'منافسون متوسطون';
    else opponentQualityLabel = 'منافسون من النصف السفلي';
  }

  return {
    attackStrength,
    defenseStrength,
    rawAttackStrength,
    rawDefenseStrength,
    opponentQualityScore,
    opponentQualityLabel,
  };
}

/**
 * Builds every market directly from the independent Poisson score matrix.
 * No outcome-class reweighting is applied: scoreline probabilities and
 * expected goals remain faithful to the supplied lambda values.
 */
export function buildUnifiedPoissonMatrix(
  lambdaHome: number,
  lambdaAway: number,
  maxGoals = 14,
  options: { allowExceptionalWinProbability?: boolean } = {}
): {
  markets: FullTimeMatrixProbs;
  topCorrectScores: CorrectScorePrediction[];
} {
  // Backward-compatible argument only; it no longer changes Poisson probabilities.
  void options;
  if (!Number.isInteger(maxGoals) || maxGoals < 0) {
    throw new Error('Minimum Poisson grid size must be a non-negative integer.');
  }
  // The legacy maxGoals argument is now only a minimum. Expand the grid until
  // each team's omitted Poisson tail is negligible, with no fixed score ceiling.
  const effectiveMaxGoals = Math.max(
    maxGoals,
    poissonTailSafeMaxGoals(lambdaHome),
    poissonTailSafeMaxGoals(lambdaAway)
  );
  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let homeScore1Plus = 0;
  let awayScore1Plus = 0;
  let homeZeroGoals = 0;
  let awayZeroGoals = 0;
  let bttsYes = 0;
  let homeOver15 = 0;
  let awayOver15 = 0;
  let totalMass = 0;
  let expectedGoalsSum = 0;

  const scoreProbs: CorrectScorePrediction[] = [];
  let rawMass = 0;

  for (let h = 0; h <= effectiveMaxGoals; h++) {
    const ph = poissonPmf(h, lambdaHome);
    for (let a = 0; a <= effectiveMaxGoals; a++) {
      const p = ph * poissonPmf(a, lambdaAway);
      rawMass += p;
      scoreProbs.push({ homeGoals: h, awayGoals: a, probability: p });
    }
  }

  // Retain the legacy options argument for call-site compatibility.
  // It no longer changes the independent Poisson distribution.

  for (const score of scoreProbs) {
    const h = score.homeGoals;
    const a = score.awayGoals;
    const p = score.probability;
    totalMass += p;
    expectedGoalsSum += (h + a) * p;

    if (h > a) homeWin += p;
    else if (h === a) draw += p;
    else awayWin += p;

    const totalGoals = h + a;
    if (totalGoals >= 2) over15 += p;
    if (totalGoals >= 3) over25 += p;
    if (totalGoals >= 4) over35 += p;

    if (h === 0) homeZeroGoals += p;
    if (a === 0) awayZeroGoals += p;
    if (h >= 1) homeScore1Plus += p;
    if (a >= 1) awayScore1Plus += p;
    if (h >= 1 && a >= 1) bttsYes += p;
    if (h >= 2) homeOver15 += p;
    if (a >= 2) awayOver15 += p;
  }

  const norm = totalMass > 0 ? totalMass : 1;
  const toPct = (val: number) => Number(((val / norm) * 100).toFixed(1));

  const homeWinProb = toPct(homeWin);
  const drawProb = toPct(draw);
  const awayWinProb = Number(Math.max(0, 100 - homeWinProb - drawProb).toFixed(1));

  const over15Prob = toPct(over15);
  const under15Prob = Number(Math.max(0, 100 - over15Prob).toFixed(1));
  const over25Prob = toPct(over25);
  const under25Prob = Number(Math.max(0, 100 - over25Prob).toFixed(1));
  const over35Prob = toPct(over35);
  const under35Prob = Number(Math.max(0, 100 - over35Prob).toFixed(1));
  const bttsYesProb = toPct(bttsYes);
  const bttsNoProb = Number(Math.max(0, 100 - bttsYesProb).toFixed(1));

  const homeScore1PlusProb = toPct(homeScore1Plus);
  const awayScore1PlusProb = toPct(awayScore1Plus);
  const homeZeroGoalsProb = toPct(homeZeroGoals);
  const awayZeroGoalsProb = toPct(awayZeroGoals);
  const homeOver15Prob = toPct(homeOver15);
  const homeUnder15Prob = Number(Math.max(0, 100 - homeOver15Prob).toFixed(1));
  const awayOver15Prob = toPct(awayOver15);
  const awayUnder15Prob = Number(Math.max(0, 100 - awayOver15Prob).toFixed(1));

  scoreProbs.sort((x, y) => y.probability - x.probability);
  const topCorrectScores = scoreProbs.slice(0, 5).map((s) => ({
    homeGoals: s.homeGoals,
    awayGoals: s.awayGoals,
    probability: Number(((s.probability / norm) * 100).toFixed(1)),
  }));
  const top5CorrectScoresSumPct = Number(
    topCorrectScores.reduce((sum, s) => sum + s.probability, 0).toFixed(1)
  );

  const rawMatrixMassPct = Number((Math.min(1, rawMass) * 100).toFixed(2));
  const truncationResidualPct = Number(Math.max(0, 100 - rawMatrixMassPct).toFixed(2));
  const expectedTotalGoals = Number((expectedGoalsSum / norm).toFixed(2));

  return {
    markets: {
      maxGoalsGrid: effectiveMaxGoals,
      rawMatrixMassPct,
      truncationResidualPct,
      homeWinProb,
      drawProb,
      awayWinProb,
      over15Prob,
      under15Prob,
      over25Prob,
      under25Prob,
      over35Prob,
      under35Prob,
      bttsYesProb,
      bttsNoProb,
      homeScore1PlusProb,
      awayScore1PlusProb,
      homeOver15Prob,
      homeUnder15Prob,
      awayOver15Prob,
      awayUnder15Prob,
      top5CorrectScoresSumPct,
      expectedTotalGoals,
      homeZeroGoalsProb,
      awayZeroGoalsProb,
    },
    topCorrectScores,
  };
}

export interface LeagueRankAdjustmentInput {
  attackStrength: number;
  defenseStrength: number;
  teamRank: number | null;
  opponentRank: number | null;
  leagueSize: number;
}

/**
 * Apply a small, bounded standings signal to pre-match team strength.
 * A better-ranked team receives a modest attack boost and lower defensive-weakness
 * factor. Missing, invalid, or tied ranks leave the original strengths unchanged.
 */
export function applyLeagueRankAdjustment(input: LeagueRankAdjustmentInput): {
  attackStrength: number;
  defenseStrength: number;
  multiplier: number;
} {
  const { attackStrength, defenseStrength, teamRank, opponentRank, leagueSize } = input;
  if (
    !Number.isFinite(teamRank) || !Number.isFinite(opponentRank) ||
    (teamRank as number) <= 0 || (opponentRank as number) <= 0 ||
    !Number.isFinite(leagueSize) || leagueSize < 2 ||
    teamRank === opponentRank
  ) {
    return { attackStrength, defenseStrength, multiplier: 1 };
  }

  const rankGap = (opponentRank as number) - (teamRank as number);
  const normalizedGap = Math.max(-1, Math.min(1, rankGap / (leagueSize - 1)));
  const multiplier = Number(Math.exp(normalizedGap * Math.log(1.08)).toFixed(4));

  return {
    attackStrength: Number((attackStrength * multiplier).toFixed(3)),
    defenseStrength: Number((defenseStrength / multiplier).toFixed(3)),
    multiplier,
  };
}

/**
 * Summarizes the current-season home record from the provider's season split.
 * Opponent strength is deliberately limited to the latest available home match sample,
 * because the season aggregate does not contain the full opponent-by-opponent list.
 */
export function buildSeasonHomeRecordNote(
  teamName: string,
  seasonHome: SplitStats | null,
  recentHomeMatches: MatchRecord[] = []
): string | null {
  if (!seasonHome || seasonHome.played <= 0) return null;

  const record = `${seasonHome.wins} فوز، ${seasonHome.draws} تعادل، ${seasonHome.losses} هزيمة من ${seasonHome.played} مباراة منزلية هذا الموسم`;
  const unbeatenNote =
    seasonHome.losses === 0
      ? seasonHome.played >= 5
        ? 'لم يُهزم على أرضه هذا الموسم حسب سجل الموسم المتاح'
        : 'لم يسجل هزيمة في المباريات المنزلية المتاحة، لكن العينة ما زالت صغيرة'
      : `تعرض لـ${seasonHome.losses} هزيمة على أرضه هذا الموسم`;
  const goalNote = `سجل ${seasonHome.goalsFor} واستقبل ${seasonHome.goalsAgainst} هدفاً (متوسط ${seasonHome.avgGoalsFor ?? 'غير متاح'} له و${seasonHome.avgGoalsAgainst ?? 'غير متاح'} عليه)`;

  const opponentPpgValues = recentHomeMatches
    .map((match) => match.opponentPPG)
    .filter((value): value is number => value !== null && Number.isFinite(value) && value >= 0);
  const opponentNote =
    opponentPpgValues.length > 0
      ? `قوة الخصوم في آخر ${recentHomeMatches.length} مباريات منزلية متاحة: متوسط نقاط الخصم ${(
          opponentPpgValues.reduce((sum, value) => sum + value, 0) / opponentPpgValues.length
        ).toFixed(2)} من ${opponentPpgValues.length} خصماً موثقاً`
      : 'قوة خصوم الموسم داخل الميدان غير متاحة بشكل كامل، لذلك لم تُقدّر تخميناً';

  return `سجل ${teamName} المنزلي: ${record}؛ ${unbeatenNote}؛ ${goalNote}؛ ${opponentNote}.`;
}

export function calculatePoissonPrediction(params: {
  homeAttackStrength: number;
  homeDefenseStrength: number;
  awayAttackStrength: number;
  awayDefenseStrength: number;
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  usedLeagueBaselineFallback: boolean;
  allowExceptionalWinProbability?: boolean;
}): PoissonPrediction {
  const {
    homeAttackStrength,
    homeDefenseStrength,
    awayAttackStrength,
    awayDefenseStrength,
    leagueAvgHomeGoals,
    leagueAvgAwayGoals,
    usedLeagueBaselineFallback,
    allowExceptionalWinProbability,
  } = params;

  const rawLambdaHome = homeAttackStrength * awayDefenseStrength * leagueAvgHomeGoals;
  const rawLambdaAway = awayAttackStrength * homeDefenseStrength * leagueAvgAwayGoals;

  const lambdaHome = Number(Math.max(0.25, Math.min(4.2, rawLambdaHome)).toFixed(2));
  const lambdaAway = Number(Math.max(0.25, Math.min(4.2, rawLambdaAway)).toFixed(2));

  const { markets, topCorrectScores } = buildUnifiedPoissonMatrix(lambdaHome, lambdaAway, 14, {
    allowExceptionalWinProbability,
  });

  return {
    lambdaHome,
    lambdaAway,
    homeWinProb: markets.homeWinProb,
    drawProb: markets.drawProb,
    awayWinProb: markets.awayWinProb,
    over15Prob: markets.over15Prob,
    over25Prob: markets.over25Prob,
    under35Prob: markets.under35Prob,
    bttsYesProb: markets.bttsYesProb,
    bttsNoProb: markets.bttsNoProb,
    topCorrectScores,
    leagueAvgHomeGoals: Number(leagueAvgHomeGoals.toFixed(2)),
    leagueAvgAwayGoals: Number(leagueAvgAwayGoals.toFixed(2)),
    usedLeagueBaselineFallback,
    unifiedMarkets: markets,
  };
}

const HT_FT_ORDER: HtFtCode[] = [
  '1/1',
  '1/X',
  '1/2',
  'X/1',
  'X/X',
  'X/2',
  '2/1',
  '2/X',
  '2/2',
];

function getHtFtLabels(
  code: HtFtCode,
  homeNameAr: string,
  awayNameAr: string
): { labelAr: string; descriptionAr: string } {
  switch (code) {
    case '1/1':
      return {
        labelAr: `${homeNameAr} / ${homeNameAr}`,
        descriptionAr: `فوز ${homeNameAr} في الشوط الأول ونهاية المباراة`,
      };
    case '1/X':
      return {
        labelAr: `${homeNameAr} / تعادل`,
        descriptionAr: `تقدم ${homeNameAr} في الشوط الأول ثم تعادل في النهاية`,
      };
    case '1/2':
      return {
        labelAr: `${homeNameAr} / ${awayNameAr}`,
        descriptionAr: `تقدم ${homeNameAr} في الشوط الأول ثم ريمونتادا وفوز ${awayNameAr}`,
      };
    case 'X/1':
      return {
        labelAr: `تعادل / ${homeNameAr}`,
        descriptionAr: `تعادل في الشوط الأول ثم فوز ${homeNameAr} في النهاية`,
      };
    case 'X/X':
      return {
        labelAr: 'تعادل / تعادل',
        descriptionAr: 'تعادل في الشوط الأول وتعادل في نهاية المباراة',
      };
    case 'X/2':
      return {
        labelAr: `تعادل / ${awayNameAr}`,
        descriptionAr: `تعادل في الشوط الأول ثم فوز ${awayNameAr} في النهاية`,
      };
    case '2/1':
      return {
        labelAr: `${awayNameAr} / ${homeNameAr}`,
        descriptionAr: `تقدم ${awayNameAr} في الشوط الأول ثم ريمونتادا وفوز ${homeNameAr}`,
      };
    case '2/X':
      return {
        labelAr: `${awayNameAr} / تعادل`,
        descriptionAr: `تقدم ${awayNameAr} في الشوط الأول ثم تعادل في النهاية`,
      };
    case '2/2':
      return {
        labelAr: `${awayNameAr} / ${awayNameAr}`,
        descriptionAr: `فوز ${awayNameAr} في الشوط الأول ونهاية المباراة`,
      };
  }
}

function normalizeProbabilitiesTo100(rawValues: number[]): number[] {
  const sumRaw = rawValues.reduce((acc, v) => acc + v, 0);
  const norm = sumRaw > 0 ? sumRaw : 1;
  const pcts = rawValues.map((v) => Number(((v / norm) * 100).toFixed(1)));
  const currentSum = pcts.reduce((acc, v) => acc + v, 0);
  const diff = Number((100 - currentSum).toFixed(1));
  if (diff !== 0 && pcts.length > 0) {
    let maxIdx = 0;
    for (let i = 1; i < pcts.length; i++) {
      if (pcts[i] > pcts[maxIdx]) maxIdx = i;
    }
    pcts[maxIdx] = Number(Math.max(0, pcts[maxIdx] + diff).toFixed(1));
  }
  return pcts;
}

export function buildHtFtPoissonMatrix(params: {
  lambdaHome1H: number;
  lambdaAway1H: number;
  lambdaHome2H: number;
  lambdaAway2H: number;
  homeNameAr: string;
  awayNameAr: string;
  maxHalfGoals?: number;
}): HtFtMatrixSummary {
  if (
    !Number.isFinite(params.lambdaHome1H) ||
    !Number.isFinite(params.lambdaAway1H) ||
    !Number.isFinite(params.lambdaHome2H) ||
    !Number.isFinite(params.lambdaAway2H)
  ) {
    throw new Error(
      'قيم الأهداف المتوقعة للشوطين الأول والثاني غير صالحة (NaN/Infinity) لحساب مصفوفة بواسون.'
    );
  }

  const maxG = params.maxHalfGoals ?? 8;
  const lH1 = Number(Math.max(0.08, Math.min(2.6, params.lambdaHome1H)).toFixed(2));
  const lA1 = Number(Math.max(0.08, Math.min(2.6, params.lambdaAway1H)).toFixed(2));
  const lH2 = Number(Math.max(0.08, Math.min(2.8, params.lambdaHome2H)).toFixed(2));
  const lA2 = Number(Math.max(0.08, Math.min(2.8, params.lambdaAway2H)).toFixed(2));

  const ph1 = Array.from({ length: maxG + 1 }, (_, k) => poissonPmf(k, lH1));
  const pa1 = Array.from({ length: maxG + 1 }, (_, k) => poissonPmf(k, lA1));
  const ph2 = Array.from({ length: maxG + 1 }, (_, k) => poissonPmf(k, lH2));
  const pa2 = Array.from({ length: maxG + 1 }, (_, k) => poissonPmf(k, lA2));

  const counts: Record<HtFtCode, number> = {
    '1/1': 0,
    '1/X': 0,
    '1/2': 0,
    'X/1': 0,
    'X/X': 0,
    'X/2': 0,
    '2/1': 0,
    '2/X': 0,
    '2/2': 0,
  };

  for (let h1 = 0; h1 <= maxG; h1++) {
    for (let a1 = 0; a1 <= maxG; a1++) {
      const p1H = ph1[h1] * pa1[a1];
      if (p1H < 1e-12) continue;
      const htSym: HtFtOutcomeSymbol = h1 > a1 ? '1' : h1 === a1 ? 'X' : '2';

      for (let h2 = 0; h2 <= maxG; h2++) {
        for (let a2 = 0; a2 <= maxG; a2++) {
          const p = p1H * ph2[h2] * pa2[a2];
          const ftH = h1 + h2;
          const ftA = a1 + a2;
          const ftSym: HtFtOutcomeSymbol = ftH > ftA ? '1' : ftH === ftA ? 'X' : '2';
          const code = `${htSym}/${ftSym}` as HtFtCode;
          counts[code] += p;
        }
      }
    }
  }

  const rawArray = HT_FT_ORDER.map((c) => counts[c]);
  const normalizedArray = normalizeProbabilitiesTo100(rawArray);

  const combinations: HtFtCombinationProb[] = HT_FT_ORDER.map((code, idx) => {
    const [htResult, ftResult] = code.split('/') as [HtFtOutcomeSymbol, HtFtOutcomeSymbol];
    const { labelAr, descriptionAr } = getHtFtLabels(
      code,
      params.homeNameAr,
      params.awayNameAr
    );
    return {
      code,
      htResult,
      ftResult,
      labelAr,
      descriptionAr,
      probabilityPct: normalizedArray[idx],
    };
  });

  const htHome = Number(
    (
      combinations[0].probabilityPct +
      combinations[1].probabilityPct +
      combinations[2].probabilityPct
    ).toFixed(1)
  );
  const htDraw = Number(
    (
      combinations[3].probabilityPct +
      combinations[4].probabilityPct +
      combinations[5].probabilityPct
    ).toFixed(1)
  );
  const htAway = Number(
    (
      combinations[6].probabilityPct +
      combinations[7].probabilityPct +
      combinations[8].probabilityPct
    ).toFixed(1)
  );

  const ftHome = Number(
    (
      combinations[0].probabilityPct +
      combinations[3].probabilityPct +
      combinations[6].probabilityPct
    ).toFixed(1)
  );
  const ftDraw = Number(
    (
      combinations[1].probabilityPct +
      combinations[4].probabilityPct +
      combinations[7].probabilityPct
    ).toFixed(1)
  );
  const ftAway = Number(
    (
      combinations[2].probabilityPct +
      combinations[5].probabilityPct +
      combinations[8].probabilityPct
    ).toFixed(1)
  );

  return {
    lambdaHome1H: lH1,
    lambdaAway1H: lA1,
    lambdaHome2H: lH2,
    lambdaAway2H: lA2,
    lambdaHomeTotal: Number((lH1 + lH2).toFixed(2)),
    lambdaAwayTotal: Number((lA1 + lA2).toFixed(2)),
    htProbs: {
      homeWin: htHome,
      draw: htDraw,
      awayWin: htAway,
    },
    ftProbs: {
      homeWin: ftHome,
      draw: ftDraw,
      awayWin: ftAway,
    },
    combinations,
  };
}

function computeShrunkHalfShare(
  firstHalfAvg: number | null | undefined,
  secondHalfAvg: number | null | undefined,
  sampleMatches: number,
  priorShare = 0.44
): number {
  if (
    firstHalfAvg === null ||
    firstHalfAvg === undefined ||
    secondHalfAvg === null ||
    secondHalfAvg === undefined ||
    !Number.isFinite(firstHalfAvg) ||
    !Number.isFinite(secondHalfAvg)
  ) {
    return priorShare;
  }
  const total = firstHalfAvg + secondHalfAvg;
  if (total <= 0) {
    return priorShare;
  }
  const empiricalShare = firstHalfAvg / total;
  const weight = sampleMatches > 0 ? sampleMatches / (sampleMatches + 4) : 0;
  return weight * empiricalShare + (1 - weight) * priorShare;
}

export function calculateHtFtPoissonPrediction(params: {
  lambdaHomeFullTime: number;
  lambdaAwayFullTime: number;
  homeHalfTimeStats?: HalfTimeTeamStats | null;
  awayHalfTimeStats?: HalfTimeTeamStats | null;
  homeNameAr: string;
  awayNameAr: string;
}): HtFtMatrixSummary {
  const {
    lambdaHomeFullTime,
    lambdaAwayFullTime,
    homeHalfTimeStats,
    awayHalfTimeStats,
    homeNameAr,
    awayNameAr,
  } = params;

  if (
    !Number.isFinite(lambdaHomeFullTime) ||
    !Number.isFinite(lambdaAwayFullTime) ||
    lambdaHomeFullTime <= 0 ||
    lambdaAwayFullTime <= 0
  ) {
    throw new Error(
      'الأهداف المتوقعة الأساسية للمباراة غير متوفرة أو غير صالحة لحساب الشوط الأول والنتيجة النهائية.'
    );
  }

  const PRIOR_1H_SHARE = 0.44;
  const homeSamples = homeHalfTimeStats?.matchesWithHalfData ?? 0;
  const awaySamples = awayHalfTimeStats?.matchesWithHalfData ?? 0;

  const homeAttack1HShare = computeShrunkHalfShare(
    homeHalfTimeStats?.avg1HGoalsFor,
    homeHalfTimeStats?.avg2HGoalsFor,
    homeSamples,
    PRIOR_1H_SHARE
  );
  const awayConcede1HShare = computeShrunkHalfShare(
    awayHalfTimeStats?.avg1HGoalsAgainst,
    awayHalfTimeStats?.avg2HGoalsAgainst,
    awaySamples,
    PRIOR_1H_SHARE
  );
  const blendedHome1HShare = Math.max(
    0.24,
    Math.min(0.64, 0.65 * homeAttack1HShare + 0.35 * awayConcede1HShare)
  );

  const awayAttack1HShare = computeShrunkHalfShare(
    awayHalfTimeStats?.avg1HGoalsFor,
    awayHalfTimeStats?.avg2HGoalsFor,
    awaySamples,
    PRIOR_1H_SHARE
  );
  const homeConcede1HShare = computeShrunkHalfShare(
    homeHalfTimeStats?.avg1HGoalsAgainst,
    homeHalfTimeStats?.avg2HGoalsAgainst,
    homeSamples,
    PRIOR_1H_SHARE
  );
  const blendedAway1HShare = Math.max(
    0.24,
    Math.min(0.64, 0.65 * awayAttack1HShare + 0.35 * homeConcede1HShare)
  );

  const lambdaHome1H = Number(
    Math.max(0.08, lambdaHomeFullTime * blendedHome1HShare).toFixed(2)
  );
  const lambdaHome2H = Number(
    Math.max(0.08, lambdaHomeFullTime - lambdaHome1H).toFixed(2)
  );

  const lambdaAway1H = Number(
    Math.max(0.08, lambdaAwayFullTime * blendedAway1HShare).toFixed(2)
  );
  const lambdaAway2H = Number(
    Math.max(0.08, lambdaAwayFullTime - lambdaAway1H).toFixed(2)
  );

  return buildHtFtPoissonMatrix({
    lambdaHome1H,
    lambdaAway1H,
    lambdaHome2H,
    lambdaAway2H,
    homeNameAr,
    awayNameAr,
    maxHalfGoals: 8,
  });
}
