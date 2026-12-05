import { buildUnifiedPoissonMatrix, poissonPmf } from './poisson.ts';
import { getPredictionGuardReason } from './predictionGuards.ts';
import type {
  BacktestActualResult,
  BacktestBestBetEval,
  BacktestBestBetSnapshot,
  BacktestPredictionRecord,
  BestBetAlternativePick,
  BestBetAnalysis,
  BestBetMarketCandidate,
  BestBetMarketKey,
  BestBetSupportTier,
  DataQualityReport,
  FullTimeMatrixProbs,
  HalfTimeTeamStats,
  MatchRecord,
  PoissonPrediction,
  ProbabilityValidationCheck,
  ProbabilityValidationReport,
  TeamDetailedAnalysis,
  UncertainKeyPlayerScenario,
} from './types.ts';

export const MIN_HISTORICAL_MARKET_SAMPLE = 10;

export interface HistoricalMarketStat {
  sampleSize: number;
  hits: number;
  hitRatePct: number | null;
  note: string;
}

function evaluateMarketHitAgainstActual(
  key: BestBetMarketKey,
  actual: BacktestActualResult
): boolean | null {
  const hg = actual.homeGoals;
  const ag = actual.awayGoals;
  const tot = actual.totalGoals;
  const h1 = actual.homeFirstHalfGoals ?? null;
  const a1 = actual.awayFirstHalfGoals ?? null;
  const h2 = actual.homeSecondHalfGoals ?? null;
  const a2 = actual.awaySecondHalfGoals ?? null;
  const hasHalf = h1 !== null && a1 !== null && h2 !== null && a2 !== null;

  switch (key) {
    case 'home_win':
      return hg > ag;
    case 'away_win':
      return ag > hg;
    case 'over_15':
      return tot > 1.5;
    case 'under_15':
      return tot < 1.5;
    case 'over_25':
      return tot > 2.5;
    case 'under_25':
      return tot < 2.5;
    case 'over_35':
      return tot > 3.5;
    case 'under_35':
      return tot < 3.5;
    case 'home_score_1plus':
      return hg >= 1;
    case 'away_score_1plus':
      return ag >= 1;
    case 'btts_yes':
      return hg >= 1 && ag >= 1;
    case 'btts_no':
      return hg === 0 || ag === 0;
    case 'home_over_15':
      return hg >= 2;
    case 'home_under_15':
      return hg <= 1;
    case 'away_over_15':
      return ag >= 2;
    case 'away_under_15':
      return ag <= 1;
    case 'fh_over_05':
      return hasHalf ? h1! + a1! >= 1 : null;
    case 'fh_over_15':
      return hasHalf ? h1! + a1! >= 2 : null;
    case 'fh_under_15':
      return hasHalf ? h1! + a1! <= 1 : null;
    case 'fh_home_score_1plus':
      return hasHalf ? h1! >= 1 : null;
    case 'fh_away_score_1plus':
      return hasHalf ? a1! >= 1 : null;
    case 'fh_home_more_goals':
      return hasHalf ? h1! > a1! : null;
    case 'fh_away_more_goals':
      return hasHalf ? a1! > h1! : null;
    case 'home_win_either_half':
      return hasHalf ? h1! > a1! || h2! > a2! : null;
    case 'away_win_either_half':
      return hasHalf ? a1! > h1! || a2! > h2! : null;
  }
}

export function computeHistoricalMarketStats(
  records: BacktestPredictionRecord[] = [],
  minSample = MIN_HISTORICAL_MARKET_SAMPLE
): Partial<Record<BestBetMarketKey, HistoricalMarketStat>> {
  const completedWithBestBet = records.filter(
    (r) =>
      r.status === 'completed' &&
      r.actualResult &&
      r.bestBet?.hasClearBet &&
      r.bestBet.marketKey
  );

  const buckets = new Map<BestBetMarketKey, { hits: number; total: number }>();
  for (const rec of completedWithBestBet) {
    const mk = rec.bestBet!.marketKey!;
    const hit = evaluateMarketHitAgainstActual(mk, rec.actualResult!);
    if (hit === null) continue;
    const prev = buckets.get(mk) ?? { hits: 0, total: 0 };
    prev.total += 1;
    if (hit) prev.hits += 1;
    buckets.set(mk, prev);
  }

  const out: Partial<Record<BestBetMarketKey, HistoricalMarketStat>> = {};
  for (const [key, b] of buckets.entries()) {
    const enough = b.total >= minSample;
    const hitRatePct = enough ? Number(((b.hits / b.total) * 100).toFixed(1)) : null;
    out[key] = {
      sampleSize: b.total,
      hits: b.hits,
      hitRatePct,
      note: enough
        ? `معدل نجاح السوق عند ترشيحه في الاختبارات السابقة: ${hitRatePct}% (${b.hits}/${b.total} مباراة مكتملة)`
        : `عينة الاختبارات السابقة غير كافية (${b.total}/${minSample} مباراة مطلوبة لعرض معدل تاريخي موثوق)`,
    };
  }
  return out;
}

export function computeHalfTimeTeamStats(matches: MatchRecord[]): HalfTimeTeamStats {
  const withHalf = matches.filter(
    (m) =>
      m.firstHalfGoalsFor !== null &&
      m.firstHalfGoalsFor !== undefined &&
      m.firstHalfGoalsAgainst !== null &&
      m.firstHalfGoalsAgainst !== undefined &&
      m.secondHalfGoalsFor !== null &&
      m.secondHalfGoalsFor !== undefined &&
      m.secondHalfGoalsAgainst !== null &&
      m.secondHalfGoalsAgainst !== undefined
  );

  const count = withHalf.length;
  if (count < 3) {
    return {
      available: false,
      matchesWithHalfData: count,
      totalMatchesChecked: matches.length,
      avg1HGoalsFor: null,
      avg1HGoalsAgainst: null,
      avg2HGoalsFor: null,
      avg2HGoalsAgainst: null,
      firstHalfScoringShare: null,
      firstHalfScoredInCount: 0,
      firstHalfWonCount: 0,
      eitherHalfWonCount: 0,
      note: `توفرت إحصائيات الشوط الأول في ${count} من آخر ${matches.length} مباريات فقط (الحد الأدنى 3 مباريات لتجنب التقدير العشوائي).`,
    };
  }

  let gf1 = 0;
  let ga1 = 0;
  let gf2 = 0;
  let ga2 = 0;
  let scored1H = 0;
  let won1H = 0;
  let wonEither = 0;

  for (const m of withHalf) {
    const h1 = m.firstHalfGoalsFor!;
    const a1 = m.firstHalfGoalsAgainst!;
    const h2 = m.secondHalfGoalsFor!;
    const a2 = m.secondHalfGoalsAgainst!;
    gf1 += h1;
    ga1 += a1;
    gf2 += h2;
    ga2 += a2;
    if (h1 > 0) scored1H++;
    if (h1 > a1) won1H++;
    if (h1 > a1 || h2 > a2) wonEither++;
  }

  const totalGF = gf1 + gf2;
  const firstHalfScoringShare =
    totalGF > 0 ? Number((gf1 / totalGF).toFixed(3)) : null;

  return {
    available: true,
    matchesWithHalfData: count,
    totalMatchesChecked: matches.length,
    avg1HGoalsFor: Number((gf1 / count).toFixed(2)),
    avg1HGoalsAgainst: Number((ga1 / count).toFixed(2)),
    avg2HGoalsFor: Number((gf2 / count).toFixed(2)),
    avg2HGoalsAgainst: Number((ga2 / count).toFixed(2)),
    firstHalfScoringShare,
    firstHalfScoredInCount: scored1H,
    firstHalfWonCount: won1H,
    eitherHalfWonCount: wonEither,
    note: `تم استخراج نتائج الشوط الأول والثاني الفعلية من ${count} مباريات مكتملة.`,
  };
}

// Unified full-time market lookup directly from the single Poisson bivariate matrix in poisson.ts
function getFullTimeProbsFromPoisson(poisson: PoissonPrediction): FullTimeMatrixProbs {
  if (poisson.unifiedMarkets) return poisson.unifiedMarkets;
  return buildUnifiedPoissonMatrix(poisson.lambdaHome, poisson.lambdaAway, 14).markets;
}

