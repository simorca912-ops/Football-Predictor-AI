import type { SplitStats, TeamDetailedAnalysis } from './types.ts';

type TeamFacts = Pick<
  TeamDetailedAnalysis,
  | 'team'
  | 'attackStrength'
  | 'defenseStrength'
  | 'opponentQualityScore'
  | 'seasonHome'
  | 'seasonAway'
  | 'seasonOverall'
  | 'last5Home'
  | 'last5Away'
  | 'last5Overall'
>;

function formatAverage(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? 'غير متاح'
    : value.toFixed(2);
}

function getReliableSplit(primary: SplitStats | null, fallback: SplitStats): SplitStats {
  return primary && primary.played >= 3 ? primary : fallback;
}

function compareStrength(
  homeValue: number,
  awayValue: number,
  higherIsBetter: boolean,
  homeName: string,
  awayName: string,
  metricName: string
): string {
  const delta = homeValue - awayValue;
  if (Math.abs(delta) < 0.03) {
    return `المؤشر متقارب: ${homeName} (${homeValue.toFixed(3)}) و${awayName} (${awayValue.toFixed(3)}).`;
  }
  const homeLeads = higherIsBetter ? delta > 0 : delta < 0;
  const stronger = homeLeads ? homeName : awayName;
  const weaker = homeLeads ? awayName : homeName;
  return `${stronger} يتفوق في ${metricName} حسب المؤشر (${homeValue.toFixed(3)} مقابل ${awayValue.toFixed(3)}).`;
}

/**
 * Comparison text is derived from the same structured facts shown in the report.
 * Lower defenseStrength is better: it represents goals conceded relative to the league baseline.
 */
