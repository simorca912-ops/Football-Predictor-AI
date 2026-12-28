/**
 * Research-only binary first-half goal baseline.
 *
 * Isolated from the retired HT/FT response and production prediction paths.
 * Uses the frozen Poisson full-time lambdas plus verified historical half-split
 * summaries to estimate P(1+ first-half goals) vs P(0-0 at half-time).
 * No odds, market prices, or post-kickoff information are accepted.
 */
export interface FirstHalfSplitStats {
  matchesWithHalfData: number;
  avg1HGoalsFor: number | null;
  avg2HGoalsFor: number | null;
  avg1HGoalsAgainst: number | null;
  avg2HGoalsAgainst: number | null;
}

export interface FirstHalfGoalBaselineResult {
  lambdaHome1H: number;
  lambdaAway1H: number;
  lambdaTotal1H: number;
  probabilityGoalOrMore: number;
  probabilityZeroZero: number;
}

function shrunkFirstHalfShare(
  firstHalfAvg: number | null | undefined,
  secondHalfAvg: number | null | undefined,
  sampleMatches: number,
): number {
  const priorShare = 0.44;
  if (
    firstHalfAvg == null ||
    secondHalfAvg == null ||
    !Number.isFinite(firstHalfAvg) ||
    !Number.isFinite(secondHalfAvg) ||
    firstHalfAvg < 0 ||
    secondHalfAvg < 0 ||
    !Number.isSafeInteger(sampleMatches) ||
    sampleMatches < 0
  ) return priorShare;

  const total = firstHalfAvg + secondHalfAvg;
  if (!Number.isFinite(total) || total <= 0) return priorShare;
  const empiricalShare = firstHalfAvg / total;
  const weight = sampleMatches / (sampleMatches + 4);
  return weight * empiricalShare + (1 - weight) * priorShare;
}

export function calculateFirstHalfGoalBaseline(params: {
  lambdaHomeFullTime: number;
  lambdaAwayFullTime: number;
  homeStats?: FirstHalfSplitStats | null;
  awayStats?: FirstHalfSplitStats | null;
}): FirstHalfGoalBaselineResult {
  const { lambdaHomeFullTime, lambdaAwayFullTime, homeStats, awayStats } = params;
  if (
    !Number.isFinite(lambdaHomeFullTime) ||
    !Number.isFinite(lambdaAwayFullTime) ||
    lambdaHomeFullTime <= 0 ||
    lambdaAwayFullTime <= 0
  ) throw new Error('Full-time Poisson lambdas must be finite and positive.');

  const homeN = homeStats?.matchesWithHalfData ?? 0;
  const awayN = awayStats?.matchesWithHalfData ?? 0;
  const homeAttackShare = shrunkFirstHalfShare(homeStats?.avg1HGoalsFor, homeStats?.avg2HGoalsFor, homeN);
  const awayConcedeShare = shrunkFirstHalfShare(awayStats?.avg1HGoalsAgainst, awayStats?.avg2HGoalsAgainst, awayN);
  const awayAttackShare = shrunkFirstHalfShare(awayStats?.avg1HGoalsFor, awayStats?.avg2HGoalsFor, awayN);
  const homeConcedeShare = shrunkFirstHalfShare(homeStats?.avg1HGoalsAgainst, homeStats?.avg2HGoalsAgainst, homeN);

  const homeShare = Math.max(0.24, Math.min(0.64, 0.65 * homeAttackShare + 0.35 * awayConcedeShare));
  const awayShare = Math.max(0.24, Math.min(0.64, 0.65 * awayAttackShare + 0.35 * homeConcedeShare));
  const lambdaHome1H = Number(Math.max(0.08, lambdaHomeFullTime * homeShare).toFixed(2));
  const lambdaAway1H = Number(Math.max(0.08, lambdaAwayFullTime * awayShare).toFixed(2));
  const lambdaTotal1H = lambdaHome1H + lambdaAway1H;
  const probabilityZeroZero = Math.exp(-lambdaTotal1H);

  return {
    lambdaHome1H,
    lambdaAway1H,
    lambdaTotal1H,
    probabilityGoalOrMore: 1 - probabilityZeroZero,
    probabilityZeroZero,
  };
}