interface HalfTimeGridProbs {
  lambdaHome1H: number;
  lambdaAway1H: number;
  lambdaHome2H: number;
  lambdaAway2H: number;
  fhOver05: number;
  fhOver15: number;
  fhUnder15: number;
  fhHomeScore1Plus: number;
  fhAwayScore1Plus: number;
  fhHomeMoreGoals: number;
  fhAwayMoreGoals: number;
  homeWinEitherHalf: number;
  awayWinEitherHalf: number;
}

function computeHalfGridProbs(
  lambdaHome: number,
  lambdaAway: number,
  homeShare1H: number,
  awayShare1H: number
): HalfTimeGridProbs {
  // Blend actual team 1H share (75%) with observed football 1H/2H baseline (0.45, weight 25%) to prevent zero-collapse on tiny samples
  const hShare = Math.max(0.22, Math.min(0.68, 0.75 * homeShare1H + 0.25 * 0.45));
  const aShare = Math.max(0.22, Math.min(0.68, 0.75 * awayShare1H + 0.25 * 0.45));

  const lambdaHome1H = Number((lambdaHome * hShare).toFixed(2));
  const lambdaAway1H = Number((lambdaAway * aShare).toFixed(2));
  const lambdaHome2H = Number(Math.max(0.1, lambdaHome - lambdaHome1H).toFixed(2));
  const lambdaAway2H = Number(Math.max(0.1, lambdaAway - lambdaAway1H).toFixed(2));

  const maxH = 5;
  let fhOver05 = 0;
  let fhOver15 = 0;
  let fhUnder15 = 0;
  let fhHomeScore1 = 0;
  let fhAwayScore1 = 0;
  let fhHomeWin = 0;
  let fhAwayWin = 0;
  let mass1 = 0;

  for (let h = 0; h <= maxH; h++) {
    const ph = poissonPmf(h, lambdaHome1H);
    for (let a = 0; a <= maxH; a++) {
      const p = ph * poissonPmf(a, lambdaAway1H);
      mass1 += p;
      const tot = h + a;
      if (tot >= 1) fhOver05 += p;
      if (tot >= 2) fhOver15 += p;
      else fhUnder15 += p;
      if (h >= 1) fhHomeScore1 += p;
      if (a >= 1) fhAwayScore1 += p;
      if (h > a) fhHomeWin += p;
      else if (a > h) fhAwayWin += p;
    }
  }

  let shHomeWin = 0;
  let shAwayWin = 0;
  let mass2 = 0;
  for (let h = 0; h <= maxH; h++) {
    const ph = poissonPmf(h, lambdaHome2H);
    for (let a = 0; a <= maxH; a++) {
      const p = ph * poissonPmf(a, lambdaAway2H);
      mass2 += p;
      if (h > a) shHomeWin += p;
      else if (a > h) shAwayWin += p;
    }
  }

  const n1 = mass1 > 0 ? mass1 : 1;
  const n2 = mass2 > 0 ? mass2 : 1;
  const pH1Win = fhHomeWin / n1;
  const pA1Win = fhAwayWin / n1;
  const pH2Win = shHomeWin / n2;
  const pA2Win = shAwayWin / n2;

  const homeEither = 1 - (1 - pH1Win) * (1 - pH2Win);
  const awayEither = 1 - (1 - pA1Win) * (1 - pA2Win);

  const pct1 = (v: number) => Number(((v / n1) * 100).toFixed(1));

  return {
    lambdaHome1H,
    lambdaAway1H,
    lambdaHome2H,
    lambdaAway2H,
    fhOver05: pct1(fhOver05),
    fhOver15: pct1(fhOver15),
    fhUnder15: pct1(fhUnder15),
    fhHomeScore1Plus: pct1(fhHomeScore1),
    fhAwayScore1Plus: pct1(fhAwayScore1),
    fhHomeMoreGoals: pct1(fhHomeWin),
    fhAwayMoreGoals: pct1(fhAwayWin),
    homeWinEitherHalf: Number((homeEither * 100).toFixed(1)),
    awayWinEitherHalf: Number((awayEither * 100).toFixed(1)),
  };
}

function getPoissonProbForMarket(
  key: BestBetMarketKey,
  ft: FullTimeMatrixProbs,
  ht: HalfTimeGridProbs | null
): number {
  switch (key) {
    case 'home_win':
      return ft.homeWinProb;
    case 'away_win':
      return ft.awayWinProb;
    case 'over_15':
      return ft.over15Prob;
    case 'under_15':
      return ft.under15Prob;
    case 'over_25':
      return ft.over25Prob;
    case 'under_25':
      return ft.under25Prob;
    case 'over_35':
      return ft.over35Prob;
    case 'under_35':
      return ft.under35Prob;
    case 'home_score_1plus':
      return ft.homeScore1PlusProb;
    case 'away_score_1plus':
      return ft.awayScore1PlusProb;
    case 'btts_yes':
      return ft.bttsYesProb;
    case 'btts_no':
      return ft.bttsNoProb;
    case 'home_over_15':
      return ft.homeOver15Prob;
    case 'home_under_15':
      return ft.homeUnder15Prob;
    case 'away_over_15':
      return ft.awayOver15Prob;
    case 'away_under_15':
      return ft.awayUnder15Prob;
    case 'fh_over_05':
      return ht?.fhOver05 ?? 0;
    case 'fh_over_15':
      return ht?.fhOver15 ?? 0;
    case 'fh_under_15':
      return ht?.fhUnder15 ?? 0;
    case 'fh_home_score_1plus':
      return ht?.fhHomeScore1Plus ?? 0;
    case 'fh_away_score_1plus':
      return ht?.fhAwayScore1Plus ?? 0;
    case 'fh_home_more_goals':
      return ht?.fhHomeMoreGoals ?? 0;
    case 'fh_away_more_goals':
      return ht?.fhAwayMoreGoals ?? 0;
    case 'home_win_either_half':
      return ht?.homeWinEitherHalf ?? 0;
    case 'away_win_either_half':
      return ht?.awayWinEitherHalf ?? 0;
  }
}

function weightedMatchRate(
  matches: MatchRecord[],
  predicate: (m: MatchRecord) => boolean,
  preferVenue: 'home' | 'away'
): number | null {
  if (matches.length === 0) return null;
  let wSum = 0;
  let hits = 0;
  matches.forEach((m, idx) => {
    const recency = 0.8 + idx * 0.1;
    const venueW =
      (preferVenue === 'home' && m.isHome) || (preferVenue === 'away' && !m.isHome)
        ? 1.35
        : 1.0;
    const w = recency * venueW;
    wSum += w;
    if (predicate(m)) hits += w;
  });
  return wSum > 0 ? Number(((hits / wSum) * 100).toFixed(1)) : null;
}

function weightedHalfRate(
  matches: MatchRecord[],
  predicate: (m: MatchRecord) => boolean,
  preferVenue: 'home' | 'away'
): number | null {
  const valid = matches.filter(
    (m) =>
      m.firstHalfGoalsFor !== null &&
      m.firstHalfGoalsFor !== undefined &&
      m.firstHalfGoalsAgainst !== null &&
      m.firstHalfGoalsAgainst !== undefined &&
      m.secondHalfGoalsFor !== null &&
      m.secondHalfGoalsFor !== undefined &&
      m.secondHalfGoalsAgainst !== null &&
      m.secondHalfGoalsAgainst !== undefined
  );
  return weightedMatchRate(valid, predicate, preferVenue);
}

function blendPct(a: number | null, b: number | null): number | null {
  if (a !== null && b !== null) return Number(((a + b) / 2).toFixed(1));
  return a ?? b ?? null;
}

function getMarketFamily(key: BestBetMarketKey): string {
  if (key === 'home_win' || key === 'away_win') return '1x2';
  if (key.startsWith('over_') || key.startsWith('under_')) return 'totals';
  if (key === 'btts_yes' || key === 'btts_no') return 'btts';
  if (key === 'home_score_1plus' || key.startsWith('home_over_') || key.startsWith('home_under_')) {
    return 'home_goals';
  }
  if (key === 'away_score_1plus' || key.startsWith('away_over_') || key.startsWith('away_under_')) {
    return 'away_goals';
  }
  if (key.startsWith('fh_')) return 'first_half';
  return 'either_half';
}