export function buildDeterministicTeamComparison(
  home: TeamFacts,
  away: TeamFacts,
  lambdaHome: number,
  lambdaAway: number,
  baselinePoisson?: {
    homeWinProb: number;
    awayWinProb: number;
  } | null
): {
  strongerAttackAr: string;
  strongerDefenseAr: string;
  venuePerformanceEdgeAr: string;
  opponentStrengthComparisonAr: string;
  moreLikelyWinnerAr: string;
  expectedGoalsOutlookAr: string;
} {
  const homeName = home.team.nameAr || home.team.nameEn;
  const awayName = away.team.nameAr || away.team.nameEn;

  const attackByStrength = compareStrength(
    home.attackStrength,
    away.attackStrength,
    true,
    homeName,
    awayName,
    'قوة الهجوم'
  );
  const homeScoring = home.seasonOverall?.avgGoalsFor ?? home.last5Overall.avgGoalsFor;
  const awayScoring = away.seasonOverall?.avgGoalsFor ?? away.last5Overall.avgGoalsFor;
  const scoringConflict =
    homeScoring !== null &&
    awayScoring !== null &&
    Math.abs(home.attackStrength - away.attackStrength) >= 0.03 &&
    Math.sign(home.attackStrength - away.attackStrength) !== Math.sign(homeScoring - awayScoring);

  const strongerAttackAr = scoringConflict
    ? `المؤشرات غير متطابقة: قوة الهجوم ${attackByStrength} لكن متوسط التسجيل هو ${homeName}: ${formatAverage(homeScoring)} و${awayName}: ${formatAverage(awayScoring)} هدف/مباراة. لا نحسم الأفضلية.`
    : `${attackByStrength} متوسط التسجيل: ${homeName} ${formatAverage(homeScoring)}، ${awayName} ${formatAverage(awayScoring)} هدف/مباراة.`;

  const defenseByStrength = compareStrength(
    home.defenseStrength,
    away.defenseStrength,
    false,
    homeName,
    awayName,
    'قوة الدفاع (الأقل أفضل)'
  );
  const homeConceding = home.seasonOverall?.avgGoalsAgainst ?? home.last5Overall.avgGoalsAgainst;
  const awayConceding = away.seasonOverall?.avgGoalsAgainst ?? away.last5Overall.avgGoalsAgainst;
  const defenseConflict =
    homeConceding !== null &&
    awayConceding !== null &&
    Math.abs(home.defenseStrength - away.defenseStrength) >= 0.03 &&
    Math.sign(home.defenseStrength - away.defenseStrength) === Math.sign(homeConceding - awayConceding);

  const strongerDefenseAr = defenseConflict
    ? `المؤشرات الدفاعية متعارضة: مؤشر القوة (الأقل أفضل) يقول إن ${defenseByStrength} لكن متوسط الاستقبال هو ${homeName}: ${formatAverage(homeConceding)} و${awayName}: ${formatAverage(awayConceding)} هدف/مباراة. لا نحسم الأفضلية.`
    : `${defenseByStrength} متوسط الأهداف المستقبلة: ${homeName} ${formatAverage(homeConceding)}، ${awayName} ${formatAverage(awayConceding)} هدف/مباراة.`;

  const homeVenue = getReliableSplit(home.seasonHome, home.last5Home);
  const awayVenue = getReliableSplit(away.seasonAway, away.last5Away);
  const venuePerformanceEdgeAr =
    `داخل أرضه، ${homeName} لعب ${homeVenue.played} مباريات: يسجل ${formatAverage(homeVenue.avgGoalsFor)} ويستقبل ${formatAverage(homeVenue.avgGoalsAgainst)} هدف/مباراة. خارج أرضه، ${awayName} لعب ${awayVenue.played} مباريات: يسجل ${formatAverage(awayVenue.avgGoalsFor)} ويستقبل ${formatAverage(awayVenue.avgGoalsAgainst)}. هذه أرقام وصفية؛ لا نصف الأداء بالقوي إذا كان متوسط الاستقبال مرتفعاً.`;

  const homePpg = home.opponentQualityScore;
  const awayPpg = away.opponentQualityScore;
  let opponentStrengthComparisonAr = 'قوة الخصوم غير متاحة بشكل كافٍ للمقارنة.';
  if (homePpg !== null && awayPpg !== null) {
    const gap = Math.abs(homePpg - awayPpg);
    opponentStrengthComparisonAr = gap < 0.05
      ? `قوة الخصوم متقاربة: ${homeName} ${homePpg.toFixed(2)} نقطة/مباراة مقابل ${awayName} ${awayPpg.toFixed(2)}.`
      : `متوسط نقاط الخصوم: ${homeName} ${homePpg.toFixed(2)} مقابل ${awayName} ${awayPpg.toFixed(2)} نقطة/مباراة؛ واجه ${homePpg > awayPpg ? homeName : awayName} خصوماً أعلى في هذا المؤشر.`;
  } else if (homePpg !== null || awayPpg !== null) {
    opponentStrengthComparisonAr = 'بيانات قوة الخصوم متاحة لفريق واحد فقط؛ المقارنة غير مكتملة.';
  }

  const moreLikelyWinnerAr = baselinePoisson &&
    Number.isFinite(baselinePoisson.homeWinProb) &&
    Number.isFinite(baselinePoisson.awayWinProb)
    ? baselinePoisson.homeWinProb === baselinePoisson.awayWinProb
      ? 'احتمالا فوز الفريقين متساويان حسب Poisson الأساسي؛ لا توجد أفضلية فوز واضحة.'
      : `حسب Poisson الأساسي فقط، ${baselinePoisson.homeWinProb > baselinePoisson.awayWinProb ? homeName : awayName} أقرب للفوز (${Math.max(baselinePoisson.homeWinProb, baselinePoisson.awayWinProb).toFixed(1)}% مقابل ${Math.min(baselinePoisson.homeWinProb, baselinePoisson.awayWinProb).toFixed(1)}%).`
    : 'لا تتوفر احتمالات Poisson الأساسية في مدخل المقارنة؛ لا نعلن فريقاً أقرب للفوز اعتماداً على الوصف وحده.';

  const expectedGoalsOutlookAr =
    `الأهداف المتوقعة من تقدير الذكاء الاصطناعي: ${homeName} ${lambdaHome.toFixed(2)}، ${awayName} ${lambdaAway.toFixed(2)}، والمجموع ${(lambdaHome + lambdaAway).toFixed(2)}. هذه تقديرات وليست أهدافاً مضمونة، ولا تغيّر نسب Poisson الأساسية.`;

  return {
    strongerAttackAr,
    strongerDefenseAr,
    venuePerformanceEdgeAr,
    opponentStrengthComparisonAr,
    moreLikelyWinnerAr,
    expectedGoalsOutlookAr,
  };
}