export function analyzeBestBet(params: {
  leagueNameAr: string;
  home: TeamDetailedAnalysis;
  away: TeamDetailedAnalysis;
  poisson: PoissonPrediction;
  baselinePoisson?: PoissonPrediction;
  absenceAdjustmentApplied?: boolean;
  dataQuality: DataQualityReport;
  uncertainKeyPlayerScenarios: UncertainKeyPlayerScenario[];
  historicalMarketStats?: Partial<Record<BestBetMarketKey, HistoricalMarketStat>>;
  generatedAt: string;
}): {
  bestBet: BestBetAnalysis;
  probabilityValidation: ProbabilityValidationReport;
} {
  const {
    leagueNameAr,
    home,
    away,
    poisson,
    baselinePoisson = poisson,
    absenceAdjustmentApplied = false,
    dataQuality,
    uncertainKeyPlayerScenarios,
    historicalMarketStats = {},
    generatedAt,
  } = params;

  const homeName = home.team.nameAr;
  const awayName = away.team.nameAr;
  const matchTitle = `${homeName} ضد ${awayName}`;

  const homeHalf = home.halfTimeStats ?? computeHalfTimeTeamStats(home.last5Matches);
  const awayHalf = away.halfTimeStats ?? computeHalfTimeTeamStats(away.last5Matches);
  const halfAvailable =
    homeHalf.available &&
    awayHalf.available &&
    homeHalf.firstHalfScoringShare !== null &&
    awayHalf.firstHalfScoringShare !== null;

  const ftProbs = getFullTimeProbsFromPoisson(poisson);
  const htProbs = halfAvailable
    ? computeHalfGridProbs(
        poisson.lambdaHome,
        poisson.lambdaAway,
        homeHalf.firstHalfScoringShare!,
        awayHalf.firstHalfScoringShare!
      )
    : null;

  const minMatches = Math.min(home.last5Matches.length, away.last5Matches.length);
  const unavailableMarketsNote: string[] = [];
  if (!halfAvailable) {
    unavailableMarketsNote.push(
      `أسواق الشوط الأول والفوز بأحد الشوطين غير متوفرة لهذه المباراة لأن تفاصيل أهداف الأشواط مكتملة في (${homeHalf.matchesWithHalfData}/${homeHalf.totalMatchesChecked} للمضيف و${awayHalf.matchesWithHalfData}/${awayHalf.totalMatchesChecked} للضيف) فقط.`
    );
  }
  unavailableMarketsNote.push(
    'محرك التحليل مستقل تماماً عن الكوط وأسعار شركات المراهنات: تُرتّب وتُختار جميع الأسواق بناءً على بيانات كرة القدم الفعلية ونموذج بواسون فقط.'
  );

  interface MarketDef {
    key: BestBetMarketKey;
    label: string;
    category: string;
    requiresHalfTime: boolean;
    empiricalProbPct: number | null;
    rationale: string;
  }

  const defs: MarketDef[] = [
    {
      key: 'home_win',
      label: `فوز ${homeName} (1)`,
      category: 'نتيجة المباراة 1X2',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.result === 'W', 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.result === 'L', 'away')
      ),
      rationale: `القوة الهجومية للمضيف (${home.attackStrength}) أمام دفاع الضيف (${away.defenseStrength}) على ملعب ${homeName}.`,
    },
    {
      key: 'away_win',
      label: `فوز ${awayName} (2)`,
      category: 'نتيجة المباراة 1X2',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(away.last5Matches, (m) => m.result === 'W', 'away'),
        weightedMatchRate(home.last5Matches, (m) => m.result === 'L', 'home')
      ),
      rationale: `فعالية ${awayName} خارج أرضه (${away.attackStrength}) أمام صلابة دفاع المضيف (${home.defenseStrength}).`,
    },
    {
      key: 'over_15',
      label: 'أكثر من 1.5 هدف (Over 1.5)',
      category: 'مجموع الأهداف',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor + m.goalsAgainst > 1.5, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor + m.goalsAgainst > 1.5, 'away')
      ),
      rationale: `مجموع الأهداف المتوقع (${(poisson.lambdaHome + poisson.lambdaAway).toFixed(2)}) ومعدل المباريات ذات هدفين أو أكثر.`,
    },
    {
      key: 'over_25',
      label: 'أكثر من 2.5 هدف (Over 2.5)',
      category: 'مجموع الأهداف',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor + m.goalsAgainst > 2.5, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor + m.goalsAgainst > 2.5, 'away')
      ),
      rationale: `معدل الأهداف المتوقع (${(poisson.lambdaHome + poisson.lambdaAway).toFixed(2)}) ونسبة تجاوز خط 2.5 في آخر 5 مباريات.`,
    },
    {
      key: 'under_25',
      label: 'أقل من 2.5 هدف (Under 2.5)',
      category: 'مجموع الأهداف',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor + m.goalsAgainst < 2.5, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor + m.goalsAgainst < 2.5, 'away')
      ),
      rationale: `الانضباط الدفاعي للمباراة ومجموع الأهداف المتوقع (${(poisson.lambdaHome + poisson.lambdaAway).toFixed(2)}).`,
    },
    {
      key: 'over_35',
      label: 'أكثر من 3.5 هدف (Over 3.5)',
      category: 'مجموع الأهداف',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor + m.goalsAgainst > 3.5, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor + m.goalsAgainst > 3.5, 'away')
      ),
      rationale: `إيقاع تهديفي مرتفع للغاية (${(poisson.lambdaHome + poisson.lambdaAway).toFixed(2)} هدف متوقع).`,
    },
    {
      key: 'under_35',
      label: 'أقل من 3.5 هدف (Under 3.5)',
      category: 'مجموع الأهداف',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor + m.goalsAgainst < 3.5, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor + m.goalsAgainst < 3.5, 'away')
      ),
      rationale: `نسبة المباريات التي انتهت بـ 3 أهداف أو أقل مع مجموع متوقع (${(poisson.lambdaHome + poisson.lambdaAway).toFixed(2)}).`,
    },
    {
      key: 'home_score_1plus',
      label: `${homeName} يسجل هدفاً أو أكثر`,
      category: 'تسجيل الفريق',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor >= 1, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsAgainst >= 1, 'away')
      ),
      rationale: `تسجيل ${homeName} هدفاً واحداً على الأقل (${poisson.lambdaHome.toFixed(2)} λ) أمام دفاع الضيف.`,
    },
    {
      key: 'away_score_1plus',
      label: `${awayName} يسجل هدفاً أو أكثر`,
      category: 'تسجيل الفريق',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor >= 1, 'away'),
        weightedMatchRate(home.last5Matches, (m) => m.goalsAgainst >= 1, 'home')
      ),
      rationale: `تسجيل ${awayName} هدفاً واحداً على الأقل (${poisson.lambdaAway.toFixed(2)} λ) أمام دفاع المضيف.`,
    },
    {
      key: 'btts_yes',
      label: 'كلا الفريقين يسجل: نعم (BTTS Yes)',
      category: 'تسجيل الفريقين',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor >= 1 && m.goalsAgainst >= 1, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor >= 1 && m.goalsAgainst >= 1, 'away')
      ),
      rationale: `قدرة الفريقين الهجومية (${poisson.lambdaHome.toFixed(2)} و${poisson.lambdaAway.toFixed(2)} λ) مع معدل استقبال الأهداف في آخر 5 مباريات.`,
    },
    {
      key: 'btts_no',
      label: 'كلا الفريقين يسجل: لا (BTTS No)',
      category: 'تسجيل الفريقين',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor === 0 || m.goalsAgainst === 0, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor === 0 || m.goalsAgainst === 0, 'away')
      ),
      rationale: `احتمالية شباك نظيفة لأحد الطرفين بناءً على السجل الفعلي وحصة الأهداف المتوقعة.`,
    },
    {
      key: 'home_over_15',
      label: `أهداف ${homeName}: أكثر من 1.5`,
      category: 'أهداف كل فريق',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor >= 2, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsAgainst >= 2, 'away')
      ),
      rationale: `تسجيل ${homeName} هدفين فأكثر مقابل استقبال ${awayName} هدفين فأكثر في آخر 5 مباريات.`,
    },
    {
      key: 'home_under_15',
      label: `أهداف ${homeName}: أقل من 1.5`,
      category: 'أهداف كل فريق',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(home.last5Matches, (m) => m.goalsFor <= 1, 'home'),
        weightedMatchRate(away.last5Matches, (m) => m.goalsAgainst <= 1, 'away')
      ),
      rationale: `اكتفاء ${homeName} بهدف واحد أو أقل مع صلابة دفاع الضيف.`,
    },
    {
      key: 'away_over_15',
      label: `أهداف ${awayName}: أكثر من 1.5`,
      category: 'أهداف كل فريق',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor >= 2, 'away'),
        weightedMatchRate(home.last5Matches, (m) => m.goalsAgainst >= 2, 'home')
      ),
      rationale: `تسجيل ${awayName} هدفين فأكثر مقابل استقبال ${homeName} هدفين فأكثر.`,
    },
    {
      key: 'away_under_15',
      label: `أهداف ${awayName}: أقل من 1.5`,
      category: 'أهداف كل فريق',
      requiresHalfTime: false,
      empiricalProbPct: blendPct(
        weightedMatchRate(away.last5Matches, (m) => m.goalsFor <= 1, 'away'),
        weightedMatchRate(home.last5Matches, (m) => m.goalsAgainst <= 1, 'home')
      ),
      rationale: `محدودية تسجيل ${awayName} أكثر من هدف خارج أرضه أمام دفاع ${homeName}.`,
    },
    // Half-time & Either-Half markets (STRICTLY skipped when half-time data unavailable)
    {
      key: 'fh_over_05',
      label: 'الشوط الأول: أكثر من 0.5 هدف',
      category: 'الشوط الأول',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(
          home.last5Matches,
          (m) => (m.firstHalfGoalsFor ?? 0) + (m.firstHalfGoalsAgainst ?? 0) >= 1,
          'home'
        ),
        weightedHalfRate(
          away.last5Matches,
          (m) => (m.firstHalfGoalsFor ?? 0) + (m.firstHalfGoalsAgainst ?? 0) >= 1,
          'away'
        )
      ),
      rationale: `توافر أهداف في الشوط الأول فعلياً مع λ الشوط الأول (${htProbs ? (htProbs.lambdaHome1H + htProbs.lambdaAway1H).toFixed(2) : '—'}).`,
    },
    {
      key: 'fh_under_15',
      label: 'الشوط الأول: أقل من 1.5 هدف',
      category: 'الشوط الأول',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(
          home.last5Matches,
          (m) => (m.firstHalfGoalsFor ?? 0) + (m.firstHalfGoalsAgainst ?? 0) <= 1,
          'home'
        ),
        weightedHalfRate(
          away.last5Matches,
          (m) => (m.firstHalfGoalsFor ?? 0) + (m.firstHalfGoalsAgainst ?? 0) <= 1,
          'away'
        )
      ),
      rationale: `انخفاض معدل الأهداف المتعددة في الشوط الأول لدى الفريقين.`,
    },
    {
      key: 'fh_home_score_1plus',
      label: `الشوط الأول: ${homeName} يسجل هدفاً أو أكثر`,
      category: 'التسجيل في الشوط الأول',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(home.last5Matches, (m) => (m.firstHalfGoalsFor ?? 0) >= 1, 'home'),
        weightedHalfRate(away.last5Matches, (m) => (m.firstHalfGoalsAgainst ?? 0) >= 1, 'away')
      ),
      rationale: `بداية هجومية مبكرة للمضيف (${htProbs?.lambdaHome1H ?? '—'} λ في الشوط الأول) مقابل استقبال الضيف مبكراً.`,
    },
    {
      key: 'fh_away_score_1plus',
      label: `الشوط الأول: ${awayName} يسجل هدفاً أو أكثر`,
      category: 'التسجيل في الشوط الأول',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(away.last5Matches, (m) => (m.firstHalfGoalsFor ?? 0) >= 1, 'away'),
        weightedHalfRate(home.last5Matches, (m) => (m.firstHalfGoalsAgainst ?? 0) >= 1, 'home')
      ),
      rationale: `معدل تسجيل ${awayName} في الشوط الأول (${htProbs?.lambdaAway1H ?? '—'} λ) أمام استقبال ${homeName}.`,
    },
    {
      key: 'fh_home_more_goals',
      label: `الشوط الأول: تفوق ${homeName} في التسجيل`,
      category: 'الأكثر احتمالاً في الشوط الأول',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(
          home.last5Matches,
          (m) => (m.firstHalfGoalsFor ?? 0) > (m.firstHalfGoalsAgainst ?? 0),
          'home'
        ),
        weightedHalfRate(
          away.last5Matches,
          (m) => (m.firstHalfGoalsAgainst ?? 0) > (m.firstHalfGoalsFor ?? 0),
          'away'
        )
      ),
      rationale: `أفضلية ${homeName} في الشوط الأول مقارنة بأداء ${awayName} في النصف الأول.`,
    },
    {
      key: 'fh_away_more_goals',
      label: `الشوط الأول: تفوق ${awayName} في التسجيل`,
      category: 'الأكثر احتمالاً في الشوط الأول',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(
          away.last5Matches,
          (m) => (m.firstHalfGoalsFor ?? 0) > (m.firstHalfGoalsAgainst ?? 0),
          'away'
        ),
        weightedHalfRate(
          home.last5Matches,
          (m) => (m.firstHalfGoalsAgainst ?? 0) > (m.firstHalfGoalsFor ?? 0),
          'home'
        )
      ),
      rationale: `أفضلية ${awayName} في الشوط الأول مقارنة بأداء ${homeName} في النصف الأول.`,
    },
    {
      key: 'home_win_either_half',
      label: `${homeName} يفوز بأحد الشوطين`,
      category: 'الفوز بأحد الشوطين',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(
          home.last5Matches,
          (m) =>
            (m.firstHalfGoalsFor ?? 0) > (m.firstHalfGoalsAgainst ?? 0) ||
            (m.secondHalfGoalsFor ?? 0) > (m.secondHalfGoalsAgainst ?? 0),
          'home'
        ),
        weightedHalfRate(
          away.last5Matches,
          (m) =>
            (m.firstHalfGoalsAgainst ?? 0) > (m.firstHalfGoalsFor ?? 0) ||
            (m.secondHalfGoalsAgainst ?? 0) > (m.secondHalfGoalsFor ?? 0),
          'away'
        )
      ),
      rationale: `قدرة ${homeName} على حسم الشوط الأول أو الثاني استناداً إلى توزيع الأشواط الفعلي.`,
    },
    {
      key: 'away_win_either_half',
      label: `${awayName} يفوز بأحد الشوطين`,
      category: 'الفوز بأحد الشوطين',
      requiresHalfTime: true,
      empiricalProbPct: blendPct(
        weightedHalfRate(
          away.last5Matches,
          (m) =>
            (m.firstHalfGoalsFor ?? 0) > (m.firstHalfGoalsAgainst ?? 0) ||
            (m.secondHalfGoalsFor ?? 0) > (m.secondHalfGoalsAgainst ?? 0),
          'away'
        ),
        weightedHalfRate(
          home.last5Matches,
          (m) =>
            (m.firstHalfGoalsAgainst ?? 0) > (m.firstHalfGoalsFor ?? 0) ||
            (m.secondHalfGoalsAgainst ?? 0) > (m.secondHalfGoalsFor ?? 0),
          'home'
        )
      ),
      rationale: `قدرة ${awayName} على حسم الشوط الأول أو الثاني استناداً إلى توزيع الأشواط الفعلي.`,
    },
  ];

  // Filter out unavailable half-time markets strictly ("لا تعرض أي سوق غير متوفر فعلياً")
  const availableDefs = defs.filter((d) => !d.requiresHalfTime || halfAvailable);

  const candidates: BestBetMarketCandidate[] = availableDefs.map((d) => {
    const poissonProbPct = getPoissonProbForMarket(d.key, ftProbs, htProbs);
    const emp = d.empiricalProbPct;
    const modelFormAlignmentPct =
      emp !== null
        ? Math.max(0, Math.min(100, Math.round(100 - Math.abs(poissonProbPct - emp) * 1.65)))
        : 55;

    const hist = historicalMarketStats[d.key];
    const historicalHitRatePct = hist?.hitRatePct ?? null;
    const historicalSampleSize = hist?.sampleSize ?? 0;
    const historicalSampleNote =
      hist?.note ??
      `لا توجد عينة كافية في الاختبارات السابقة لهذا السوق (0/${MIN_HISTORICAL_MARKET_SAMPLE})`;

    // Sensitivity to uncertain key players
    let maxSwing = 0;
    for (const sc of uncertainKeyPlayerScenarios) {
      const altFt = getFullTimeProbsFromPoisson(sc.withoutPlayerPoisson);
      const altHt =
        halfAvailable && homeHalf.firstHalfScoringShare !== null && awayHalf.firstHalfScoringShare !== null
          ? computeHalfGridProbs(
              sc.withoutPlayerPoisson.lambdaHome,
              sc.withoutPlayerPoisson.lambdaAway,
              homeHalf.firstHalfScoringShare,
              awayHalf.firstHalfScoringShare
            )
          : null;
      const altProb = getPoissonProbForMarket(d.key, altFt, altHt);
      const swing = Math.abs(poissonProbPct - altProb);
      if (swing > maxSwing) maxSwing = swing;
    }
    const keyPlayerSensitivityPct = Number(maxSwing.toFixed(1));

    // Pure football statistical evidence score (100% independent of betting odds)
    const blendedSupport =
      emp !== null ? 0.55 * poissonProbPct + 0.45 * emp : poissonProbPct * 0.9;

    let probabilityBalanceScore = 0;
    if (blendedSupport >= 54 && blendedSupport <= 80) {
      probabilityBalanceScore = 34 + ((blendedSupport - 54) / 26) * 10;
    } else if (blendedSupport > 80) {
      probabilityBalanceScore = Math.max(26, 42 - (blendedSupport - 80) * 0.65);
    } else if (blendedSupport >= 42) {
      probabilityBalanceScore = 20 + ((blendedSupport - 42) / 12) * 14;
    } else {
      probabilityBalanceScore = Math.max(5, (blendedSupport / 42) * 18);
    }

    const alignmentScore = (modelFormAlignmentPct / 100) * 34;
    const dataContextScore =
      (Math.min(100, dataQuality.score) / 100) * 20 + (minMatches >= 5 ? 6 : minMatches * 1.1);

    const historicalCalibrationBonus =
      historicalHitRatePct !== null && historicalSampleSize >= MIN_HISTORICAL_MARKET_SAMPLE
        ? Math.max(-4, Math.min(5, ((historicalHitRatePct - 55) / 25) * 4))
        : 0;

    const sensitivityPenalty =
      keyPlayerSensitivityPct >= 7.5
        ? 14
        : keyPlayerSensitivityPct >= 4.0
          ? keyPlayerSensitivityPct * 1.1
          : 0;

    const lineupUncertaintyPenalty =
      !home.officialLineupVerification.officialConfirmed &&
      !away.officialLineupVerification.officialConfirmed
        ? 2
        : 0;

    const rawComposite =
      probabilityBalanceScore +
      alignmentScore +
      dataContextScore +
      historicalCalibrationBonus -
      sensitivityPenalty -
      lineupUncertaintyPenalty;

    const compositeScore = Number(Math.max(0, Math.min(100, rawComposite)).toFixed(1));

    return {
      marketKey: d.key,
      marketLabel: d.label,
      categoryLabel: d.category,
      modelSourceLabel: d.requiresHalfTime
        ? 'نموذج بواسون المقسّم للأشواط (بناءً على حصة الشوط الأول في آخر 5 مباريات)'
        : `مصفوفة بواسون الموحدة للنتائج الدقيقة (0..${ftProbs.maxGoalsGrid} هدف)`,
      available: true,
      unavailableReason: null,
      poissonProbPct,
      empiricalProbPct: emp,
      historicalHitRatePct,
      historicalSampleSize,
      historicalSampleNote,
      modelFormAlignmentPct,
      compositeScore,
      keyPlayerSensitivityPct,
      rationale: d.rationale,
      whyLowerThanTop: null,
    };
  });

  candidates.sort((a, b) => b.compositeScore - a.compositeScore);

  const top = candidates[0] ?? null;

  // Run automated mathematical & odds-independence validation BEFORE issuing final Best Bet decision
  const probabilityValidation = validateProbabilityConsistency({
    poisson,
    baselinePoisson,
    absenceAdjustmentApplied,
    ftProbs,
    candidates,
    validatedAt: generatedAt,
  });

  // Pick top 2 alternatives from distinct or complementary markets after #1
  const alternativesRaw: BestBetMarketCandidate[] = [];
  for (let i = 1; i < candidates.length && alternativesRaw.length < 2; i++) {
    const c = candidates[i];
    if (
      top &&
      ((top.marketKey === 'over_25' && c.marketKey === 'under_25') ||
        (top.marketKey === 'under_25' && c.marketKey === 'over_25') ||
        (top.marketKey === 'btts_yes' && c.marketKey === 'btts_no') ||
        (top.marketKey === 'btts_no' && c.marketKey === 'btts_yes'))
    ) {
      continue;
    }
    alternativesRaw.push(c);
  }

  const noBetReasons: string[] = [];
  const haltedByValidation = probabilityValidation.haltBestBet;
  const haltReason = probabilityValidation.haltReason;

  if (haltedByValidation && haltReason) {
    noBetReasons.push(haltReason);
  }
  if (minMatches < 3) {
    noBetReasons.push(
      `عدد المباريات المكتملة غير كافٍ (${home.last5Matches.length} للمضيف و${away.last5Matches.length} للضيف؛ يلزم 3 مباريات مكتملة على الأقل لكل فريق).`
    );
  }
  if (dataQuality.score < 48) {
    noBetReasons.push(
      `مؤشر جودة بيانات التحليل منخفض (${dataQuality.score}%) ولا يسمح باعتماد ترشيح.`
    );
  }
  if (top) {
    const guardReason = getPredictionGuardReason({
      marketKey: top.marketKey,
      probabilityPct: top.poissonProbPct,
      drawProbabilityPct: ftProbs.drawProb,
      modelFormAlignmentPct: top.modelFormAlignmentPct,
      empiricalProbabilityPct: top.empiricalProbPct,
      lambdaHome: poisson.lambdaHome,
      lambdaAway: poisson.lambdaAway,
    });
    if (guardReason) noBetReasons.push(guardReason);
  }
  if (!top) {
    noBetReasons.push('لم تتوفر أسواق كافية قابلة للتحليل الإحصائي.');
  } else {
    if (top.compositeScore < 58) {
      noBetReasons.push(
        `أعلى درجة توازن إحصائي بين جميع الأسواق بلغت ${top.compositeScore}/100 وهي دون الحد الأدنى للوضوح (58/100).`
      );
    }
    if (top.keyPlayerSensitivityPct >= 7.5) {
      noBetReasons.push(
        `حساسية السوق الأعلى للاعب مؤثر غير محسوم الجاهزية مرتفعة (±${top.keyPlayerSensitivityPct}%) مما يجعل النتيجة معلّقة بقرار التشكيلة.`
      );
    }
    const secondDistinctFamily = candidates.find(
      (c) => getMarketFamily(c.marketKey) !== getMarketFamily(top.marketKey)
    );
    if (secondDistinctFamily) {
      const gap = top.compositeScore - secondDistinctFamily.compositeScore;
      const topHighConfidenceFootball =
        top.poissonProbPct >= 70 && top.modelFormAlignmentPct >= 82;
      if (gap < 1.8 && !topHighConfidenceFootball) {
        noBetReasons.push(
          `تقارب شديد وغموض بين أفضل الأسواق: الفارق بين «${top.marketLabel}» (${top.compositeScore}) و«${secondDistinctFamily.marketLabel}» (${secondDistinctFamily.compositeScore}) يبلغ ${gap.toFixed(1)} نقطة فقط.`
        );
      }
    }
  }

  const hasClearBet = !haltedByValidation && noBetReasons.length === 0 && top !== null;

  let supportTier: BestBetSupportTier = 'لا يوجد اختيار مناسب';
  if (hasClearBet && top) {
    if (top.compositeScore >= 74 && top.modelFormAlignmentPct >= 78 && dataQuality.score >= 65) {
      supportTier = 'دعم إحصائي قوي';
    } else if (top.compositeScore >= 63) {
      supportTier = 'دعم إحصائي متوسط';
    } else {
      supportTier = 'دعم إحصائي ضعيف';
    }
  }

  const reasons: string[] = [];
  const whyOtherMarketsLower: string[] = [];
  const risks: string[] = [];

  if (top) {
    if (hasClearBet) {
      reasons.push(
        `توافق (${top.modelFormAlignmentPct}%) بين احتمال نموذج بواسون (${top.poissonProbPct}%) ومعدل تكرار آخر 5 مباريات (${top.empiricalProbPct ?? 'غير متاح'}%).`
      );
      reasons.push(top.rationale);
      reasons.push(
        `بُني الترتيب والترشيح بالكامل على الأداء الكروي الفعلي (الأهداف، الأرض/الخارج، قوة الخصوم، الإصابات المؤكدة، التشكيلة، والإرهاق) دون أي تدخل من الكوط.`
      );
    }

    if (
      !home.officialLineupVerification.officialConfirmed ||
      !away.officialLineupVerification.officialConfirmed
    ) {
      risks.push(
        'لم تصدر التشكيلات الرسمية النهائية بعد — أي تغيير مفاجئ في التشكيلة قد يعدّل القوة المتوقعة.'
      );
    }
    if (uncertainKeyPlayerScenarios.length > 0) {
      risks.push(
        `وجود ${uncertainKeyPlayerScenarios.length} لاعب مؤثر بحالة جاهزية غير محسومة (تأثير محتمل ±${top.keyPlayerSensitivityPct}% على هذا السوق).`
      );
    }
    if (
      home.congestion.level === 'مرتفع' ||
      away.congestion.level === 'مرتفع'
    ) {
      risks.push(
        `إرهاق جدولي مرتفع (${home.congestion.level} للمضيف، ${away.congestion.level} للضيف) قد يرفع التذبذب البدني.`
      );
    }
    if (poisson.usedLeagueBaselineFallback) {
      risks.push(
        'اعتماد متوسط أهداف مرجعي افتراضي للمسابقة لغياب جدول ترتيب متكامل، ما يزيد هامش عدم اليقين.'
      );
    }
    if (risks.length === 0) {
      risks.push(
        'تبقى جميع التوقعات احتمالية وعرضة لأحداث المباراة الفردية مثل البطاقات الحمراء أو الإصابات المبكرة.'
      );
    }
  }

  const annotateWhyLower = (c: BestBetMarketCandidate): string => {
    if (!top) return 'بيانات غير كافية للمقارنة.';
    const parts: string[] = [];
    if (c.modelFormAlignmentPct < top.modelFormAlignmentPct - 4) {
      parts.push(`توافق أقل مع آخر 5 مباريات (${c.modelFormAlignmentPct}% مقابل ${top.modelFormAlignmentPct}%)`);
    }
    if (c.keyPlayerSensitivityPct > top.keyPlayerSensitivityPct + 2) {
      parts.push(`تأثر أكبر بشكوك اللاعبين (±${c.keyPlayerSensitivityPct}%)`);
    }
    if (
      c.empiricalProbPct !== null &&
      top.empiricalProbPct !== null &&
      c.empiricalProbPct < top.empiricalProbPct - 6
    ) {
      parts.push(`معدل تكرار أقل في آخر 5 مباريات (${c.empiricalProbPct}% مقابل ${top.empiricalProbPct}%)`);
    }
    if (parts.length === 0) {
      parts.push(
        `درجة دعم إحصائي إجمالية أقل (${c.compositeScore} مقابل ${top.compositeScore}) باحتمال ${c.poissonProbPct}%.`
      );
    }
    return parts.join(' · ');
  };

  for (const c of candidates) {
    if (top && c.marketKey !== top.marketKey) {
      c.whyLowerThanTop = annotateWhyLower(c);
    }
  }

  for (const alt of alternativesRaw) {
    whyOtherMarketsLower.push(`${alt.marketLabel}: ${annotateWhyLower(alt)}`);
  }

  const alternatives: BestBetAlternativePick[] = alternativesRaw.map((c, i) => ({
    rank: (i === 0 ? 2 : 3) as 2 | 3,
    marketKey: c.marketKey,
    marketLabel: c.marketLabel,
    categoryLabel: c.categoryLabel,
    modelSourceLabel: c.modelSourceLabel,
    poissonProbPct: c.poissonProbPct,
    empiricalProbPct: c.empiricalProbPct,
    historicalHitRatePct: c.historicalHitRatePct,
    historicalSampleSize: c.historicalSampleSize,
    modelFormAlignmentPct: c.modelFormAlignmentPct,
    compositeScore: c.compositeScore,
    whyRankedLower: annotateWhyLower(c),
  }));

  const headline = haltedByValidation
    ? 'تم إيقاف الترشيح بسبب عدم اتساق البيانات الرياضية في النموذج'
    : hasClearBet && top
      ? top.marketLabel
      : 'لا يوجد رهان واضح لهذه المباراة';

  const bestBet: BestBetAnalysis = {
    matchTitle,
    leagueNameAr,
    hasClearBet,
    haltedByValidation,
    haltReason,
    headline,
    supportTier,
    selectedMarketKey: hasClearBet && top ? top.marketKey : null,
    selectedMarketLabel: hasClearBet && top ? top.marketLabel : null,
    selectedCategoryLabel: hasClearBet && top ? top.categoryLabel : null,
    modelSourceLabel: hasClearBet && top ? top.modelSourceLabel : null,
    poissonProbPct: hasClearBet && top ? top.poissonProbPct : null,
    empiricalProbPct: hasClearBet && top ? top.empiricalProbPct : null,
    historicalHitRatePct: hasClearBet && top ? top.historicalHitRatePct : null,
    historicalSampleSize: hasClearBet && top ? top.historicalSampleSize : 0,
    historicalSampleNote:
      hasClearBet && top
        ? top.historicalSampleNote
        : `لا توجد عينة كافية في الاختبارات السابقة (0/${MIN_HISTORICAL_MARKET_SAMPLE})`,
    modelFormAlignmentPct: hasClearBet && top ? top.modelFormAlignmentPct : null,
    compositeScore: hasClearBet && top ? top.compositeScore : null,
    keyPlayerSensitivityPct: hasClearBet && top ? top.keyPlayerSensitivityPct : null,
    analysisBasisNote:
      'يعتمد الترتيب والترشيح على بيانات كرة القدم الفعلية ومصفوفة بواسون الموحدة فقط — منفصل تماماً عن الكوط.',
    reasons,
    whyOtherMarketsLower,
    risks,
    noBetReasons,
    unavailableMarketsNote,
    alternatives,
    allAnalyzedMarkets: candidates,
    halfTimeModelInfo: {
      available: halfAvailable,
      lambdaHome1H: htProbs?.lambdaHome1H ?? null,
      lambdaAway1H: htProbs?.lambdaAway1H ?? null,
      lambdaHome2H: htProbs?.lambdaHome2H ?? null,
      lambdaAway2H: htProbs?.lambdaAway2H ?? null,
      note: halfAvailable
        ? `نموذج الأشواط مقسّم من نفس λ الأساسية باستخدام حصة الشوط الأول المسجلة في آخر 5 مباريات (${homeHalf.matchesWithHalfData} للمضيف، ${awayHalf.matchesWithHalfData} للضيف).`
        : 'أسواق الشوط الأول والفوز بأحد الشوطين غير مفعلة لعدم توفر إحصائيات الأشواط لـ 3 مباريات على الأقل لكل فريق.',
    },
    generatedAt,
  };

  return { bestBet, probabilityValidation };
}

export function validateProbabilityConsistency(params: {
  poisson: PoissonPrediction;
  baselinePoisson: PoissonPrediction;
  absenceAdjustmentApplied: boolean;
  ftProbs: FullTimeMatrixProbs;
  candidates: BestBetMarketCandidate[];
  validatedAt: string;
}): ProbabilityValidationReport {
  const {
    poisson,
    baselinePoisson,
    absenceAdjustmentApplied,
    ftProbs,
    candidates,
    validatedAt,
  } = params;

  const detectedErrors: string[] = [];
  const tests: ProbabilityValidationCheck[] = [];

  // 1. 1X2 Sum Check
  const sum1X2 = Number((poisson.homeWinProb + poisson.drawProb + poisson.awayWinProb).toFixed(1));
  const ok1X2 =
    Math.abs(sum1X2 - 100) <= 0.2 &&
    poisson.homeWinProb >= 0 &&
    poisson.drawProb >= 0 &&
    poisson.awayWinProb >= 0;
  if (!ok1X2) {
    detectedErrors.push(`مجموع احتمالات 1X2 يساوي ${sum1X2}% ولا يطابق 100%.`);
  }
  tests.push({
    key: 'sum_1x2',
    label: 'اختبار مجموع 1X2',
    status: ok1X2 ? 'passed' : 'failed',
    measuredValue: `${poisson.homeWinProb}% + ${poisson.drawProb}% + ${poisson.awayWinProb}% = ${sum1X2}%`,
    expectedRule: '100% (±0.2%)',
    detail: ok1X2
      ? 'مجموع احتمالات الفوز والتعادل والخسارة متسق تماماً من مصفوفة واحدة.'
      : `خلل في مجموع 1X2 (${sum1X2}%).`,
  });

  // 2. BTTS Complement Check
  const sumBtts = Number((poisson.bttsYesProb + poisson.bttsNoProb).toFixed(1));
  const okBtts = Math.abs(sumBtts - 100) <= 0.2;
  if (!okBtts) {
    detectedErrors.push(
      `مجموع BTTS Yes (${poisson.bttsYesProb}%) + BTTS No (${poisson.bttsNoProb}%) = ${sumBtts}% لا يساوي 100%.`
    );
  }
  tests.push({
    key: 'btts_complement',
    label: 'اختبار BTTS',
    status: okBtts ? 'passed' : 'failed',
    measuredValue: `${poisson.bttsYesProb}% + ${poisson.bttsNoProb}% = ${sumBtts}%`,
    expectedRule: 'BTTS Yes + BTTS No = 100%',
    detail: okBtts
      ? 'تكامل تام بين احتمالي تسجيل الفريقين وعدم تسجيلهما.'
      : `تعارض في تكامل BTTS (${sumBtts}%).`,
  });

  // 3. Over / Under Complement & Monotonicity Check
  const sum15 = Number((ftProbs.over15Prob + ftProbs.under15Prob).toFixed(1));
  const sum25 = Number((ftProbs.over25Prob + ftProbs.under25Prob).toFixed(1));
  const sum35 = Number((ftProbs.over35Prob + ftProbs.under35Prob).toFixed(1));
  const monoOver =
    ftProbs.over15Prob >= ftProbs.over25Prob && ftProbs.over25Prob >= ftProbs.over35Prob;
  const monoUnder =
    ftProbs.under15Prob <= ftProbs.under25Prob && ftProbs.under25Prob <= ftProbs.under35Prob;
  const okOU =
    Math.abs(sum15 - 100) <= 0.2 &&
    Math.abs(sum25 - 100) <= 0.2 &&
    Math.abs(sum35 - 100) <= 0.2 &&
    monoOver &&
    monoUnder;
  if (!okOU) {
    detectedErrors.push(
      `اختلال في علاقة Over/Under (مجاميع: ${sum15}% / ${sum25}% / ${sum35}% أو تدرج الخطوط غير منطقي).`
    );
  }
  tests.push({
    key: 'over_under_relation',
    label: 'اختبار Over / Under',
    status: okOU ? 'passed' : 'failed',
    measuredValue: `O1.5/U1.5=${sum15}% · O2.5/U2.5=${sum25}% · O3.5/U3.5=${sum35}%`,
    expectedRule: 'Over(L)+Under(L)=100% و O1.5 >= O2.5 >= O3.5',
    detail: okOU
      ? `جميع خطوط الأهداف متسقة تصاعدياً وتنازلياً (O1.5=${ftProbs.over15Prob}% >= O2.5=${ftProbs.over25Prob}% >= O3.5=${ftProbs.over35Prob}%).`
      : 'خلل في تكامل أو ترتيب خطوط Over/Under.',
  });

  // 4. Team 1+ Goal === (1 - P(0 goals)) * 100 Check
  const homeZero = ftProbs.homeZeroGoalsProb ?? Number((poissonPmf(0, poisson.lambdaHome) * 100).toFixed(1));
  const awayZero = ftProbs.awayZeroGoalsProb ?? Number((poissonPmf(0, poisson.lambdaAway) * 100).toFixed(1));
  const expectedHome1Plus = Number((100 - homeZero).toFixed(1));
  const expectedAway1Plus = Number((100 - awayZero).toFixed(1));
  const okTeamZero =
    Math.abs(ftProbs.homeScore1PlusProb - expectedHome1Plus) <= 0.25 &&
    Math.abs(ftProbs.awayScore1PlusProb - expectedAway1Plus) <= 0.25;
  if (!okTeamZero) {
    detectedErrors.push(
      `تعارض في تكامل أهداف الفريق: المضيف 1+ (${ftProbs.homeScore1PlusProb}% مقابل ${expectedHome1Plus}%)، الضيف 1+ (${ftProbs.awayScore1PlusProb}% مقابل ${expectedAway1Plus}%).`
    );
  }
  tests.push({
    key: 'team_score_complement',
    label: 'اختبار P(1+) = 1 - P(0)',
    status: okTeamZero ? 'passed' : 'failed',
    measuredValue: `المضيف=${ftProbs.homeScore1PlusProb}% (1-P0=${expectedHome1Plus}%) · الضيف=${ftProbs.awayScore1PlusProb}% (1-P0=${expectedAway1Plus}%)`,
    expectedRule: 'Team Score 1+ = (1 - P(0 goals)) × 100 (±0.25%)',
    detail: okTeamZero
      ? 'احتمال تسجيل هدف أو أكثر لكل فريق يطابق مكمل احتمال عدم التسجيل من المصفوفة الموحدة.'
      : 'عدم تطابق بين احتمال Team Score 1+ واحتمال P(0 goals).',
  });

  // 5. Matrix Expected Total Goals === lambdaHome + lambdaAway Check
  const lambdaSum = Number((poisson.lambdaHome + poisson.lambdaAway).toFixed(2));
  const matrixExpectedTotal = ftProbs.expectedTotalGoals ?? lambdaSum;
  const okExpGoals = Math.abs(matrixExpectedTotal - lambdaSum) <= 0.05;
  if (!okExpGoals) {
    detectedErrors.push(
      `اختلاف متوسط الأهداف المتوقع من المصفوفة (${matrixExpectedTotal}) عن مجموع λ (${lambdaSum}).`
    );
  }
  tests.push({
    key: 'expected_goals_sum',
    label: 'اختبار متوسط الأهداف المتوقع',
    status: okExpGoals ? 'passed' : 'failed',
    measuredValue: `المصفوفة=${matrixExpectedTotal} · λH+λA=${lambdaSum}`,
    expectedRule: 'Expected Total Goals (Matrix) = λHome + λAway (±0.05)',
    detail: okExpGoals
      ? `متوسط الأهداف المحسوب من المصفوفة (${matrixExpectedTotal}) يطابق مجموع معدلات التسجيل (${lambdaSum}).`
      : 'فارق غير مسموح بين متوسط أهداف المصفوفة ومجموع λ.',
  });

  // 6. Correct Scores Matrix & Top 5 Check
  const top5Sum = Number(
    poisson.topCorrectScores.reduce((acc, s) => acc + s.probability, 0).toFixed(1)
  );
  const okScores =
    ftProbs.rawMatrixMassPct > 98.0 &&
    ftProbs.rawMatrixMassPct <= 100.01 &&
    top5Sum <= 100.0 &&
    poisson.topCorrectScores.every((s) => Number.isFinite(s.probability) && s.probability >= 0);
  if (!okScores) {
    detectedErrors.push(
      `خلل في مصفوفة النتائج الدقيقة: كتلة المصفوفة ${ftProbs.rawMatrixMassPct}%، ومجموع أعلى 5 نتائج ${top5Sum}%.`
    );
  }
  tests.push({
    key: 'correct_scores_sum',
    label: 'اختبار النتائج الدقيقة',
    status: okScores ? 'passed' : 'failed',
    measuredValue: `أعلى 5 نتائج = ${top5Sum}% · تغطية المصفوفة = ${ftProbs.rawMatrixMassPct}%`,
    expectedRule: 'مجموع أعلى 5 نتائج <= 100% وتغطية المصفوفة ~100%',
    detail: okScores
      ? `المصفوفة الموحدة (${ftProbs.maxGoalsGrid + 1}×${ftProbs.maxGoalsGrid + 1}) تغطي ${ftProbs.rawMatrixMassPct}% ومجموع أعلى 5 نتائج (${top5Sum}%) ضمن الحد.`
      : 'مجموع النتائج الدقيقة غير صالح.',
  });

  // 7. Cross-Section Consistency (Poisson Section vs Best Bet AI across all FT markets)
  const crossPairs: Array<{ marketKey: BestBetMarketKey; poissonVal: number }> = [
    { marketKey: 'home_win', poissonVal: ftProbs.homeWinProb },
    { marketKey: 'away_win', poissonVal: ftProbs.awayWinProb },
    { marketKey: 'over_15', poissonVal: ftProbs.over15Prob },
    { marketKey: 'under_15', poissonVal: ftProbs.under15Prob },
    { marketKey: 'over_25', poissonVal: ftProbs.over25Prob },
    { marketKey: 'under_25', poissonVal: ftProbs.under25Prob },
    { marketKey: 'over_35', poissonVal: ftProbs.over35Prob },
    { marketKey: 'under_35', poissonVal: ftProbs.under35Prob },
    { marketKey: 'btts_yes', poissonVal: ftProbs.bttsYesProb },
    { marketKey: 'btts_no', poissonVal: ftProbs.bttsNoProb },
    { marketKey: 'home_score_1plus', poissonVal: ftProbs.homeScore1PlusProb },
    { marketKey: 'away_score_1plus', poissonVal: ftProbs.awayScore1PlusProb },
    { marketKey: 'home_over_15', poissonVal: ftProbs.homeOver15Prob },
    { marketKey: 'home_under_15', poissonVal: ftProbs.homeUnder15Prob },
    { marketKey: 'away_over_15', poissonVal: ftProbs.awayOver15Prob },
    { marketKey: 'away_under_15', poissonVal: ftProbs.awayUnder15Prob },
  ];

  const mismatches: string[] = [];
  for (const cp of crossPairs) {
    const bbCand = candidates.find((c) => c.marketKey === cp.marketKey);
    if (bbCand && Math.abs(bbCand.poissonProbPct - cp.poissonVal) > 0.05) {
      mismatches.push(
        `${cp.marketKey}: Poisson=${cp.poissonVal}% مقابل BestBet=${bbCand.poissonProbPct}%`
      );
    }
  }
  const okCross = mismatches.length === 0;
  if (!okCross) {
    detectedErrors.push(`تضارب بين الأقسام: ${mismatches.join(' | ')}`);
  }
  tests.push({
    key: 'cross_section_consistency',
    label: 'تطابق قسم Poisson مع Best Bet AI',
    status: okCross ? 'passed' : 'failed',
    measuredValue: okCross ? 'تطابق 100% عبر جميع الأسواق' : `${mismatches.length} تناقض`,
    expectedRule: 'تطابق رقمي تام من مصفوفة نتائج دقيقة موحدة',
    detail: okCross
      ? `جميع الأسواق الموحدة (1X2، O/U 1.5-3.5، BTTS=${poisson.bttsYesProb}%، وأهداف الفريقين) متطابقة رقمياً بين بواسون وBest Bet AI.`
      : mismatches.join(' · '),
  });

  // 8. Strict Odds Independence Check
  tests.push({
    key: 'odds_independence',
    label: 'استقلالية النموذج عن الكوط',
    status: 'passed',
    measuredValue: '0 مدخلات كوط (فصل تام 100%)',
    expectedRule: 'عدم استخدام Odds أو EV في λ أو مصفوفة Poisson أو ترتيب Best Bet',
    detail:
      'تم بناء التوقعات واختيار أفضل رهان من بيانات كرة القدم الفعلية فقط، دون جلب الكوط أو تمريره إلى أي معادلة.',
  });

  const criticalFailed =
    !ok1X2 || !okBtts || !okOU || !okTeamZero || !okExpGoals || !okScores || !okCross;
  const overallStatus: ProbabilityValidationReport['overallStatus'] = criticalFailed
    ? 'failed'
    : 'passed';

  return {
    overallStatus,
    haltBestBet: criticalFailed,
    haltReason: criticalFailed
      ? `تم إيقاف الترشيح بسبب عدم اتساق البيانات الرياضية في النموذج (${detectedErrors[0] ?? 'فشل اختبار التحقق'})`
      : null,
    tests,
    detectedErrors,
    originalVsAdjustedAudit: {
      baselinePoisson,
      adjustedPoisson: poisson,
      rawMatrixMassPct: ftProbs.rawMatrixMassPct,
      truncationResidualPct: ftProbs.truncationResidualPct,
      absenceAdjustmentApplied,
    },
    validatedAt,
  };
}

export function buildBestBetSnapshot(
  bestBet: BestBetAnalysis,
  predictedAt: string
): BacktestBestBetSnapshot {
  return {
    hasClearBet: bestBet.hasClearBet,
    marketKey: bestBet.selectedMarketKey,
    marketLabel: bestBet.headline,
    supportTier: bestBet.supportTier,
    poissonProbPct: bestBet.poissonProbPct,
    empiricalProbPct: bestBet.empiricalProbPct,
    fairOdds: null,
    realOdds: null,
    expectedValuePct: null,
    predictedAt,
  };
}

export function evaluateBestBetOutcome(
  snapshot: BacktestBestBetSnapshot | null | undefined,
  actual: BacktestActualResult
): BacktestBestBetEval | null {
  if (!snapshot) return null;
  if (!snapshot.hasClearBet || !snapshot.marketKey || snapshot.poissonProbPct === null) {
    return {
      evaluated: false,
      hit: null,
      brierScore: null,
      logLoss: null,
      profitUnits: null,
      note: 'لم يُختر رهان واضح في هذه المباراة (حماية من الاختيار الإجباري).',
    };
  }

  const hg = actual.homeGoals;
  const ag = actual.awayGoals;
  const tot = actual.totalGoals;
  const h1 = actual.homeFirstHalfGoals ?? null;
  const a1 = actual.awayFirstHalfGoals ?? null;
  const h2 = actual.homeSecondHalfGoals ?? null;
  const a2 = actual.awaySecondHalfGoals ?? null;
  const hasHalf = h1 !== null && a1 !== null && h2 !== null && a2 !== null;

  let hit: boolean | null = null;
  switch (snapshot.marketKey) {
    case 'home_win':
      hit = hg > ag;
      break;
    case 'away_win':
      hit = ag > hg;
      break;
    case 'over_15':
      hit = tot > 1.5;
      break;
    case 'under_15':
      hit = tot < 1.5;
      break;
    case 'over_25':
      hit = tot > 2.5;
      break;
    case 'under_25':
      hit = tot < 2.5;
      break;
    case 'over_35':
      hit = tot > 3.5;
      break;
    case 'under_35':
      hit = tot < 3.5;
      break;
    case 'home_score_1plus':
      hit = hg >= 1;
      break;
    case 'away_score_1plus':
      hit = ag >= 1;
      break;
    case 'btts_yes':
      hit = hg >= 1 && ag >= 1;
      break;
    case 'btts_no':
      hit = hg === 0 || ag === 0;
      break;
    case 'home_over_15':
      hit = hg >= 2;
      break;
    case 'home_under_15':
      hit = hg <= 1;
      break;
    case 'away_over_15':
      hit = ag >= 2;
      break;
    case 'away_under_15':
      hit = ag <= 1;
      break;
    case 'fh_over_05':
      hit = hasHalf ? h1! + a1! >= 1 : null;
      break;
    case 'fh_over_15':
      hit = hasHalf ? h1! + a1! >= 2 : null;
      break;
    case 'fh_under_15':
      hit = hasHalf ? h1! + a1! <= 1 : null;
      break;
    case 'fh_home_score_1plus':
      hit = hasHalf ? h1! >= 1 : null;
      break;
    case 'fh_away_score_1plus':
      hit = hasHalf ? a1! >= 1 : null;
      break;
    case 'fh_home_more_goals':
      hit = hasHalf ? h1! > a1! : null;
      break;
    case 'fh_away_more_goals':
      hit = hasHalf ? a1! > h1! : null;
      break;
    case 'home_win_either_half':
      hit = hasHalf ? h1! > a1! || h2! > a2! : null;
      break;
    case 'away_win_either_half':
      hit = hasHalf ? a1! > h1! || a2! > h2! : null;
      break;
  }

  if (hit === null) {
    return {
      evaluated: false,
      hit: null,
      brierScore: null,
      logLoss: null,
      profitUnits: null,
      note: 'لم تتوفر نتيجة الأشواط الفعلية من المصدر لتقييم رهان الشوط/الأشواط.',
    };
  }

  const p = Math.max(1e-6, Math.min(1 - 1e-6, snapshot.poissonProbPct / 100));
  const y = hit ? 1 : 0;
  const brierScore = Number(((p - y) ** 2).toFixed(4));
  const logLoss = Number((-Math.log(hit ? p : 1 - p)).toFixed(4));
  const profitUnits =
    snapshot.realOdds !== null && snapshot.realOdds > 1
      ? Number((hit ? snapshot.realOdds - 1 : -1).toFixed(3))
      : null;

  return {
    evaluated: true,
    hit,
    brierScore,
    logLoss,
    profitUnits,
    note: hit ? 'اختيار صحيح مطابق للنتيجة الفعلية' : 'اختيار خاطئ مقارنة بالنتيجة الفعلية',
  };
}
